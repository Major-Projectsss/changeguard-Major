import { apiClient } from './apiClient';

export type SettingsSection = 'general' | 'security' | 'environments' | 'notifications' | 'ai';

export interface OrgSettings {
  general: { orgName: string; slug: string; defaultEnvironment: string; riskScoreThreshold: number; slackChannel: string };
  security: { ssoEnabled: boolean; ssoProvider: 'OKTA' | 'AZURE_AD' | 'GOOGLE' | 'GENERIC_SAML'; ssoEntrypoint: string; sessionTimeoutMinutes: number; mfaRequired: boolean; ipAllowlist: string[] };
  environments: Array<{ name: string; type: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT'; clusterUrl: string; isProduction: boolean }>;
  notifications: { slackWebhookUrl?: string; slackAlertChannel: string; emailAlertsEnabled: boolean; pagerDutyKey?: string; notifyOnSev1: boolean; notifyOnSev2: boolean };
  ai: { provider: 'ANTHROPIC' | 'OPENAI' | 'MOCK'; model: string; apiKeyConfigured: boolean; temperature: number; maxTokens: number; riskCalibrationAutoTune: boolean };
}

class SettingsService {
  async getSettings(): Promise<OrgSettings> {
    return apiClient.get<OrgSettings>('/settings');
  }

  async updateSection<K extends SettingsSection>(section: K, payload: Partial<OrgSettings[K]> | OrgSettings[K]): Promise<OrgSettings> {
    return apiClient.patch<OrgSettings>(`/settings/${section}`, payload);
  }
}

export const settingsService = new SettingsService();
