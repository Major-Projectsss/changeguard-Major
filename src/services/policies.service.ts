import { Policy, PolicyRule } from '../types/policy';
import { mockPolicies } from '../data/mockPolicies';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface PolicyVersion {
  id: string;
  policyId: string;
  version: number;
  changedBy: string;
  changedAt: string;
  summary: string;
  snapshot?: Policy;
}

export interface CreatePolicyPayload {
  name: string;
  description?: string;
  environment?: 'PRODUCTION' | 'STAGING' | 'ALL';
  tierScope?: 'ALL' | 'TIER_1_ONLY' | 'CRITICAL_SERVICES';
  status?: 'ACTIVE' | 'DRAFT' | 'PAUSED';
  enforcementMode?: 'ENFORCING' | 'DRY_RUN';
  owner?: string;
  rules: PolicyRule[];
}

export interface UpdatePolicyPayload {
  name?: string;
  description?: string;
  environment?: 'PRODUCTION' | 'STAGING' | 'ALL';
  tierScope?: 'ALL' | 'TIER_1_ONLY' | 'CRITICAL_SERVICES';
  status?: 'ACTIVE' | 'DRAFT' | 'PAUSED';
  enforcementMode?: 'ENFORCING' | 'DRY_RUN';
  owner?: string;
  rules?: PolicyRule[];
}

class PoliciesService {
  private demoPolicies: Policy[] = [...mockPolicies];

  async getPolicies(): Promise<Policy[]> {
    if (isLiveMode()) {
      return apiClient.get<Policy[]>('/policies');
    }
    return Promise.resolve([...this.demoPolicies]);
  }

  async getPolicyById(id: string): Promise<Policy> {
    if (isLiveMode()) {
      return apiClient.get<Policy>(`/policies/${encodeURIComponent(id)}`);
    }
    const found = this.demoPolicies.find(p => p.id === id);
    if (!found) {
      throw new Error(`Policy "${id}" not found in demo data.`);
    }
    return Promise.resolve(found);
  }

  async createPolicy(policyData: CreatePolicyPayload): Promise<Policy> {
    if (isLiveMode()) {
      return apiClient.post<Policy>('/policies', policyData);
    }

    const newPolicy: Policy = {
      id: `pol-${Date.now()}`,
      name: policyData.name || 'Custom Safety Policy',
      description: policyData.description || 'Custom release safety rule definitions.',
      environment: policyData.environment || 'PRODUCTION',
      tierScope: policyData.tierScope || 'ALL',
      status: policyData.status || 'ACTIVE',
      rulesCount: (policyData.rules || []).length,
      rules: policyData.rules || [],
      lastUpdatedAt: 'Just now',
      updatedBy: 'Alex Morgan',
      owner: policyData.owner || 'Platform Engineering Team',
      enforcementMode: policyData.enforcementMode || 'ENFORCING',
    };
    this.demoPolicies.unshift(newPolicy);
    return Promise.resolve(newPolicy);
  }

  async updatePolicy(id: string, updates: UpdatePolicyPayload): Promise<Policy> {
    if (isLiveMode()) {
      return apiClient.put<Policy>(`/policies/${encodeURIComponent(id)}`, updates);
    }

    const index = this.demoPolicies.findIndex(p => p.id === id);
    if (index === -1) {
      throw new Error(`Policy "${id}" not found in demo data.`);
    }

    this.demoPolicies[index] = {
      ...this.demoPolicies[index],
      ...updates,
      rulesCount: updates.rules ? updates.rules.length : this.demoPolicies[index].rulesCount,
      lastUpdatedAt: 'Just now',
      updatedBy: 'Alex Morgan',
    };
    return Promise.resolve(this.demoPolicies[index]);
  }

  async updateRules(id: string, rules: PolicyRule[]): Promise<Policy> {
    if (isLiveMode()) {
      return apiClient.patch<Policy>(`/policies/${encodeURIComponent(id)}/rules`, { rules });
    }

    return this.updatePolicy(id, { rules });
  }

  async getVersions(id: string): Promise<PolicyVersion[]> {
    if (isLiveMode()) {
      return apiClient.get<PolicyVersion[]>(`/policies/${encodeURIComponent(id)}/versions`);
    }

    const policy = this.demoPolicies.find(p => p.id === id);
    return Promise.resolve(
      policy
        ? [
            {
              id: `ver-${id}-1`,
              policyId: id,
              version: 1,
              changedBy: policy.updatedBy,
              changedAt: policy.lastUpdatedAt,
              summary: 'Initial policy revision (demo)',
              snapshot: policy,
            },
          ]
        : []
    );
  }
}

export const policiesService = new PoliciesService();
