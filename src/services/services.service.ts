import { Service } from '../types/service';
import { mockServices } from '../data/mockServices';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface ListServicesParams {
  tier?: string;
  health?: string;
  environment?: string;
}

export interface ServiceSyncResult {
  discovered: number;
  synced: number;
  totalServices: number;
}

class ServicesService {
  private demoServices: Service[] = [...mockServices];

  async getServices(params?: ListServicesParams): Promise<Service[]> {
    if (isLiveMode()) {
      const queryParams: Record<string, string> = {};
      if (params?.tier && params.tier !== 'ALL') queryParams.tier = params.tier;
      if (params?.health && params.health !== 'ALL') queryParams.health = params.health;
      if (params?.environment && params.environment !== 'ALL') queryParams.environment = params.environment;

      return apiClient.get<Service[]>('/services', { params: queryParams });
    }

    return Promise.resolve([...this.demoServices]);
  }

  async getServiceById(id: string): Promise<Service> {
    if (isLiveMode()) {
      return apiClient.get<Service>(`/services/${encodeURIComponent(id)}`);
    }

    const found = this.demoServices.find(
      s => s.id === id || s.slug === id || s.name.toLowerCase().includes(id.toLowerCase())
    );
    if (!found) {
      throw new Error(`Service "${id}" not found in demo data.`);
    }
    return Promise.resolve(found);
  }

  async syncServices(): Promise<ServiceSyncResult> {
    if (isLiveMode()) {
      return apiClient.post<ServiceSyncResult>('/services/sync');
    }

    return Promise.resolve({
      discovered: this.demoServices.length,
      synced: this.demoServices.length,
      totalServices: this.demoServices.length,
    });
  }
}

export const servicesService = new ServicesService();
