import { useState, useEffect, useCallback } from 'react';
import { Policy, PolicyRule } from '../types/policy';
import {
  policiesService,
  CreatePolicyPayload,
  UpdatePolicyPayload,
  PolicyVersion,
} from '../services/policies.service';

export function usePolicies() {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchPolicies = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const list = await policiesService.getPolicies();
      setPolicies(list || []);
    } catch (err: unknown) {
      console.error('[usePolicies] Failed to fetch policies from API:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setPolicies([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPolicies();

    const handleModeChange = () => {
      fetchPolicies();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchPolicies]);

  const createPolicy = useCallback(async (payload: CreatePolicyPayload): Promise<Policy> => {
    const created = await policiesService.createPolicy(payload);
    setPolicies(prev => [created, ...prev]);
    return created;
  }, []);

  const updatePolicy = useCallback(
    async (id: string, updates: UpdatePolicyPayload): Promise<Policy> => {
      const updated = await policiesService.updatePolicy(id, updates);
      setPolicies(prev => prev.map(p => (p.id === id ? updated : p)));
      return updated;
    },
    []
  );

  const updateRules = useCallback(
    async (id: string, rules: PolicyRule[]): Promise<Policy> => {
      const updated = await policiesService.updateRules(id, rules);
      setPolicies(prev => prev.map(p => (p.id === id ? updated : p)));
      return updated;
    },
    []
  );

  const getVersions = useCallback(async (id: string): Promise<PolicyVersion[]> => {
    return policiesService.getVersions(id);
  }, []);

  return {
    policies,
    loading,
    error,
    refetch: fetchPolicies,
    createPolicy,
    updatePolicy,
    updateRules,
    getVersions,
  };
}