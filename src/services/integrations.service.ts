import { Integration } from '../types/integration';
import { mockIntegrations } from '../data/mockIntegrations';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface IntegrationTestResult {
  connected?: boolean;
  ok?: boolean;
  status?: string;
  latencyMs?: number;
  message?: string;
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
}

export const integrationsService = new IntegrationsService();
