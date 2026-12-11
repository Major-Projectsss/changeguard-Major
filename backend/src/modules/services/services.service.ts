import { AppError } from '../../errors/AppError.js';
import { ServicesRepository } from './services.repository.js';
import { ListServicesQuery, ServiceRecord } from './services.types.js';
import { prometheusClient } from '../../services/prometheusClient.js';

export class ServicesService {
  public static async listServices(
    orgId: string,
    filters?: ListServicesQuery
  ): Promise<ServiceRecord[]> {
    const services = await ServicesRepository.list(orgId, filters);
    return Promise.all(services.map(async service => {
      const resolved = await prometheusClient.resolveTelemetry(orgId, service.id, service.name);
      if (resolved.source === 'LIVE_VERIFIED' && resolved.telemetry) {
        return { ...service, telemetry: { ...service.telemetry, errorRate: resolved.telemetry.errorRate,
          p95Latency: resolved.telemetry.p95Latency, requestsPerSecond: resolved.telemetry.requestsPerMinute / 60,
          cpuPercentage: resolved.telemetry.cpuUtilization, memoryPercentage: resolved.telemetry.memoryUtilization },
          telemetrySource: resolved.source, telemetryCapturedAt: resolved.telemetry.capturedAt };
      }
      return { ...service, telemetry: undefined, telemetrySource: resolved.source, telemetryMessage: resolved.message };
    }));
  }

  public static async getServiceById(id: string, orgId?: string): Promise<ServiceRecord> {
    const service = await ServicesRepository.findById(id, orgId);
    if (!service) {
      throw AppError.notFound(`Service ${id} in catalog`);
    }
    const resolved = await prometheusClient.resolveTelemetry(orgId || '', service.id, service.name);
    if (resolved.source === 'LIVE_VERIFIED' && resolved.telemetry) {
      return { ...service, telemetry: { ...service.telemetry, errorRate: resolved.telemetry.errorRate,
        p95Latency: resolved.telemetry.p95Latency, requestsPerSecond: resolved.telemetry.requestsPerMinute / 60,
        cpuPercentage: resolved.telemetry.cpuUtilization, memoryPercentage: resolved.telemetry.memoryUtilization },
        telemetrySource: resolved.source, telemetryCapturedAt: resolved.telemetry.capturedAt };
    }
    return { ...service, telemetry: undefined, telemetrySource: resolved.source, telemetryMessage: resolved.message };
  }

  public static async syncServices(orgId: string) {
    // Live Kubernetes cluster discovery is not configured; synchronize telemetry only for registered services when Prometheus is available.
    const registeredServices = await ServicesRepository.list(orgId);

    let syncedCount = 0;
    let livePrometheusCount = 0;

    for (const service of registeredServices) {
      const resolved = await prometheusClient.resolveTelemetry(orgId, service.id, service.name);
      if (resolved.configured && resolved.telemetry) {
        const telemetry = resolved.telemetry;
        let health: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL' = 'HEALTHY';
        if (telemetry.errorRate >= 5.0 || telemetry.p95Latency >= 1000) {
          health = 'CRITICAL';
        } else if (telemetry.errorRate >= 2.0 || telemetry.p95Latency >= 500) {
          health = 'DEGRADED';
        } else if (telemetry.errorRate >= 1.0 || telemetry.p95Latency >= 300) {
          health = 'WARNING';
        }

        service.health = health;
        service.telemetry = service.telemetry || { errorRate: 0, p95Latency: 0, requestsPerSecond: 0, cpuPercentage: 0, memoryPercentage: 0 };
        service.telemetry.errorRate = telemetry.errorRate;
        service.telemetry.p95Latency = telemetry.p95Latency;
        service.telemetry.cpuPercentage = telemetry.cpuUtilization;
        service.telemetry.memoryPercentage = telemetry.memoryUtilization;
        await ServicesRepository.upsert(service);
        syncedCount++;
        if (resolved.source === 'LIVE_VERIFIED') {
          livePrometheusCount++;
        }
      }
    }

    const allServices = await ServicesRepository.list(orgId);

    return {
      discovered: 0,
      synced: syncedCount,
      totalServices: allServices.length,
      discoveryMode: 'UNAVAILABLE_SIMULATED',
      discoveryMessage:
        'Kubernetes cluster discovery is not configured; no fictional services were generated.',
      telemetrySource: livePrometheusCount > 0 ? 'LIVE_PROMETHEUS' : 'UNAVAILABLE_UNCONFIGURED',
    };
  }
  public static async registerService(
    service: ServiceRecord
  ): Promise<ServiceRecord> {
    const existing = await ServicesRepository.findById(
      service.id,
      service.organizationId
    );

    if (existing) {
      throw AppError.conflict('Service already registered');
    }

    return ServicesRepository.upsert(service);
  }
}
