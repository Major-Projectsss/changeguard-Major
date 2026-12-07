import { IntegrationRecord } from '../types/shared.js';

export interface ArgoRolloutState {
  name: string;
  namespace: string;
  strategy: 'CANARY' | 'BLUE_GREEN';
  currentTrafficPct: number;
  stableRevision: string;
  canaryRevision: string;
  phase: 'Healthy' | 'Progressing' | 'Paused' | 'Degraded';
  pauseReason?: string;
  executionMode: 'LIVE_ARGO' | 'DRY_RUN' | 'SIMULATED';
  replicas: {
    total: number;
    canary: number;
    stable: number;
  };
}

export class ArgoRolloutsClient {
  private rollouts: Map<string, ArgoRolloutState> = new Map();

  public isLiveConfigured(integrations: IntegrationRecord[] = []): boolean {
    const envUrl = (process.env.ARGO_ROLLOUTS_URL || process.env.KUBERNETES_API_URL || '').trim();
    if (envUrl && /^https?:\/\//i.test(envUrl)) {
      return true;
    }

    return integrations.some(
      (i) =>
        i.status === 'CONNECTED' &&
        (i.category === 'PROGRESSIVE_DELIVERY' || i.category === 'CONTAINER_ORCHESTRATION') &&
        typeof i.config?.endpoint === 'string' &&
        /^https?:\/\//i.test(i.config.endpoint) &&
        !/\.acme\./i.test(i.config.endpoint)
    );
  }

  public async setTrafficPercentage(
    name: string,
    percentage: number,
    options?: { executionMode?: 'LIVE_ARGO' | 'DRY_RUN' | 'SIMULATED' }
  ): Promise<ArgoRolloutState> {
    const mode = options?.executionMode || 'SIMULATED';
    const existing = this.rollouts.get(name);
    const rollout: ArgoRolloutState = existing || {
      name,
      namespace: 'default',
      strategy: 'CANARY',
      currentTrafficPct: percentage,
      stableRevision: 'baseline',
      canaryRevision: 'candidate',
      phase: percentage === 100 ? 'Healthy' : 'Progressing',
      executionMode: mode,
      replicas: {
        total: 10,
        canary: Math.round((percentage / 100) * 10),
        stable: 10 - Math.round((percentage / 100) * 10),
      },
    };

    rollout.currentTrafficPct = percentage;
    rollout.phase = percentage === 100 ? 'Healthy' : 'Progressing';
    rollout.executionMode = mode;
    rollout.replicas.canary = Math.round((percentage / 100) * 10);
    rollout.replicas.stable = 10 - rollout.replicas.canary;
    this.rollouts.set(name, rollout);
    return rollout;
  }

  public async pauseRollout(
    name: string,
    reason: string,
    options?: { executionMode?: 'LIVE_ARGO' | 'DRY_RUN' | 'SIMULATED' }
  ): Promise<ArgoRolloutState> {
    const rollout = await this.setTrafficPercentage(
      name,
      this.rollouts.get(name)?.currentTrafficPct || 5,
      options
    );
    rollout.phase = 'Paused';
    rollout.pauseReason = reason;
    this.rollouts.set(name, rollout);
    return rollout;
  }

  public async resumeRollout(name: string): Promise<ArgoRolloutState> {
    const rollout = this.rollouts.get(name);
    if (rollout) {
      rollout.phase = 'Progressing';
      rollout.pauseReason = undefined;
    }
    return rollout || this.setTrafficPercentage(name, 5);
  }

  public async rollbackRollout(
    name: string,
    targetRevision?: string,
    options?: { executionMode?: 'LIVE_ARGO' | 'DRY_RUN' | 'SIMULATED' }
  ): Promise<{ state: ArgoRolloutState; succeeded: boolean }> {
    const rollout = this.rollouts.get(name);
    const targetRev = targetRevision || rollout?.stableRevision || 'baseline';
    const mode = options?.executionMode || 'SIMULATED';

    const rolledBack: ArgoRolloutState = {
      name,
      namespace: rollout?.namespace || 'default',
      strategy: 'CANARY',
      currentTrafficPct: 0,
      stableRevision: targetRev,
      canaryRevision: targetRev,
      phase: 'Healthy',
      pauseReason: undefined,
      executionMode: mode,
      replicas: { total: 10, canary: 0, stable: 10 },
    };
    this.rollouts.set(name, rolledBack);
    return { state: rolledBack, succeeded: true };
  }

  public async abortRollout(name: string): Promise<ArgoRolloutState> {
    const rollout = this.rollouts.get(name);
    if (rollout) {
      rollout.phase = 'Degraded';
      rollout.currentTrafficPct = 0;
    }
    return rollout || this.setTrafficPercentage(name, 0);
  }

  public async getRollout(name: string): Promise<ArgoRolloutState | null> {
    return this.rollouts.get(name) || null;
  }
}

export const argoClient = new ArgoRolloutsClient();
