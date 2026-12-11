import { Incident, IncidentSeverity, IncidentStatus } from '../types/incident';
import { apiClient } from './apiClient';

export interface ListIncidentsParams {
  severity?: string;
  status?: string;
}

export interface CreateIncidentPayload {
  title: string;
  severity?: IncidentSeverity;
  affectedServices?: string[];
  relatedDeploymentId?: string;
  relatedChangeId?: string;
  rca_summary?: string;
}

export interface UpdateIncidentStatusPayload {
  status: IncidentStatus;
  comment?: string;
}

export interface UpdateIncidentRcaPayload {
  summary?: string;
  triggerMechanism?: string;
  failureContainedBy?: string;
  preventativeRecommendation?: string;
}

class IncidentsService {
  async getIncidents(params?: ListIncidentsParams): Promise<Incident[]> {
    const queryParams: Record<string, string> = {};
    if (params?.severity && params.severity !== 'ALL') queryParams.severity = params.severity;
    if (params?.status && params.status !== 'ALL') queryParams.status = params.status;
    return apiClient.get<Incident[]>('/incidents', { params: queryParams });
  }

  async getIncidentById(id: string): Promise<Incident> {
    return apiClient.get<Incident>(`/incidents/${encodeURIComponent(id)}`);
  }

  async createIncident(payload: CreateIncidentPayload): Promise<Incident> {
    return apiClient.post<Incident>('/incidents', payload);
  }

  async updateStatus(id: string, payload: UpdateIncidentStatusPayload): Promise<Incident> {
    return apiClient.patch<Incident>(`/incidents/${encodeURIComponent(id)}/status`, payload);
  }

  async updateRca(id: string, payload: UpdateIncidentRcaPayload): Promise<Incident> {
    return apiClient.patch<Incident>(`/incidents/${encodeURIComponent(id)}/rca`, payload);
  }
}

export const incidentsService = new IncidentsService();
