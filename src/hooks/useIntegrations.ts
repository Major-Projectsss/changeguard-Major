import { useState, useEffect, useCallback } from 'react';
import { Integration } from '../types/integration';
import { integrationsService, IntegrationTestResult } from '../services/integrations.service';

export function useIntegrations() {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchIntegrations = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const list = await integrationsService.getIntegrations();
      setIntegrations(list || []);
    } catch (err: unknown) {
      console.error('[useIntegrations] Failed to load integrations:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setIntegrations([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchIntegrations();

    const handleModeChange = () => {
      fetchIntegrations();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchIntegrations]);

  const updateIntegration = useCallback(
    async (id: string, updates: Partial<Integration>): Promise<Integration> => {
      const updated = await integrationsService.updateIntegration(id, updates);
      setIntegrations(prev => prev.map(i => (i.id === id ? updated : i)));
      return updated;
    },
    []
  );

  const testIntegration = useCallback(async (id: string): Promise<IntegrationTestResult> => {
    return integrationsService.testIntegration(id);
  }, []);

  return {
    integrations,
    loading,
    error,
    refetch: fetchIntegrations,
    updateIntegration,
    testIntegration,
  };
}