import { CreateDeploymentBody } from './deployments.types.js';
import { config } from '../../config/env.js';

export class DeploymentsValidator {
  public static validateCreate(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as CreateDeploymentBody;
    const errors: string[] = [];

    if (!body || typeof body !== 'object') {
      return { valid: false, errors: ['Request body must be an object'] };
    }

    if (!body.serviceId) errors.push('serviceId is required');
    if (!body.serviceName) errors.push('serviceName is required');
    if (!body.version) errors.push('version is required');
    if (!body.changeId) errors.push('changeId is required');
    if (!config.isTestRuntime) {
      if (!body.image) errors.push('image is required for a real Kubernetes rollout');
      if (!body.stableServiceName) errors.push('stableServiceName is required for a real Kubernetes rollout');
      if (!Number.isInteger(body.replicas) || (body.replicas || 0) < 1) errors.push('replicas must be a positive integer');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
    };
  }
}
