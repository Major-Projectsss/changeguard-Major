import { db } from '../db/index.js';
import { IntegrationRecord } from '../types/shared.js';

export interface PrometheusTelemetry {
  errorRate: number; // percentage (e.g. 0.04)
  p95Latency: number; // ms (e.g. 180)
  requestsPerMinute: number;
  cpuUtilization: number;
  memoryUtilization: number;
  capturedAt: string;
  isStale: boolean;
  telemetryStatus?: 'LIVE_VERIFIED' | 'SIMULATED' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_ERROR';
  message?: string;
}

export interface TelemetryResolutionResult {
  configured: boolean;
  source: 'LIVE_VERIFIED' | 'SIMULATED' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_ERROR';
  telemetry?: PrometheusTelemetry;
  message?: string;
}

export class PrometheusClient {
  private customTelemetry: Map<string, Partial<PrometheusTelemetry> & { lastUpdatedMs?: number }> = new Map();

  public hasSimulationOverride(deploymentId: string): boolean {
    return this.customTelemetry.has(deploymentId);
  }

  public clearSimulation(deploymentId?: string): void {
    if (deploymentId) {
      this.customTelemetry.delete(deploymentId);
    } else {
      this.customTelemetry.clear();
    }
  }

  private resolveConfiguredEndpoint(integrations: IntegrationRecord[]): string | null {
    const envEndpoint = (process.env.PROMETHEUS_URL || '').trim();
    if (envEndpoint && /^https?:\/\//i.test(envEndpoint)) {
      return envEndpoint.replace(/\/+$/, '');
    }

    const promIntegration = integrations.find(
      (i) =>
        i.status === 'CONNECTED' &&
        (i.category === 'OBSERVABILITY' || i.name.toLowerCase().includes('prometheus')) &&
        typeof i.config?.endpoint === 'string' &&
        /^https?:\/\//i.test(i.config.endpoint) &&
        !/\.acme\./i.test(i.config.endpoint)
    );

    return promIntegration?.config?.endpoint
      ? String(promIntegration.config.endpoint).trim().replace(/\/+$/, '')
      : null;
  }

