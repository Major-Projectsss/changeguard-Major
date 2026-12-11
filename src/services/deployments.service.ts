import { Deployment } from '../types/deployment';
import { apiClient } from './apiClient';

export interface ListDeploymentsParams {
  environment?: string;
  status?: string;
  serviceId?: string;
  changeId?: string;
}

export interface DeploymentVerification {
  telemetryStatus: string;
  telemetry?: {
    errorRate: number;
    p95Latency: number;
    requestsPerMinute: number;
    cpuUtilization?: number;
    memoryUtilization?: number;
    message?: string;
  };
  signals: Array<{
    id: string;
    name: string;
    description: string;
    metricKey: string;
    operator: '<' | '>' | '<=' | '>=';
    threshold: number;
    currentValue: number;
    unit: string;
    status: 'PASSED' | 'WARNING' | 'FAILED';
    evaluatedAt: string;
  }>;
  breachReason?: string;
}

class DeploymentsService {
  async getDeployments(params?: ListDeploymentsParams): Promise<Deployment[]> {
    const queryParams: Record<string, string> = {};
    if (params?.environment && params.environment !== 'ALL') queryParams.environment = params.environment;
    if (params?.status && params.status !== 'ALL') queryParams.status = params.status;
    if (params?.serviceId) queryParams.serviceId = params.serviceId;
    if (params?.changeId) queryParams.changeId = params.changeId;
    return apiClient.get<Deployment[]>('/deployments', { params: queryParams });
  }

  async getDeploymentById(id: string): Promise<Deployment> {
    return apiClient.get<Deployment>(`/deployments/${encodeURIComponent(id)}`);
  }

  async getVerification(id: string): Promise<DeploymentVerification> {
    return apiClient.get<DeploymentVerification>(`/deployments/${encodeURIComponent(id)}/verification`);
  }

  async promoteDeployment(id: string): Promise<Deployment> {
    return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/promote`);
  }

  async pauseDeployment(id: string, reason?: string): Promise<Deployment> {
    return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/pause`, { reason: reason || 'Operator manual pause' });
  }

  async rollbackDeployment(id: string, reason?: string): Promise<Deployment> {
    return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/rollback`, { reason: reason || 'Operator requested rollback' });
  }

  async abortDeployment(id: string): Promise<Deployment> {
    return apiClient.post<Deployment>(`/deployments/${encodeURIComponent(id)}/abort`);
  }
}

export const deploymentsService = new DeploymentsService();
