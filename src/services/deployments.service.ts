import { Deployment } from '../types/deployment';
import { mockDeployments } from '../data/mockDeployments';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface ListDeploymentsParams {
  environment?: string;
  status?: string;
  serviceId?: string;
}

class DeploymentsService {
  private demoDeployments: Deployment[] = [...mockDeployments];

  async getDeployments(params?: ListDeploymentsParams): Promise<Deployment[]> {
    if (isLiveMode()) {
      const queryParams: Record<string, string> = {};
      if (params?.environment && params.environment !== 'ALL') queryParams.environment = params.environment;
      if (params?.status && params.status !== 'ALL') queryParams.status = params.status;
      if (params?.serviceId) queryParams.serviceId = params.serviceId;

      return apiClient.get<Deployment[]>('/deployments', { params: queryParams });
    }

    // Demo Mode: return memory data
    return Promise.resolve([...this.demoDeployments]);
  }

  async getDeploymentById(id: string): Promise<Deployment> {
    if (isLiveMode()) {
      return apiClient.get<Deployment>(`/deployments/${encodeURIComponent(id)}`);
    }

    const found = this.demoDeployments.find(
      d => d.id === id || d.serviceId === id || d.serviceName.toLowerCase().includes(id.toLowerCase())
    );
    if (!found) {
      throw new Error(`Deployment "${id}" not found in demo data.`);
    }
    return Promise.resolve(found);
  }

  async promoteDeployment(id: string): Promise<Deployment> {
    if (isLiveMode()) {
      return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/promote`);
    }

    // Demo Mode
    const dep = this.demoDeployments.find(d => d.id === id);
    if (!dep) throw new Error(`Deployment "${id}" not found.`);

    const nextStages = dep.stages;
    const nextIdx = Math.min(dep.currentStageIndex + 1, nextStages.length - 1);
    const targetTraffic = nextStages[nextIdx];
    const isFull = targetTraffic === 100;

    dep.currentTrafficPercentage = targetTraffic;
    dep.targetTrafficPercentage = targetTraffic;
    dep.currentStageIndex = nextIdx;
    dep.status = isFull ? 'PROMOTED' : 'MONITORING';
    dep.health = 'HEALTHY';
    dep.updatedAt = 'Just now';

    dep.timeline.unshift({
      id: `tl-${Date.now()}`,
      timestamp: new Date().toISOString(),
      timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      title: isFull ? 'Deployment 100% Promoted' : `Traffic Promoted to ${targetTraffic}%`,
      description: isFull
        ? 'Rollout reached full production traffic. All verification gates passed.'
        : `Advanced canary traffic to stage ${nextIdx + 1} (${targetTraffic}%).`,
      type: 'SUCCESS',
      actor: 'Operator',
    });

    return Promise.resolve({ ...dep });
  }

  async pauseDeployment(id: string, reason?: string): Promise<Deployment> {
    if (isLiveMode()) {
      return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/pause`, {
        reason: reason || 'Operator manual pause',
      });
    }

    const dep = this.demoDeployments.find(d => d.id === id);
    if (!dep) throw new Error(`Deployment "${id}" not found.`);

    dep.status = 'PAUSED';
    dep.health = 'WARNING';
    dep.pausedReason = reason || 'Telemetry threshold breach approaching limit.';
    dep.updatedAt = 'Just now';

    dep.timeline.unshift({
      id: `tl-${Date.now()}`,
      timestamp: new Date().toISOString(),
      timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      title: 'Rollout Paused',
      description: `Deployment paused. Reason: ${dep.pausedReason}`,
      type: 'WARNING',
      actor: 'Policy Engine / Operator',
    });

    return Promise.resolve({ ...dep });
  }

  async rollbackDeployment(id: string, reason?: string): Promise<Deployment> {
    if (isLiveMode()) {
      return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/rollback`, {
        reason: reason || 'Error rate exceeded production threshold',
      });
    }

    const dep = this.demoDeployments.find(d => d.id === id);
    if (!dep) throw new Error(`Deployment "${id}" not found.`);

    dep.status = 'ROLLED_BACK';
    dep.health = 'HEALTHY';
    dep.currentTrafficPercentage = 0;
    dep.targetTrafficPercentage = 0;
    dep.rollbackReason = reason || 'Error rate exceeded production safety threshold.';
    dep.updatedAt = 'Just now';
    dep.completedAt = 'Just now';

    dep.currentTelemetry.errorRate = 0.08;
    dep.currentTelemetry.p95Latency = 160;

    dep.signals = dep.signals.map(s => ({
      ...s,
      status: 'PASSED',
      currentValue: s.metricKey === 'http_error_rate' ? 0.08 : s.metricKey === 'p95_latency' ? 160 : s.currentValue,
    }));

    dep.timeline.unshift({
      id: `tl-${Date.now()}`,
      timestamp: new Date().toISOString(),
      timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      title: `Automated Rollback to ${dep.previousVersion} Completed`,
      description: `Traffic immediately reverted to baseline ${dep.previousVersion}. Blast radius safely contained.`,
      type: 'DANGER',
      actor: 'ChangeGuard Rollback Controller',
    });

    return Promise.resolve({ ...dep });
  }

  async abortDeployment(id: string): Promise<Deployment> {
    if (isLiveMode()) {
      return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/abort`);
    }

    return this.rollbackDeployment(id, 'Deployment aborted by operator.');
  }

  async simulateFailure(id: string, failureParams?: { errorRate?: number; p95Latency?: number }): Promise<Deployment> {
    if (isLiveMode()) {
      return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/simulate-failure`, failureParams || {
        errorRate: 3.7,
        p95Latency: 840,
      });
    }

    const dep = this.demoDeployments.find(d => d.id === id);
    if (!dep) throw new Error(`Deployment "${id}" not found.`);

    dep.currentTelemetry.errorRate = 3.7;
    dep.currentTelemetry.p95Latency = 840;
    dep.currentTelemetry.cpuUtilization = 78;
    dep.health = 'CRITICAL';
    dep.status = 'PAUSED';
    dep.pausedReason = 'Telemetry Error Rate (3.7%) breached Policy Threshold (< 1.0%).';
    dep.updatedAt = 'Just now';

    dep.signals = dep.signals.map(s => {
      if (s.metricKey === 'http_error_rate') return { ...s, currentValue: 3.7, status: 'FAILED' as const };
      if (s.metricKey === 'p95_latency') return { ...s, currentValue: 840, status: 'FAILED' as const };
      if (s.metricKey === 'cpu_usage') return { ...s, currentValue: 78, status: 'WARNING' as const };
      return s;
    });

    dep.telemetryHistory.push({
      timestamp: '10:52',
      errorRate: 3.7,
      p95Latency: 840,
      requestsPerMinute: 13200,
      cpuUtilization: 78,
      memoryUtilization: 72,
      canaryTrafficPercentage: dep.currentTrafficPercentage,
    });

    dep.timeline.unshift({
      id: `tl-${Date.now()}`,
      timestamp: new Date().toISOString(),
      timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      title: 'CRITICAL: Error Rate Spiked to 3.7% (Breach)',
      description: 'Threshold exceeded (< 1.0%). Autonomous policy triggered: Traffic progression halted.',
      type: 'DANGER',
      actor: 'ChangeGuard Verification Engine',
    });

    return Promise.resolve({ ...dep });
  }

  async simulateRecovery(id: string): Promise<Deployment> {
    if (isLiveMode()) {
      return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/simulate-recovery`);
    }

    return this.getDeploymentById(id);
  }
}

export const deploymentsService = new DeploymentsService();
