import { Service } from '../types/service';
import { apiClient } from './apiClient';

export interface ListServicesParams {
  tier?: string;
  health?: string;
  environment?: string;
}

export interface ServiceSyncResult {
  discovered: number;
  synced: number;
  totalServices: number;
  discoveryMode?: string;
  discoveryMessage?: string;
  telemetrySource?: string;
}

class ServicesService {
  async getServices(params?: ListServicesParams): Promise<Service[]> {
    const queryParams: Record<string, string> = {};
    if (params?.tier && params.tier !== 'ALL') queryParams.tier = params.tier;
    if (params?.health && params.health !== 'ALL') queryParams.health = params.health;
    if (params?.environment && params.environment !== 'ALL') queryParams.environment = params.environment;
    return apiClient.get<Service[]>('/services', { params: queryParams });
  }

  async getServiceById(id: string): Promise<Service> {
    return apiClient.get<Service>(`/services/${encodeURIComponent(id)}`);
  }

  async syncServices(): Promise<ServiceSyncResult> {
    return apiClient.post<ServiceSyncResult>('/services/sync');
  }
}

export const servicesService = new ServicesService();
