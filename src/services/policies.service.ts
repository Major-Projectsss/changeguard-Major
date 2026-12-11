import { Policy, PolicyRule } from '../types/policy';
import { apiClient } from './apiClient';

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

export type UpdatePolicyPayload = Partial<Omit<CreatePolicyPayload, 'rules'>> & { rules?: PolicyRule[] };

class PoliciesService {
  async getPolicies(): Promise<Policy[]> {
    return apiClient.get<Policy[]>('/policies');
  }

  async getPolicyById(id: string): Promise<Policy> {
    return apiClient.get<Policy>(`/policies/${encodeURIComponent(id)}`);
  }

  async createPolicy(policyData: CreatePolicyPayload): Promise<Policy> {
    return apiClient.post<Policy>('/policies', policyData);
  }

  async updatePolicy(id: string, updates: UpdatePolicyPayload): Promise<Policy> {
    return apiClient.put<Policy>(`/policies/${encodeURIComponent(id)}`, updates);
  }

  async updateRules(id: string, rules: PolicyRule[]): Promise<Policy> {
    return apiClient.patch<Policy>(`/policies/${encodeURIComponent(id)}/rules`, { rules });
  }

  async getVersions(id: string): Promise<PolicyVersion[]> {
    return apiClient.get<PolicyVersion[]>(`/policies/${encodeURIComponent(id)}/versions`);
  }
}

export const policiesService = new PoliciesService();
