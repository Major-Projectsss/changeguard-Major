import { Change, ChangeStatus } from '../types/change';
import { apiClient } from './apiClient';

export interface ListChangesParams {
  status?: string;
  riskLevel?: string;
  repository?: string;
  environment?: string;
  q?: string;
  page?: number;
  limit?: number;
}

class ChangesService {
  async getChanges(params?: ListChangesParams): Promise<Change[]> {
    const queryParams: Record<string, string | number> = {};
    for (const key of ['status', 'riskLevel', 'repository', 'environment', 'q'] as const) {
      const value = params?.[key];
      if (value && value !== 'ALL') queryParams[key] = value;
    }
    if (params?.page) queryParams.page = params.page;
    if (params?.limit) queryParams.limit = params.limit;
    return apiClient.get<Change[]>('/changes', { params: queryParams });
  }

  async getChangeById(id: string): Promise<Change> {
    return apiClient.get<Change>(`/changes/${encodeURIComponent(id)}`);
  }

  async approveChange(id: string): Promise<Change> {
    return apiClient.post<Change>(`/changes/${encodeURIComponent(id)}/approve`);
  }

  async rejectChange(id: string): Promise<Change> {
    return apiClient.post<Change>(`/changes/${encodeURIComponent(id)}/reject`);
  }

  async updateChangeStatus(id: string, status: ChangeStatus): Promise<Change> {
    if (status === 'APPROVED') return this.approveChange(id);
    if (status === 'REJECTED') return this.rejectChange(id);
    throw new Error(`Direct status update to ${status} is not supported by the API.`);
  }

  async analyzeChange(body: { repository: string; pullRequestNumber: number }): Promise<Change> {
    return apiClient.post<Change>('/changes/analyze', body);
  }
}

export const changesService = new ChangesService();
