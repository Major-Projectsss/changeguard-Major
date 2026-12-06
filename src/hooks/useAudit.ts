import { useState, useEffect, useCallback } from 'react';
import { useSimulation } from '../context/SimulationContext';
import { AuditEvent } from '../types/audit';
import { auditService, ListAuditParams, AuditListMeta } from '../services/audit.service';
import { isLiveMode } from '../utils/dataSource';

export function useAudit(params?: ListAuditParams) {
  const simulation = useSimulation();
  const live = isLiveMode();

  const [liveEvents, setLiveEvents] = useState<AuditEvent[]>([]);
  const [meta, setMeta] = useState<AuditListMeta>({
    page: params?.page || 1,
    limit: params?.limit || 20,
    total: 0,
    totalPages: 1,
  });
  const [loading, setLoading] = useState<boolean>(live);
  const [error, setError] = useState<Error | null>(null);

  const fetchAudit = useCallback(async () => {
    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const res = await auditService.getAuditLog(params);
      setLiveEvents(res.data || []);
      if (res.meta) {
        setMeta(res.meta);
      }
    } catch (err: unknown) {
      console.error('[useAudit] Failed to fetch audit log from API:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setLiveEvents([]);
    } finally {
      setLoading(false);
    }
  }, [params?.action, params?.actor, params?.resourceType, params?.result, params?.page, params?.limit]);

  useEffect(() => {
    fetchAudit();

    const handleModeChange = () => {
      fetchAudit();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchAudit]);

  const exportCsv = useCallback(async () => {
    await auditService.exportCsv(isLiveMode() ? undefined : simulation.auditEvents);
  }, [simulation.auditEvents]);

  if (!live) {
    return {
      auditEvents: simulation.auditEvents,
      meta: {
        page: 1,
        limit: simulation.auditEvents.length || 20,
        total: simulation.auditEvents.length,
        totalPages: 1,
      },
      loading: false,
      error: null,
      refetch: () => Promise.resolve(),
      exportCsv,
    };
  }

  return {
    auditEvents: liveEvents,
    meta,
    loading,
    error,
    refetch: fetchAudit,
    exportCsv,
  };
}
