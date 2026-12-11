import { IntegrationRecord } from '../../types/shared.js';

export type IntegrationItem = IntegrationRecord;

export interface TestIntegrationResult {
  connected: boolean;
  status: string;
  latencyMs: number;
  mode?: 'LIVE_VERIFIED' | 'TEST_ONLY' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_SIMULATED' | 'UNAVAILABLE_ERROR';
  message: string;
}
