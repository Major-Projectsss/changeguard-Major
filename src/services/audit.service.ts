import { AuditEvent } from '../types/audit';
import { apiClient, ApiError } from './apiClient';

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
  const env = (import.meta as any).env;
  return (env?.VITE_API_BASE_URL || env?.VITE_API_URL || 'http://localhost:3000/api/v1').replace(/\/+$/, '');
};

class AuditService {
  async getAuditLog(params?: ListAuditParams): Promise<AuditListResult> {
    const queryParams: Record<string, string | number> = {};
    if (params?.action && params.action !== 'ALL') queryParams.action = params.action;
    if (params?.actor) queryParams.actor = params.actor;
    if (params?.resourceType && params.resourceType !== 'ALL') queryParams.resourceType = params.resourceType;
    if (params?.result && params.result !== 'ALL') queryParams.result = params.result;
    if (params?.page) queryParams.page = params.page;
    if (params?.limit) queryParams.limit = params.limit;
    return apiClient.get<AuditListResult>('/audit-log', { raw: true, params: queryParams });
  }

  async exportCsv(): Promise<void> {
    const token = apiClient.getToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${getApiBaseUrl()}/audit-log/export`, { method: 'GET', headers });
    if (!response.ok) {
      throw new ApiError(`Failed to export audit CSV (HTTP ${response.status})`, response.status, response.status === 403 ? 'FORBIDDEN' : 'HTTP_ERROR');
    }
    const blob = new Blob([await response.text()], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'changeguard-audit-log.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

export const auditService = new AuditService();
