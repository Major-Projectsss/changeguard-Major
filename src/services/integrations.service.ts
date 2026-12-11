import { Integration } from '../types/integration';
import { apiClient } from './apiClient';

export interface IntegrationTestResult {
  connected?: boolean;
  ok?: boolean;
  status?: string;
  mode?: string;
  latencyMs?: number;
  message?: string;
}

export interface GitHubRepositoryMapping {
  id: string;
  organizationId: string;
  fullName: string;
  owner: string;
  name: string;
  installationId?: string;
  defaultBranch: string;
  environment: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';
  serviceId?: string;
  serviceName?: string;
  webhookActive: boolean;
  lastSyncAt?: string;
  lastDeliveryId?: string;
}

export interface GitHubRepositoriesResponse {
  mapped: GitHubRepositoryMapping[];
  availableFromGitHub: Array<{
    id: number;
    fullName: string;
    name: string;
    private: boolean;
    defaultBranch: string;
    htmlUrl: string;
  }>;
  githubAppConfigured: boolean;
  githubError?: string;
}

export interface WebhookDelivery {
  id: string;
  deliveryId: string;
  event: string;
  action: string;
  repository: string;
  prNumber?: number;
  status: 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'IGNORED' | 'REJECTED' | 'FAILED';
  changeId?: string;
  error?: string;
  receivedAt: string;
  processedAt?: string;
}

class IntegrationsService {
  async getIntegrations(): Promise<Integration[]> {
    return apiClient.get<Integration[]>('/integrations');
  }

  async updateIntegration(id: string, updates: Partial<Integration>): Promise<Integration> {
    return apiClient.patch<Integration>(`/integrations/${encodeURIComponent(id)}`, updates);
  }

  async testIntegration(id: string): Promise<IntegrationTestResult> {
    return apiClient.post<IntegrationTestResult>(`/integrations/${encodeURIComponent(id)}/test`);
  }

  async listGitHubRepositories(includeInstallationRepos = true): Promise<GitHubRepositoriesResponse> {
    return apiClient.get<GitHubRepositoriesResponse>('/github/repositories', {
      params: { includeInstallationRepos: includeInstallationRepos ? 'true' : 'false' },
    });
  }

  async registerGitHubRepository(payload: {
    fullName: string;
    installationId?: string;
    defaultBranch?: string;
    environment?: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';
    serviceId?: string;
    serviceName?: string;
  }): Promise<GitHubRepositoryMapping> {
    return apiClient.post<GitHubRepositoryMapping>('/github/repositories', payload);
  }

  async listWebhookDeliveries(): Promise<WebhookDelivery[]> {
    return apiClient.get<WebhookDelivery[]>('/webhook/deliveries');
  }
}

export const integrationsService = new IntegrationsService();
