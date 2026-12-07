import { IntegrationRecord } from '../../types/shared.js';

export type IntegrationItem = IntegrationRecord;

export interface TestIntegrationResult {
  connected: boolean;
  status: string;
  latencyMs: number;
  mode?: 'LIVE_VERIFIED' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_SIMULATED';
  message: string;
}
