
import { useState, useEffect, useCallback } from 'react';
import { AuditEvent } from '../types/audit';
import {
  auditService,
  ListAuditParams,
  AuditListMeta,
} from '../services/audit.service';

export function useAudit(params?: ListAuditParams) {
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  const [meta, setMeta] = useState<AuditListMeta>({
    page: params?.page || 1,
    limit: params?.limit || 20,
    total: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchAudit = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const res = await auditService.getAuditLog(params);

      setAuditEvents(res.data || []);

      if (res.meta) {
        setMeta(res.meta);
      }
    } catch (err: unknown) {
      console.error('[useAudit] Failed to fetch audit log:', err);

      setError(
        err instanceof Error ? err : new Error(String(err))
      );

      setAuditEvents([]);
    } finally {
      setLoading(false);
    }
  }, [
    params?.action,
    params?.actor,
    params?.resourceType,
    params?.result,
    params?.page,
    params?.limit,
  ]);

  useEffect(() => {
    void fetchAudit();

    window.addEventListener('cg:data-source-change', fetchAudit);

    return () => {
      window.removeEventListener('cg:data-source-change', fetchAudit);
    };
  }, [fetchAudit]);

  const exportCsv = useCallback(async () => {
    await auditService.exportCsv();
  }, []);

  return {
    auditEvents,
    meta,
    loading,
    error,
    refetch: fetchAudit,
    exportCsv,
  };
}
