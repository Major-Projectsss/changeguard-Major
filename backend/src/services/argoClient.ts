import {
  CoreV1Api,
  CustomObjectsApi,
  KubeConfig,
} from '@kubernetes/client-node';
import { config } from '../config/env.js';

const GROUP = 'argoproj.io';
const VERSION = 'v1alpha1';
const PLURAL = 'rollouts';

export interface ArgoRolloutState {
  name: string;
  namespace: string;
  strategy: 'CANARY' | 'BLUE_GREEN';
  currentTrafficPct: number | null;
  stableRevision: string | null;
  canaryRevision: string | null;
  phase: string;
  pauseReason?: string;
  executionMode: 'LIVE_ARGO' | 'TEST_ONLY';
  progressionMode: 'REPLICA_BASED' | 'TRAFFIC_ROUTED';
  replicas: { desired: number | null; current: number | null; updated: number | null; ready: number | null; available: number | null };
}

export interface RolloutInput {
  name: string;
  namespace?: string;
  changeId: string;
  organizationId: string;
  serviceId: string;
  repository: string;
  prNumber?: number;
  commitHash: string;
  image: string;
  stableServiceName: string;
  replicas: number;
  stages?: number[];
  containerName?: string;
  port?: number;
}

export interface ProviderStatus {
  connected: boolean;
  mode: 'LIVE_VERIFIED' | 'TEST_ONLY' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_ERROR';
  namespace: string;
  message: string;
}

function responseObject<T>(response: any): T {
  return (response?.body ?? response) as T;
}

function cleanError(error: unknown): string {
  const candidate = error as { response?: { body?: { message?: string } }; message?: string };
  const message = candidate?.response?.body?.message || candidate?.message || 'Kubernetes API request failed.';
  // Kubernetes client errors may contain credential-bearing request URLs/headers. Only expose
  // the API's short status message and never the request/configuration object.
  return String(message).split('\n')[0].slice(0, 240);
}

export class ArgoRolloutsClient {
  private readonly testRollouts = new Map<string, ArgoRolloutState>();

  private kubeConfig(): KubeConfig {
    const kc = new KubeConfig();
    if (config.kubernetesKubeconfig) kc.loadFromFile(config.kubernetesKubeconfig);
    else kc.loadFromDefault();
    if (config.kubernetesContext) kc.setCurrentContext(config.kubernetesContext);
    return kc;
  }

  private apis() {
    const kc = this.kubeConfig();
    return {
      custom: kc.makeApiClient(CustomObjectsApi),
      core: kc.makeApiClient(CoreV1Api),
    };
  }

  public async verifyConnection(namespace = config.argoRolloutsNamespace): Promise<ProviderStatus> {
    if (config.isTestRuntime) return { connected: true, mode: 'TEST_ONLY', namespace, message: 'Isolated test-only rollout simulator.' };
    if (!namespace) {
      return { connected: false, mode: 'UNAVAILABLE_UNCONFIGURED', namespace: '', message: 'Kubernetes namespace is not configured.' };
    }
    try {
      const { custom } = this.apis();
      await custom.listNamespacedCustomObject({ group: GROUP, version: VERSION, namespace, plural: PLURAL, timeoutSeconds: 5 });
      return { connected: true, mode: 'LIVE_VERIFIED', namespace, message: `Kubernetes and Argo Rollouts API are reachable in namespace ${namespace}.` };
    } catch (error) {
      const message = cleanError(error);
      const unconfigured = /kubeconfig|configuration|credentials|current-context/i.test(message);
      return { connected: false, mode: unconfigured ? 'UNAVAILABLE_UNCONFIGURED' : 'UNAVAILABLE_ERROR', namespace, message };
    }
  }

  public async getRollout(name: string, namespace = config.argoRolloutsNamespace): Promise<ArgoRolloutState | null> {
    if (config.isTestRuntime) return this.testRollouts.get(`${namespace}/${name}`) || null;
    const { custom } = this.apis();
    try {
      const obj = responseObject<any>(await custom.getNamespacedCustomObject({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name }));
      return this.toState(obj);
    } catch (error) {
      if ((error as any)?.response?.statusCode === 404 || (error as any)?.statusCode === 404) return null;
      throw new Error(`Unable to read Argo Rollout: ${cleanError(error)}`);
    }
  }

