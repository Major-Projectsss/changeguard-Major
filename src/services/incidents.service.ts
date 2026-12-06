import { Incident, IncidentSeverity, IncidentStatus } from '../types/incident';
import { mockIncidents } from '../data/mockIncidents';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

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
  private demoIncidents: Incident[] = [...mockIncidents];

  async getIncidents(params?: ListIncidentsParams): Promise<Incident[]> {
    if (isLiveMode()) {
      const queryParams: Record<string, string> = {};
      if (params?.severity && params.severity !== 'ALL') queryParams.severity = params.severity;
      if (params?.status && params.status !== 'ALL') queryParams.status = params.status;

      return apiClient.get<Incident[]>('/incidents', { params: queryParams });
    }

    return Promise.resolve([...this.demoIncidents]);
  }

  async getIncidentById(id: string): Promise<Incident> {
    if (isLiveMode()) {
      return apiClient.get<Incident>(`/incidents/${encodeURIComponent(id)}`);
    }

    const found = this.demoIncidents.find(
      inc =>
        inc.id === id ||
        inc.code.toLowerCase() === id.toLowerCase() ||
        inc.code.toLowerCase() === `inc-${id.toLowerCase()}`
    );
    if (!found) {
      throw new Error(`Incident "${id}" not found in demo data.`);
    }
    return Promise.resolve(found);
  }

  async createIncident(payload: CreateIncidentPayload): Promise<Incident> {
    if (isLiveMode()) {
      return apiClient.post<Incident>('/incidents', payload);
    }

    const num = Math.floor(Math.random() * 900) + 100;
    const newInc: Incident = {
      id: `inc-${Date.now()}`,
      code: `INC-${num}`,
      title: payload.title,
      severity: payload.severity || 'SEV-2',
      status: 'INVESTIGATING',
      startedAt: 'Just now',
      durationFormatted: '1m',
      affectedServices: payload.affectedServices?.length ? payload.affectedServices : ['Checkout API'],
      relatedDeploymentId: payload.relatedDeploymentId,
      relatedChangeId: payload.relatedChangeId,
      rootCauseAnalysis: {
        summary: payload.rca_summary || 'Investigation initiated from ChangeGuard console.',
        triggerMechanism: 'Pending root cause confirmation.',
        failureContainedBy: 'Manual operator containment.',
        preventativeRecommendation: 'Pending postmortem recommendations.',
      },
      metrics: {
        peakErrorRate: '0.0%',
        peakP95Latency: '0ms',
        impactedRequests: 0,
        impactedUsers: 0,
      },
      timeline: [
        {
          id: `tl-${Date.now()}`,
          timestamp: new Date().toISOString(),
          timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          title: 'Incident Declared',
          description: payload.title,
          actor: 'Operator',
          isAutomatic: false,
          type: 'TRIGGER',
        },
      ],
      actionsTaken: ['Incident opened in ChangeGuard'],
    };
    this.demoIncidents.unshift(newInc);
    return Promise.resolve(newInc);
  }

  async updateStatus(id: string, payload: UpdateIncidentStatusPayload): Promise<Incident> {
    if (isLiveMode()) {
      return apiClient.patch<Incident>(`/incidents/${encodeURIComponent(id)}/status`, payload);
    }

    const index = this.demoIncidents.findIndex(
      inc =>
        inc.id === id ||
        inc.code.toLowerCase() === id.toLowerCase() ||
        inc.code.toLowerCase() === `inc-${id.toLowerCase()}`
    );
    if (index === -1) {
      throw new Error(`Incident "${id}" not found in demo data.`);
    }

    const existing = this.demoIncidents[index];
    const updated: Incident = {
      ...existing,
      status: payload.status,
      resolvedAt: payload.status === 'RESOLVED' ? new Date().toISOString() : existing.resolvedAt,
      timeline: [
        ...existing.timeline,
        {
          id: `tl-${Date.now()}`,
          timestamp: new Date().toISOString(),
          timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          title: `Status updated to ${payload.status}`,
          description: payload.comment || `Incident transitioned to ${payload.status}`,
          actor: 'Operator',
          isAutomatic: false,
          type: payload.status === 'RESOLVED' ? 'RESOLVE' : 'MITIGATION',
        },
      ],
    };
    this.demoIncidents[index] = updated;
    return Promise.resolve(updated);
  }

  async updateRca(id: string, payload: UpdateIncidentRcaPayload): Promise<Incident> {
    if (isLiveMode()) {
      return apiClient.patch<Incident>(`/incidents/${encodeURIComponent(id)}/rca`, payload);
    }

    const index = this.demoIncidents.findIndex(
      inc =>
        inc.id === id ||
        inc.code.toLowerCase() === id.toLowerCase() ||
        inc.code.toLowerCase() === `inc-${id.toLowerCase()}`
    );
    if (index === -1) {
      throw new Error(`Incident "${id}" not found in demo data.`);
    }

    const existing = this.demoIncidents[index];
    const updated: Incident = {
      ...existing,
      rootCauseAnalysis: {
        summary: payload.summary ?? existing.rootCauseAnalysis.summary,
        triggerMechanism: payload.triggerMechanism ?? existing.rootCauseAnalysis.triggerMechanism,
        failureContainedBy: payload.failureContainedBy ?? existing.rootCauseAnalysis.failureContainedBy,
        preventativeRecommendation:
          payload.preventativeRecommendation ?? existing.rootCauseAnalysis.preventativeRecommendation,
      },
    };
    this.demoIncidents[index] = updated;
    return Promise.resolve(updated);
  }
}

export const incidentsService = new IncidentsService();
