import { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../services/apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface BackendReadyStatus {
  status: 'ready' | 'not_ready';
  database: 'mongodb_connected' | 'memory_fallback_active';
  timestamp: string;
}

export function useBackendReadiness(pollIntervalMs = 30000) {
  const [live, setLive] = useState<boolean>(isLiveMode());
  const [ready, setReady] = useState<BackendReadyStatus | null>(null);
  const [loading, setLoading] = useState<boolean>(isLiveMode());
  const [error, setError] = useState<Error | null>(null);

  const checkReadiness = useCallback(async () => {
    const currentlyLive = isLiveMode();
    setLive(currentlyLive);

    if (!currentlyLive) {
      setReady(null);
      setError(null);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const result = await apiClient.get<BackendReadyStatus>('/ready');
      setReady(result);
    } catch (err: unknown) {
      setReady(null);
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkReadiness();

    const handleModeChange = () => {
      checkReadiness();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    const interval = setInterval(() => {
      if (isLiveMode()) {
        checkReadiness();
      }
    }, pollIntervalMs);

    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
      clearInterval(interval);
    };
  }, [checkReadiness, pollIntervalMs]);

  return {
    isLive: live,
    ready,
    loading,
    error,
    isMongoConnected: ready?.database === 'mongodb_connected',
    refetch: checkReadiness,
  };
}