  public async createOrUpdateRollout(input: RolloutInput): Promise<ArgoRolloutState> {
    const namespace = input.namespace || config.argoRolloutsNamespace;
    if (config.isTestRuntime) {
      const state: ArgoRolloutState = { name: input.name, namespace, strategy: 'CANARY', currentTrafficPct: 5, stableRevision: 'test-stable', canaryRevision: 'test-canary', phase: 'Progressing', executionMode: 'TEST_ONLY', progressionMode: 'REPLICA_BASED', replicas: { desired: input.replicas || 2, current: input.replicas || 2, updated: 1, ready: input.replicas || 2, available: input.replicas || 2 } };
      this.testRollouts.set(`${namespace}/${input.name}`, state);
      return state;
    }
    if (!input.image || !input.stableServiceName || !Number.isInteger(input.replicas) || input.replicas < 1) {
      throw new Error('A container image, existing stable Service, and positive replica count are required to create a real rollout.');
    }
    const { custom, core } = this.apis();
    const service = responseObject<any>(await core.readNamespacedService({ name: input.stableServiceName, namespace }));
    const selector = service.spec?.selector as Record<string, string> | undefined;
    if (!selector || !Object.keys(selector).length) throw new Error(`Stable Service ${input.stableServiceName} has no selector; rollout creation was refused.`);
    const existing = await this.getRollout(input.name, namespace);
    const labels = { ...selector, 'app.kubernetes.io/managed-by': 'changeguard' };
    const rollout = {
      apiVersion: `${GROUP}/${VERSION}`,
      kind: 'Rollout',
      metadata: {
        name: input.name,
        namespace,
        labels: { 'app.kubernetes.io/managed-by': 'changeguard' },
        annotations: {
          'changeguard.io/change-id': input.changeId,
          'changeguard.io/organization-id': input.organizationId,
          'changeguard.io/service-id': input.serviceId,
          'changeguard.io/repository': input.repository,
          'changeguard.io/pr-number': input.prNumber == null ? '' : String(input.prNumber),
          'changeguard.io/commit': input.commitHash,
        },
      },
      spec: {
        replicas: input.replicas,
        selector: { matchLabels: selector },
        strategy: { canary: { stableService: input.stableServiceName, steps: [...(input.stages || [5, 25, 50, 100]).filter((stage) => stage < 100).flatMap((setWeight) => [{ setWeight }, { pause: {} }]), { setWeight: 100 }] } },
        template: {
          metadata: { labels },
          spec: { containers: [{ name: input.containerName || 'application', image: input.image, ...(input.port ? { ports: [{ containerPort: input.port }] } : {}) }] },
        },
      },
    };
    const result = existing
      ? await custom.patchNamespacedCustomObject({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name: input.name, body: rollout, fieldManager: 'changeguard' })
      : await custom.createNamespacedCustomObject({ group: GROUP, version: VERSION, namespace, plural: PLURAL, body: rollout, fieldManager: 'changeguard' });
    return this.toState(responseObject<any>(result));
  }

  public async pauseRollout(name: string, reason: string, namespace = config.argoRolloutsNamespace): Promise<ArgoRolloutState> {
    if (config.isTestRuntime) {
      const state = this.testRollouts.get(`${namespace}/${name}`);
      if (!state) throw new Error('Test rollout not found');
      state.phase = 'Paused'; state.pauseReason = reason;
      return state;
    }
    const { custom } = this.apis();
    const result = await custom.patchNamespacedCustomObject({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name, body: { spec: { paused: true }, metadata: { annotations: { 'changeguard.io/pause-reason': reason.slice(0, 500) } } }, fieldManager: 'changeguard' });
    return this.toState(responseObject<any>(result));
  }

  public async resumeRollout(name: string, namespace = config.argoRolloutsNamespace): Promise<ArgoRolloutState> {
    if (config.isTestRuntime) {
      const state = this.testRollouts.get(`${namespace}/${name}`);
      if (!state) throw new Error('Test rollout not found');
      state.currentTrafficPct = state.currentTrafficPct === 5 ? 25 : state.currentTrafficPct === 25 ? 50 : 100;
      state.phase = state.currentTrafficPct === 100 ? 'Healthy' : 'Progressing';
      return state;
    }
    const { custom } = this.apis();
    const result = await custom.patchNamespacedCustomObjectStatus({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name, body: { status: { pauseConditions: [], controllerPause: false } }, fieldManager: 'changeguard' });
    return this.toState(responseObject<any>(result));
  }

