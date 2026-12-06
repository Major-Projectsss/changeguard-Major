import { AuditEvent, AuditActionType } from '../types/audit';
import { mockAuditEvents } from '../data/mockAuditEvents';
import { apiClient, ApiError } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface ListAuditParams {
  action?: string;
  actor?: string;
  resourceType?: string;
  result?: string;
  page?: number;
  limit?: number;
}

export interface AuditListMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AuditListResult {
  data: AuditEvent[];
  meta: AuditListMeta;
}

const getApiBaseUrl = (): string => {
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
      const env = (import.meta as any).env;
      if (env.VITE_API_BASE_URL) return env.VITE_API_BASE_URL;
      if (env.VITE_API_URL) return env.VITE_API_URL;
    }
  } catch {
    // ignore
  }
  return 'http://localhost:3000/api/v1';
};

class AuditService {
  private demoEvents: AuditEvent[] = [...mockAuditEvents];

  async getAuditLog(params?: ListAuditParams): Promise<AuditListResult> {
    if (isLiveMode()) {
      const queryParams: Record<string, string | number> = {};
      if (params?.action && params.action !== 'ALL') queryParams.action = params.action;
      if (params?.actor) queryParams.actor = params.actor;
      if (params?.resourceType && params.resourceType !== 'ALL') queryParams.resourceType = params.resourceType;
      if (params?.result && params.result !== 'ALL') queryParams.result = params.result;
      if (params?.page) queryParams.page = params.page;
      if (params?.limit) queryParams.limit = params.limit;

      return apiClient.get<AuditListResult>('/audit-log', {
        raw: true,
        params: queryParams,
      });
    }

    const page = params?.page || 1;
    const limit = params?.limit || 20;
    const total = this.demoEvents.length;
    const start = (page - 1) * limit;
    return Promise.resolve({
      data: this.demoEvents.slice(start, start + limit),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  }

  async exportCsv(demoFallbackEvents?: AuditEvent[]): Promise<void> {
    let csvContent: string;

    if (isLiveMode()) {
      const baseUrl = getApiBaseUrl();
      const token = apiClient.getToken();
      const headers: Record<string, string> = {};
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const response = await fetch(`${baseUrl}/audit-log/export`, {
        method: 'GET',
        headers,
      });

      if (!response.ok) {
        throw new ApiError(
          `Failed to export audit CSV (HTTP ${response.status})`,
          response.status,
          response.status === 403 ? 'FORBIDDEN' : 'HTTP_ERROR'
        );
      }

      csvContent = await response.text();
    } else {
      const events = demoFallbackEvents || this.demoEvents;
      const header = 'ID,Timestamp,Actor,Action,Resource,Result,Source,Details';
      const rows = events.map(e =>
        [
          e.id,
          e.timestamp,
          e.actor.name,
          e.actionTitle,
          e.resource.name,
          e.result,
          e.source,
          e.details,
        ]
          .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`)
          .join(',')
      );
      csvContent = [header, ...rows].join('\n');
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'changeguard-audit-log.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async logEvent(
    action: AuditActionType,
    actionTitle: string,
    resource: AuditEvent['resource'],
    details: string,
    source: AuditEvent['source'] = 'WEB_CONSOLE',
    actorName: string = 'Alex Morgan',
    actorType: AuditEvent['actor']['type'] = 'USER'
  ): Promise<AuditEvent> {
    const now = new Date();
    const newEvent: AuditEvent = {
      id: `aud-${Date.now()}`,
      timestamp: now.toISOString(),
      timeFormatted: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      actor: {
        name: actorName,
        type: actorType,
        email: actorType === 'USER' ? 'alex.morgan@acme.com' : undefined,
      },
      action,
      actionTitle,
      resource,
      result: 'SUCCESS',
      source,
      details,
    };
    this.demoEvents.unshift(newEvent);
    return Promise.resolve(newEvent);
  }
}

export const auditService = new AuditService();
