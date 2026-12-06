import { Change, ChangeStatus } from '../types/change';
import { mockChanges } from '../data/mockChanges';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface ListChangesParams {
  status?: string;
  riskLevel?: string;
  repository?: string;
  environment?: string;
  page?: number;
  limit?: number;
}

class ChangesService {
  private demoChanges: Change[] = [...mockChanges];

  async getChanges(params?: ListChangesParams): Promise<Change[]> {
    if (isLiveMode()) {
      const queryParams: Record<string, string | number> = {};
      if (params?.status && params.status !== 'ALL') queryParams.status = params.status;
      if (params?.riskLevel && params.riskLevel !== 'ALL') queryParams.riskLevel = params.riskLevel;
      if (params?.repository && params.repository !== 'ALL') queryParams.repository = params.repository;
      if (params?.environment && params.environment !== 'ALL') queryParams.environment = params.environment;
      if (params?.page) queryParams.page = params.page;
      if (params?.limit) queryParams.limit = params.limit;

      return apiClient.get<Change[]>('/changes', { params: queryParams });
    }

    // Demo mode: Return in-memory changes
    return Promise.resolve([...this.demoChanges]);
  }

  async getChangeById(id: string): Promise<Change> {
    if (isLiveMode()) {
      return apiClient.get<Change>(`/changes/${encodeURIComponent(id)}`);
    }

    // Demo mode: Find in-memory
    const found = this.demoChanges.find(
      c => c.id === id || c.id === `pr-${id}` || c.number === Number(id) || String(c.number) === id
    );
    if (!found) {
      throw new Error(`Change record #${id} not found in demo data.`);
    }
    return Promise.resolve(found);
  }

  async approveChange(id: string): Promise<Change> {
    if (isLiveMode()) {
      return apiClient.post<Change>(`/changes/${encodeURIComponent(id)}/approve`);
    }

    // Demo mode: Mutate local array
    const index = this.demoChanges.findIndex(
      c => c.id === id || c.id === `pr-${id}` || c.number === Number(id) || String(c.number) === id
    );
    if (index !== -1) {
      this.demoChanges[index] = {
        ...this.demoChanges[index],
        status: 'APPROVED',
        updatedAt: 'Just now',
      };
      return Promise.resolve(this.demoChanges[index]);
    }
    throw new Error(`Change record #${id} not found to approve.`);
  }

  async rejectChange(id: string): Promise<Change> {
    if (isLiveMode()) {
      return apiClient.post<Change>(`/changes/${encodeURIComponent(id)}/reject`);
    }

    // Demo mode: Mutate local array
    const index = this.demoChanges.findIndex(
      c => c.id === id || c.id === `pr-${id}` || c.number === Number(id) || String(c.number) === id
    );
    if (index !== -1) {
      this.demoChanges[index] = {
        ...this.demoChanges[index],
        status: 'REJECTED',
        updatedAt: 'Just now',
      };
      return Promise.resolve(this.demoChanges[index]);
    }
    throw new Error(`Change record #${id} not found to reject.`);
  }

  async updateChangeStatus(id: string, status: ChangeStatus): Promise<Change> {
    if (isLiveMode()) {
      // Backend handles status transitions via approve or reject
      if (status === 'APPROVED') {
        return this.approveChange(id);
      }
      if (status === 'REJECTED') {
        return this.rejectChange(id);
      }
      throw new Error(`Direct status update to ${status} is not supported in Live API mode.`);
    }

    const index = this.demoChanges.findIndex(
      c => c.id === id || c.id === `pr-${id}` || c.number === Number(id) || String(c.number) === id
    );
    if (index !== -1) {
      this.demoChanges[index] = {
        ...this.demoChanges[index],
        status,
        updatedAt: 'Just now',
      };
      return Promise.resolve(this.demoChanges[index]);
    }
    throw new Error(`Change record #${id} not found to update.`);
  }

  async analyzeChange(body: {
    title: string;
    repository: string;
    authorName?: string;
    files: Array<{ filename: string; status: string; additions: number; deletions: number; patch?: string }>;
    sqlContent?: string;
  }): Promise<Change> {
    if (isLiveMode()) {
      return apiClient.post<Change>('/changes/analyze', body);
    }

    // Demo mode: return first demo change
    return Promise.resolve(this.demoChanges[0]);
  }
}

export const changesService = new ChangesService();
