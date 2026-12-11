
import { useState, useEffect, useCallback } from 'react';
import { Change } from '../types/change';
import {
  changesService,
  ListChangesParams,
} from '../services/changes.service';

export function useChanges(params?: ListChangesParams) {
  const [changes, setChanges] = useState<Change[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchChanges = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const data = await changesService.getChanges(params);
      setChanges(data || []);
    } catch (err: unknown) {
      console.error('[useChanges] Failed to fetch changes:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setChanges([]);
    } finally {
      setLoading(false);
    }
  }, [
    params?.status,
    params?.riskLevel,
    params?.repository,
    params?.environment,
    params?.page,
    params?.limit,
    params?.q,
  ]);

  useEffect(() => {
    void fetchChanges();

    window.addEventListener('cg:data-source-change', fetchChanges);

    return () => {
      window.removeEventListener('cg:data-source-change', fetchChanges);
    };
  }, [fetchChanges]);

  return {
    changes,
    loading,
    error,
    refetch: fetchChanges,
  };
}

export function useChange(id: string) {
  const [change, setChange] = useState<Change | undefined>();
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<Error | null>(null);

  const fetchChange = useCallback(async () => {
    if (!id) {
      setChange(undefined);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const data = await changesService.getChangeById(id);
      setChange(data);
    } catch (err: unknown) {
      console.error(`[useChange] Failed to fetch change ${id}:`, err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setChange(undefined);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void fetchChange();

    window.addEventListener('cg:data-source-change', fetchChange);

    return () => {
      window.removeEventListener('cg:data-source-change', fetchChange);
    };
  }, [fetchChange]);

  const approvePolicy = async () => {
    if (!id) return;

    const updated = await changesService.approveChange(id);
    setChange(updated);
    return updated;
  };

  const rejectPolicy = async () => {
    if (!id) return;

    const updated = await changesService.rejectChange(id);
    setChange(updated);
    return updated;
  };

  return {
    change,
    loading,
    error,
    approvePolicy,
    rejectPolicy,
    refetch: fetchChange,
  };
}
