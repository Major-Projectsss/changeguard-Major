import { useState, useEffect, useCallback } from 'react';
import { Deployment } from '../types/deployment';
import { deploymentsService, ListDeploymentsParams } from '../services/deployments.service';
import { useSimulation } from '../context/SimulationContext';
import { isLiveMode } from '../utils/dataSource';

export function useDeployments(params?: ListDeploymentsParams) {
  const live = isLiveMode();
  const simulation = useSimulation();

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
      const list = await deploymentsService.getDeployments(params);
      setLiveDeployments(list || []);
    } catch (err: unknown) {
      console.error('[useDeployments] Failed to fetch deployments:', err);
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

  const handlePromote = async (deploymentId: string) => {
    if (isLiveMode()) {
      await deploymentsService.promoteDeployment(deploymentId);
      await fetchDeployments();
    } else {
      simulation.promoteDeployment(deploymentId);
    }
  };

  const handlePause = async (deploymentId: string, reason?: string) => {
    if (isLiveMode()) {
      await deploymentsService.pauseDeployment(deploymentId, reason);
      await fetchDeployments();
    } else {
      simulation.pauseDeployment(deploymentId, reason);
    }
  };

  const handleRollback = async (deploymentId: string, reason?: string) => {
    if (isLiveMode()) {
      await deploymentsService.rollbackDeployment(deploymentId, reason);
      await fetchDeployments();
    } else {
      simulation.rollbackDeployment(deploymentId, reason);
    }
  };

  const handleSimulateFailure = async (deploymentId?: string) => {
    const id = deploymentId || liveDeployments[0]?.id;
    if (!id) return;
    if (isLiveMode()) {
      await deploymentsService.simulateFailure(id);
      await fetchDeployments();
    } else {
      simulation.simulateFailure(id);
    }
  };

  return {
    deployments: live ? liveDeployments : simulation.deployments,
    loading: live ? loading : false,
    error: live ? error : null,
    refetch: fetchDeployments,
    promoteDeployment: handlePromote,
    pauseDeployment: handlePause,
    rollbackDeployment: handleRollback,
    simulateFailure: handleSimulateFailure,
    isSimulatingFailure: live
      ? liveDeployments.some(d => d.status === 'PAUSED' && d.health === 'CRITICAL')
      : simulation.isSimulatingFailure,
  };
}

export function useDeployment(id: string) {
  const live = isLiveMode();
  const simulation = useSimulation();

  const [liveDeployment, setLiveDeployment] = useState<Deployment | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(live && Boolean(id));
  const [error, setError] = useState<Error | null>(null);

  const fetchDeployment = useCallback(async () => {
    if (!id) {
      setLiveDeployment(undefined);
      setLoading(false);
      return;
    }

    if (!isLiveMode()) {
      setLoading(false);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const item = await deploymentsService.getDeploymentById(id);
      setLiveDeployment(item);
    } catch (err: unknown) {
      console.error(`[useDeployment] Failed to load deployment ${id}:`, err);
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
    if (!id) return;
    if (isLiveMode()) {
      await deploymentsService.promoteDeployment(id);
      await fetchDeployment();
    } else {
      simulation.promoteDeployment(id);
    }
  };

  const pause = async (reason?: string) => {
    if (!id) return;
    if (isLiveMode()) {
      await deploymentsService.pauseDeployment(id, reason);
      await fetchDeployment();
    } else {
      simulation.pauseDeployment(id, reason);
    }
  };

  const rollback = async (reason?: string) => {
    if (!id) return;
    if (isLiveMode()) {
      await deploymentsService.rollbackDeployment(id, reason);
      await fetchDeployment();
    } else {
      simulation.rollbackDeployment(id, reason);
    }
  };

  const simulateFailure = async () => {
    if (!id) return;
    if (isLiveMode()) {
      await deploymentsService.simulateFailure(id);
      await fetchDeployment();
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