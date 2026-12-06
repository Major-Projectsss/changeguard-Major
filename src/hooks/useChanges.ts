import { useState, useEffect, useCallback } from 'react';
import { useSimulation } from '../context/SimulationContext';
import { Change } from '../types/change';
import { changesService, ListChangesParams } from '../services/changes.service';
import { isLiveMode } from '../utils/dataSource';

export function useChanges(params?: ListChangesParams) {
  const simulation = useSimulation();
  const live = isLiveMode();

  const [liveChanges, setLiveChanges] = useState<Change[]>([]);
  const [loading, setLoading] = useState<boolean>(live);
  const [error, setError] = useState<Error | null>(null);

  const fetchChanges = useCallback(async () => {
    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const data = await changesService.getChanges(params);
      setLiveChanges(data || []);
    } catch (err: any) {
      console.error('[useChanges] Failed to fetch changes from API:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setLiveChanges([]);
    } finally {
      setLoading(false);
    }
  }, [params?.status, params?.riskLevel, params?.repository, params?.environment, params?.page, params?.limit]);

  useEffect(() => {
    fetchChanges();

    const handleModeChange = () => {
      fetchChanges();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchChanges]);

  if (!live) {
    return {
      changes: simulation.changes,
      loading: false,
      error: null,
      refetch: () => Promise.resolve(),
    };
  }

  return {
    changes: liveChanges,
    loading,
    error,
    refetch: fetchChanges,
  };
}

export function useChange(id: string) {
  const simulation = useSimulation();
  const live = isLiveMode();

  const [liveChange, setLiveChange] = useState<Change | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(live);
  const [error, setError] = useState<Error | null>(null);

  const fetchChange = useCallback(async () => {
    if (!id) return;
    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const data = await changesService.getChangeById(id);
      setLiveChange(data);
    } catch (err: any) {
      console.error(`[useChange] Failed to fetch change ${id}:`, err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setLiveChange(undefined);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchChange();

    const handleModeChange = () => {
      fetchChange();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchChange]);

  const approvePolicy = async () => {
    if (isLiveMode()) {
      if (!id) return;
      const updated = await changesService.approveChange(id);
      setLiveChange(updated);
      return updated;
    } else {
      await simulation.approveChangePolicy(id);
    }
  };

  const rejectPolicy = async () => {
    if (isLiveMode()) {
      if (!id) return;
      const updated = await changesService.rejectChange(id);
      setLiveChange(updated);
      return updated;
    } else {
      const updated = await changesService.rejectChange(id);
      return updated;
    }
  };

  if (!live) {
    const demoFound = simulation.changes.find(
      c => c.id === id || c.id === `pr-${id}` || String(c.number) === id
    );
    return {
      change: demoFound,
      loading: false,
      error: null,
      approvePolicy,
      rejectPolicy,
      refetch: () => Promise.resolve(),
    };
  }

  return {
    change: liveChange,
    loading,
    error,
    approvePolicy,
    rejectPolicy,
    refetch: fetchChange,
  };
}