  private async queryScalar(endpoint: string, promQl: string): Promise<number | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const url = `${endpoint}/api/v1/query?query=${encodeURIComponent(promQl)}`;
      const res = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        status?: string;
        data?: { result?: Array<{ value?: [number, string] }> };
      };
      const rawVal = body?.data?.result?.[0]?.value?.[1];
      if (rawVal === undefined) return null;
      const parsed = Number.parseFloat(rawVal);
      return Number.isFinite(parsed) ? parsed : null;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async testEndpoint(endpoint: string): Promise<{ connected: boolean; latencyMs: number; message: string }> {
    const clean = endpoint.trim().replace(/\/+$/, '');
    const start = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${clean}/api/v1/status/buildinfo`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      const latencyMs = Date.now() - start;
      if (!res.ok) {
        return {
          connected: false,
          latencyMs,
          message: `Prometheus endpoint returned HTTP ${res.status}`,
        };
      }
      return {
        connected: true,
        latencyMs,
        message: `Verified Prometheus API connectivity (${latencyMs}ms).`,
      };
    } catch (err) {
      return {
        connected: false,
        latencyMs: Date.now() - start,
        message: `Prometheus connectivity failed: ${(err as Error).message}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  public async queryLiveTelemetry(endpoint: string, serviceName: string): Promise<TelemetryResolutionResult> {
    const safeSvc = serviceName.replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase();
    try {
      const [errorRate, p95LatencySeconds, rps] = await Promise.all([
        this.queryScalar(
          endpoint,
          `sum(rate(http_requests_total{service="${safeSvc}",status=~"5.."}[2m])) / sum(rate(http_requests_total{service="${safeSvc}"}[2m])) * 100`
        ),
        this.queryScalar(
          endpoint,
          `histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket{service="${safeSvc}"}[2m])) by (le))`
        ),
        this.queryScalar(endpoint, `sum(rate(http_requests_total{service="${safeSvc}"}[2m])) * 60`),
      ]);

      if (errorRate === null && p95LatencySeconds === null && rps === null) {
        return {
          configured: true,
          source: 'UNAVAILABLE_ERROR',
          message: `Prometheus responded at ${endpoint}, but returned no telemetry series for service '${safeSvc}'.`,
        };
      }

      return {
        configured: true,
        source: 'LIVE_VERIFIED',
        telemetry: {
          errorRate: errorRate !== null ? parseFloat(errorRate.toFixed(3)) : 0,
          p95Latency: p95LatencySeconds !== null ? Math.round(p95LatencySeconds * 1000) : 0,
          requestsPerMinute: rps !== null ? Math.round(rps) : 0,
          cpuUtilization: 0,
          memoryUtilization: 0,
          capturedAt: new Date().toISOString(),
          isStale: false,
          telemetryStatus: 'LIVE_VERIFIED',
        },
      };
    } catch (err) {
      return {
        configured: true,
        source: 'UNAVAILABLE_ERROR',
        message: `Failed to query Prometheus at ${endpoint}: ${(err as Error).message}`,
      };
    }
  }

  public async resolveTelemetry(
    orgId: string,
    deploymentId: string,
    serviceName: string
  ): Promise<TelemetryResolutionResult> {
    // 1. Explicit simulation override (used by Simulation Demo Mode & controlled unit tests)
    const override = this.customTelemetry.get(deploymentId);
    if (override) {
      const telemetry = await this.getTelemetry(deploymentId);
      return {
        configured: true,
        source: 'SIMULATED',
        telemetry: { ...telemetry, telemetryStatus: 'SIMULATED' },
      };
    }

    // 2. Check configured Prometheus integration or PROMETHEUS_URL
    const integrations = orgId ? await db.listIntegrations(orgId) : [];
    const endpoint = this.resolveConfiguredEndpoint(integrations);
    if (endpoint) {
      return this.queryLiveTelemetry(endpoint, serviceName);
    }

    // 3. Honest unavailable reporting when not configured (never fabricate 0.04% / 185ms)
    return {
      configured: false,
      source: 'UNAVAILABLE_UNCONFIGURED',
      message: 'Prometheus telemetry provider is not configured for this organization.',
    };
  }

  public async getTelemetry(deploymentId: string): Promise<PrometheusTelemetry> {
    const override = this.customTelemetry.get(deploymentId);
    const now = Date.now();
    const lastUpdated = override?.lastUpdatedMs || now;
    const isStale = now - lastUpdated > 90000;

    if (override && !isStale) {
      return {
        errorRate: override.errorRate ?? 0.04,
        p95Latency: override.p95Latency ?? 180,
        requestsPerMinute: override.requestsPerMinute ?? 12800,
        cpuUtilization: override.cpuUtilization ?? 38,
        memoryUtilization: override.memoryUtilization ?? 54,
        capturedAt: new Date(lastUpdated).toISOString(),
        isStale: false,
        telemetryStatus: 'SIMULATED',
      };
    }

    if (isStale) {
      return {
        errorRate: 0.04,
        p95Latency: 180,
        requestsPerMinute: 12000,
        cpuUtilization: 35,
        memoryUtilization: 50,
        capturedAt: new Date(lastUpdated).toISOString(),
        isStale: true,
        telemetryStatus: 'SIMULATED',
      };
    }

    return {
      errorRate: 0,
      p95Latency: 0,
      requestsPerMinute: 0,
      cpuUtilization: 0,
      memoryUtilization: 0,
      capturedAt: new Date().toISOString(),
      isStale: true,
      telemetryStatus: 'UNAVAILABLE_UNCONFIGURED',
      message: 'Prometheus telemetry provider is not configured.',
    };
  }

  public simulateMetricBreach(deploymentId: string, errorRate = 3.8, p95Latency = 420): void {
    this.customTelemetry.set(deploymentId, {
      errorRate,
      p95Latency,
      requestsPerMinute: 11200,
      cpuUtilization: 78,
      memoryUtilization: 84,
      lastUpdatedMs: Date.now(),
    });
  }

  public simulateRecovery(deploymentId: string): void {
    this.customTelemetry.set(deploymentId, {
      errorRate: 0.02,
      p95Latency: 165,
      requestsPerMinute: 14200,
      cpuUtilization: 34,
      memoryUtilization: 52,
      lastUpdatedMs: Date.now(),
    });
  }

  public simulateStaleData(deploymentId: string): void {
    this.customTelemetry.set(deploymentId, {
      lastUpdatedMs: Date.now() - 100000,
    });
  }
}

export const prometheusClient = new PrometheusClient();
