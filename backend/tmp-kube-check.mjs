import { KubeConfig, CustomObjectsApi, AppsV1Api, CoreV1Api } from '@kubernetes/client-node';
const kc = new KubeConfig();
kc.loadFromDefault();
const api = kc.makeApiClient(CustomObjectsApi);
const result = await api.listNamespacedCustomObject({
  group: 'argoproj.io', version: 'v1alpha1', namespace: 'changeguard', plural: 'rollouts', timeoutSeconds: 5,
});
const apps = kc.makeApiClient(AppsV1Api);
const core = kc.makeApiClient(CoreV1Api);
const [deployments, services] = await Promise.all([
  apps.listNamespacedDeployment({ namespace: 'changeguard' }),
  core.listNamespacedService({ namespace: 'changeguard' }),
]);
console.log(JSON.stringify({
  apiAccessible: true,
  rollouts: (result.items || []).map(item => ({
    name: item.metadata?.name,
    labels: item.metadata?.labels,
    images: item.spec?.template?.spec?.containers?.map(container => container.image),
    phase: item.status?.phase,
    replicas: { desired: item.spec?.replicas, ready: item.status?.readyReplicas, updated: item.status?.updatedReplicas },
  })),
  deployments: (deployments.items || []).map(item => ({ name: item.metadata?.name, images: item.spec?.template.spec.containers.map(container => container.image) })),
  services: (services.items || []).map(item => ({ name: item.metadata?.name, selector: item.spec?.selector })),
}));
