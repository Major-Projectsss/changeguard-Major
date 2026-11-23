import { useState, useEffect, useCallback } from 'react';
import { useSimulation } from '../context/SimulationContext';
import { Deployment } from '../types/deployment';
import { deploymentsService, ListDeploymentsParams } from '../services/deployments.service';
import { isLiveMode } from '../utils/dataSource';

export function useDeployments(params?: ListDeploymentsParams) {
  const simulation = useSimulation();
  const live = isLiveMode();

  const [liveDeployments, setLiveDeployments] = useState<Deployment[]>([]);
  const [loading, setLoading] = useState<boolean>(live);
  const [error, setError] = useState<Error | null>(null);

  const fetchDeployments = useCallback(async () => {
    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const data = await deploymentsService.getDeployments(params);
      setLiveDeployments(data || []);
    } catch (err: any) {
      console.error('[useDeployments] Failed to fetch deployments from API:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setLiveDeployments([]);
    } finally {
      setLoading(false);
    }
  }, [params?.environment, params?.status, params?.serviceId]);

  useEffect(() => {
    fetchDeployments();

    const handleModeChange = () => {
      fetchDeployments();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchDeployments]);

  const handleSimulateFailure = async (deploymentId?: string) => {
    const id = deploymentId || (liveDeployments[0]?.id ?? 'dep-checkout-284');
    if (isLiveMode()) {
      await deploymentsService.simulateFailure(id);
      await fetchDeployments();
    } else {
      simulation.simulateFailure(id);
    }
  };

  if (!live) {
    return {
      deployments: simulation.deployments,
      loading: false,
      error: null,
      refetch: () => Promise.resolve(),
      simulateFailure: simulation.simulateFailure,
      promoteDeployment: simulation.promoteDeployment,
      pauseDeployment: simulation.pauseDeployment,
      rollbackDeployment: simulation.rollbackDeployment,
      isSimulatingFailure: simulation.isSimulatingFailure,
      resetSimulationDemo: simulation.resetSimulationDemo,
    };
  }

  const isSimulatingFailure = liveDeployments.some(
    d => d.status === 'PAUSED' && d.health === 'CRITICAL'
  );

  return {
    deployments: liveDeployments,
    loading,
    error,
    refetch: fetchDeployments,
    simulateFailure: handleSimulateFailure,
    promoteDeployment: (id: string) => deploymentsService.promoteDeployment(id).then(() => fetchDeployments()),
    pauseDeployment: (id: string, reason?: string) => deploymentsService.pauseDeployment(id, reason).then(() => fetchDeployments()),
    rollbackDeployment: (id: string, reason?: string) => deploymentsService.rollbackDeployment(id, reason).then(() => fetchDeployments()),
    isSimulatingFailure,
    resetSimulationDemo: async () => {
      const id = liveDeployments[0]?.id;
      if (id) await deploymentsService.simulateRecovery(id);
      await fetchDeployments();
    },
  };
}

export function useDeployment(id: string) {
  const simulation = useSimulation();
  const live = isLiveMode();

  const [liveDeployment, setLiveDeployment] = useState<Deployment | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(live);
  const [error, setError] = useState<Error | null>(null);

  const fetchDeployment = useCallback(async () => {
    if (!id) return;
    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const data = await deploymentsService.getDeploymentById(id);
      setLiveDeployment(data);
    } catch (err: any) {
      console.error(`[useDeployment] Failed to fetch deployment ${id}:`, err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setLiveDeployment(undefined);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    fetchDeployment();

    const handleModeChange = () => {
      fetchDeployment();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchDeployment]);

  const promote = async () => {
    if (isLiveMode()) {
      if (!id) return;
      const updated = await deploymentsService.promoteDeployment(id);
      setLiveDeployment(updated);
      return updated;
    } else {
      await simulation.promoteDeployment(id);
    }
  };

  const pause = async (reason?: string) => {
    if (isLiveMode()) {
      if (!id) return;
      const updated = await deploymentsService.pauseDeployment(id, reason);
      setLiveDeployment(updated);
      return updated;
    } else {
      await simulation.pauseDeployment(id, reason);
    }
  };

  const rollback = async (reason?: string) => {
    if (isLiveMode()) {
      if (!id) return;
      const updated = await deploymentsService.rollbackDeployment(id, reason);
      setLiveDeployment(updated);
      return updated;
    } else {
      await simulation.rollbackDeployment(id, reason);
    }
  };

  const simulateFailure = async () => {
    if (isLiveMode()) {
      if (!id) return;
      const updated = await deploymentsService.simulateFailure(id);
      setLiveDeployment(updated);
      return updated;
    } else {
      simulation.simulateFailure(id);
    }
  };

  if (!live) {
    const demoFound = simulation.deployments.find(
      d => d.id === id || d.serviceId === id || d.serviceName.toLowerCase().includes(id.toLowerCase())
    );
    return {
      deployment: demoFound,
      loading: false,
      error: null,
      refetch: () => Promise.resolve(),
      promote: () => demoFound && simulation.promoteDeployment(demoFound.id),
      pause: (reason?: string) => demoFound && simulation.pauseDeployment(demoFound.id, reason),
      rollback: (reason?: string) => demoFound && simulation.rollbackDeployment(demoFound.id, reason),
      simulateFailure: () => demoFound && simulation.simulateFailure(demoFound.id),
      isSimulatingFailure: simulation.isSimulatingFailure,
    };
  }

  const isSimulating = liveDeployment?.status === 'PAUSED' && liveDeployment?.health === 'CRITICAL';

  return {
    deployment: liveDeployment,
    loading,
    error,
    refetch: fetchDeployment,
    promote,
    pause,
    rollback,
    simulateFailure,
    isSimulatingFailure: isSimulating,
  };
}
