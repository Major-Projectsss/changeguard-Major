
import { useState, useEffect, useCallback } from 'react';
import { Deployment } from '../types/deployment';
import { VerificationSignal } from '../types/deployment';
import {
  deploymentsService,
  ListDeploymentsParams,
} from '../services/deployments.service';

export function useDeployments(params?: ListDeploymentsParams) {
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchDeployments = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const data = await deploymentsService.getDeployments(params);
      setDeployments(data || []);
    } catch (err: unknown) {
      console.error('[useDeployments] Failed to fetch deployments:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setDeployments([]);
    } finally {
      setLoading(false);
    }
  }, [params?.environment, params?.status, params?.serviceId, params?.changeId]);

  useEffect(() => {
    void fetchDeployments();

    window.addEventListener('cg:data-source-change', fetchDeployments);

    return () => {
      window.removeEventListener('cg:data-source-change', fetchDeployments);
    };
  }, [fetchDeployments]);

  const handlePromote = async (deploymentId: string) => {
    await deploymentsService.promoteDeployment(deploymentId);
    await fetchDeployments();
  };

  const handlePause = async (deploymentId: string, reason?: string) => {
    await deploymentsService.pauseDeployment(deploymentId, reason);
    await fetchDeployments();
  };

  const handleRollback = async (deploymentId: string, reason?: string) => {
    await deploymentsService.rollbackDeployment(deploymentId, reason);
    await fetchDeployments();
  };

  const handleAbort = async (deploymentId: string) => {
    await deploymentsService.abortDeployment(deploymentId);
    await fetchDeployments();
  };

  return {
    deployments,
    loading,
    error,
    refetch: fetchDeployments,
    promoteDeployment: handlePromote,
    pauseDeployment: handlePause,
    rollbackDeployment: handleRollback,
    abortDeployment: handleAbort,
  };
}

export function useDeployment(id: string) {
  const [deployment, setDeployment] = useState<Deployment | undefined>();
  const [loading, setLoading] = useState(Boolean(id));
  const [error, setError] = useState<Error | null>(null);
  const [telemetryStatus, setTelemetryStatus] = useState<string>('UNAVAILABLE_UNCONFIGURED');
  const [telemetryMessage, setTelemetryMessage] = useState<string | undefined>();
  const [liveTelemetry, setLiveTelemetry] = useState<{ errorRate: number; p95Latency: number; requestsPerMinute: number; cpuUtilization?: number; memoryUtilization?: number } | undefined>();
  const [liveSignals, setLiveSignals] = useState<VerificationSignal[]>([]);

  const fetchDeployment = useCallback(async () => {
    if (!id) {
      setDeployment(undefined);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const data = await deploymentsService.getDeploymentById(id);
      setDeployment(data);
      try {
        const verification = await deploymentsService.getVerification(id);
        setTelemetryStatus(verification.telemetryStatus);
        setTelemetryMessage(verification.telemetry?.message || verification.breachReason);
        setLiveTelemetry(verification.telemetryStatus === 'LIVE_VERIFIED' ? verification.telemetry : undefined);
        setLiveSignals(verification.telemetryStatus === 'LIVE_VERIFIED' ? verification.signals : []);
      } catch (verificationError) {
        setTelemetryStatus('UNAVAILABLE_ERROR');
        setTelemetryMessage(verificationError instanceof Error ? verificationError.message : String(verificationError));
        setLiveTelemetry(undefined);
        setLiveSignals([]);
      }
    } catch (err: unknown) {
      console.error(`[useDeployment] Failed to load deployment ${id}:`, err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setDeployment(undefined);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void fetchDeployment();

    window.addEventListener('cg:data-source-change', fetchDeployment);

    return () => {
      window.removeEventListener('cg:data-source-change', fetchDeployment);
    };
  }, [fetchDeployment]);

  const promote = async () => {
    if (!id) return;
    await deploymentsService.promoteDeployment(id);
    await fetchDeployment();
  };

  const pause = async (reason?: string) => {
    if (!id) return;
    await deploymentsService.pauseDeployment(id, reason);
    await fetchDeployment();
  };

  const rollback = async (reason?: string) => {
    if (!id) return;
    await deploymentsService.rollbackDeployment(id, reason);
    await fetchDeployment();
  };

  const abort = async () => {
    if (!id) return;
    await deploymentsService.abortDeployment(id);
    await fetchDeployment();
  };

  return {
    deployment,
    loading,
    error,
    telemetryStatus,
    telemetryMessage,
    liveTelemetry,
    liveSignals,
    refetch: fetchDeployment,
    promote,
    pause,
    rollback,
    abort,
  };
}