  public async promoteRollout(name: string, namespace = config.argoRolloutsNamespace): Promise<ArgoRolloutState> {
    if (config.isTestRuntime) {
      const state = this.testRollouts.get(`${namespace}/${name}`);
      if (!state) throw new Error('Test rollout not found');
      state.phase = 'Healthy'; state.currentTrafficPct = 100; state.stableRevision = state.canaryRevision;
      return state;
    }
    const { custom } = this.apis();
    const result = await custom.patchNamespacedCustomObjectStatus({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name, body: { status: { pauseConditions: [], controllerPause: false, promoteFull: true } }, fieldManager: 'changeguard' });
    return this.toState(responseObject<any>(result));
  }

  public async abortRollout(name: string, namespace = config.argoRolloutsNamespace): Promise<ArgoRolloutState> {
    if (config.isTestRuntime) {
      const state = this.testRollouts.get(`${namespace}/${name}`);
      if (!state) throw new Error('Test rollout not found');
      state.phase = 'Degraded'; state.currentTrafficPct = 0;
      return state;
    }
    const { custom } = this.apis();
    const result = await custom.patchNamespacedCustomObjectStatus({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name, body: { status: { abort: true } }, fieldManager: 'changeguard' });
    return this.toState(responseObject<any>(result));
  }

  public async rollbackRollout(name: string, previousImage: string, namespace = config.argoRolloutsNamespace): Promise<ArgoRolloutState> {
    if (config.isTestRuntime) {
      const state = this.testRollouts.get(`${namespace}/${name}`);
      if (!state) throw new Error('Test rollout not found');
      state.phase = 'Healthy'; state.currentTrafficPct = 0;
      return state;
    }
    if (!previousImage) throw new Error('Previous stable image is not available; rollback was not attempted.');
    const { custom } = this.apis();
    const current = responseObject<any>(await custom.getNamespacedCustomObject({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name }));
    const containers = current.spec?.template?.spec?.containers;
    if (!Array.isArray(containers) || !containers.length) throw new Error('Rollout has no container template to roll back.');
    const targetContainer = containers[0];
    const updatedContainers = containers.map((container: any) => container.name === targetContainer.name ? { ...container, image: previousImage } : container);
    const result = await custom.patchNamespacedCustomObject({ group: GROUP, version: VERSION, namespace, plural: PLURAL, name, body: { spec: { template: { spec: { containers: updatedContainers } } } }, fieldManager: 'changeguard' });
    return this.toState(responseObject<any>(result));
  }

  private toState(obj: any): ArgoRolloutState {
    const spec = obj?.spec || {};
    const status = obj?.status || {};
    const conditions = Array.isArray(status.conditions) ? status.conditions : [];
    const paused = Boolean(spec.paused) || (status.pauseConditions || []).length > 0;
    const failed = conditions.some((condition: any) => condition.type === 'Progressing' && condition.status === 'False');
    const healthy = status.phase === 'Healthy' || conditions.some((condition: any) => condition.type === 'Healthy' && condition.status === 'True');
    const trafficRouter = Boolean(spec.strategy?.canary?.trafficRouting || spec.strategy?.blueGreen?.activeService);
    const phase = status.abort === true && failed ? 'Aborted' : paused ? 'Paused' : failed ? 'Degraded' : healthy ? 'Healthy' : status.phase || (conditions.length ? 'Progressing' : 'Unknown');
    const count = (value: unknown): number | null => Number.isFinite(value) ? Number(value) : null;
    return {
      name: obj?.metadata?.name || '',
      namespace: obj?.metadata?.namespace || config.argoRolloutsNamespace,
      strategy: spec.strategy?.blueGreen ? 'BLUE_GREEN' : 'CANARY',
      currentTrafficPct: trafficRouter && Number.isFinite(status.currentStepIndex) ? null : null,
      stableRevision: status.stableRS || null,
      canaryRevision: status.currentPodHash || null,
      phase,
      pauseReason: obj?.metadata?.annotations?.['changeguard.io/pause-reason'],
      executionMode: 'LIVE_ARGO',
      progressionMode: trafficRouter ? 'TRAFFIC_ROUTED' : 'REPLICA_BASED',
      replicas: {
        desired: Number.isFinite(spec.replicas) ? spec.replicas : null,
        current: count(status.replicas),
        updated: count(status.updatedReplicas),
        ready: count(status.readyReplicas),
        available: count(status.availableReplicas),
      },
    };
  }
}

export const argoClient = new ArgoRolloutsClient();
// ChangeGuard E2E PR integration test