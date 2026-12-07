import { Integration } from '../types/integration';
import { mockIntegrations } from '../data/mockIntegrations';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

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
  private demoIntegrations: Integration[] = [...mockIntegrations];

  async getIntegrations(): Promise<Integration[]> {
    if (isLiveMode()) {
      return apiClient.get<Integration[]>('/integrations');
    }
    return Promise.resolve([...this.demoIntegrations]);
  }

  async updateIntegration(id: string, updates: Partial<Integration>): Promise<Integration> {
    if (isLiveMode()) {
      return apiClient.patch<Integration>(`/integrations/${encodeURIComponent(id)}`, updates);
    }

    const idx = this.demoIntegrations.findIndex(i => i.id === id);
    if (idx === -1) {
      throw new Error(`Integration "${id}" not found in demo data.`);
    }
    this.demoIntegrations[idx] = {
      ...this.demoIntegrations[idx],
      ...updates,
      lastSyncAt: 'Just now',
    };
    return Promise.resolve(this.demoIntegrations[idx]);
  }

  async testIntegration(id: string): Promise<IntegrationTestResult> {
    if (isLiveMode()) {
      return apiClient.post<IntegrationTestResult>(`/integrations/${encodeURIComponent(id)}/test`);
    }
    return Promise.resolve({
      connected: true,
      ok: true,
      latencyMs: 38,
      message: 'Demo connector heartbeat verified.',
    });
  }

  async listGitHubRepositories(includeInstallationRepos = true): Promise<GitHubRepositoriesResponse> {
    if (!isLiveMode()) {
      return {
        mapped: [],
        availableFromGitHub: [],
        githubAppConfigured: false,
      };
    }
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
    if (!isLiveMode()) {
      throw new Error('Repository registration is only available in Live API mode.');
    }
    return apiClient.post<GitHubRepositoryMapping>('/github/repositories', payload);
  }

  async listWebhookDeliveries(): Promise<WebhookDelivery[]> {
    if (!isLiveMode()) {
      return [];
    }
    return apiClient.get<WebhookDelivery[]>('/webhook/deliveries');
  }
}

export const integrationsService = new IntegrationsService();
