import { PolicyDecision } from '../../types/shared.js';

export interface WebhookResponse {
  status: 'processed' | 'ignored' | 'unhandled_event';
  changeId?: string;
  number?: number;
  riskScore?: number;
  riskLevel?: string;
  policyDecision?: PolicyDecision;
  policyReason?: string;
  filesAnalyzed?: number;
  hasDependencyData?: boolean;
  statusCheckUrl?: string;
  message?: string;
  deliveryId?: string;
  action?: string;
  event?: string;
}

export interface RegisterGitHubRepoBody {
  fullName: string;
  installationId?: string;
  defaultBranch?: string;
  environment?: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';
  serviceId?: string;
  serviceName?: string;
  webhookActive?: boolean;
}
