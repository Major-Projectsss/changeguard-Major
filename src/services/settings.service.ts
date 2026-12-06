import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export type SettingsSection = 'general' | 'security' | 'environments' | 'notifications' | 'ai';

export interface OrgSettings {
  general: {
    orgName: string;
    slug: string;
    defaultEnvironment: string;
    riskScoreThreshold: number;
    slackChannel: string;
  };
  security: {
    ssoEnabled: boolean;
    ssoProvider: 'OKTA' | 'AZURE_AD' | 'GOOGLE' | 'GENERIC_SAML';
    ssoEntrypoint: string;
    sessionTimeoutMinutes: number;
    mfaRequired: boolean;
    ipAllowlist: string[];
  };
  environments: Array<{
    name: string;
    type: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';
    clusterUrl: string;
    isProduction: boolean;
  }>;
  notifications: {
    slackWebhookUrl?: string;
    slackAlertChannel: string;
    emailAlertsEnabled: boolean;
    pagerDutyKey?: string;
    notifyOnSev1: boolean;
    notifyOnSev2: boolean;
  };
  ai: {
    provider: 'ANTHROPIC' | 'OPENAI' | 'MOCK';
    model: string;
    apiKeyConfigured: boolean;
    temperature: number;
    maxTokens: number;
    riskCalibrationAutoTune: boolean;
  };
}

const DEMO_SETTINGS: OrgSettings = {
  general: {
    orgName: 'Acme Engineering',
    slug: 'acme-corp',
    defaultEnvironment: 'PRODUCTION',
    riskScoreThreshold: 70,
    slackChannel: '#changeguard-ops',
  },
  security: {
    ssoEnabled: true,
    ssoProvider: 'OKTA',
    ssoEntrypoint: 'https://acme.okta.com/app/changeguard/sso/saml',
    sessionTimeoutMinutes: 480,
    mfaRequired: true,
    ipAllowlist: [],
  },
  environments: [
    {
      name: 'Production',
      type: 'PRODUCTION',
      clusterUrl: 'https://prod-us-east-1-eks.acme.internal',
      isProduction: true,
    },
    {
      name: 'Staging',
      type: 'STAGING',
      clusterUrl: 'https://stg-us-east-1-eks.acme.internal',
      isProduction: false,
    },
    {
      name: 'Development',
      type: 'DEVELOPMENT',
      clusterUrl: 'https://dev-minikube.acme.internal',
      isProduction: false,
    },
  ],
  notifications: {
    slackWebhookUrl: 'https://hooks.slack.com/services/T000/B000/DEMO',
    slackAlertChannel: '#changeguard-war-room',
    emailAlertsEnabled: true,
    pagerDutyKey: '',
    notifyOnSev1: true,
    notifyOnSev2: true,
  },
  ai: {
    provider: 'ANTHROPIC',
    model: 'claude-3-5-sonnet-latest',
    apiKeyConfigured: true,
    temperature: 0.2,
    maxTokens: 2048,
    riskCalibrationAutoTune: true,
  },
};

class SettingsService {
  private demoSettings: OrgSettings = JSON.parse(JSON.stringify(DEMO_SETTINGS));

  async getSettings(): Promise<OrgSettings> {
    if (isLiveMode()) {
      return apiClient.get<OrgSettings>('/settings');
    }
    return Promise.resolve(JSON.parse(JSON.stringify(this.demoSettings)));
  }

  async updateSection<K extends SettingsSection>(
    section: K,
    payload: Partial<OrgSettings[K]> | OrgSettings[K]
  ): Promise<OrgSettings> {
    if (isLiveMode()) {
      return apiClient.patch<OrgSettings>(`/settings/${section}`, payload);
    }

    if (section === 'environments' && Array.isArray(payload)) {
      this.demoSettings.environments = payload as OrgSettings['environments'];
    } else if (section !== 'environments') {
      this.demoSettings = {
        ...this.demoSettings,
        [section]: {
          ...this.demoSettings[section],
          ...(payload as object),
        },
      };
    }

    return Promise.resolve(JSON.parse(JSON.stringify(this.demoSettings)));
  }
}

export const settingsService = new SettingsService();
