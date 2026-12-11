import { RiskLevel } from './change';

export type DeploymentStatus =
  | 'QUEUED'
  | 'MONITORING'
  | 'PROMOTING'
  | 'PROMOTED'
  | 'PAUSED'
  | 'ROLLING_BACK'
  | 'ROLLED_BACK'
  | 'FAILED'
  | 'ABORTED'
  | 'ABORTING';

export type RolloutStrategy = 'CANARY' | 'BLUE_GREEN' | 'ROLLING' | 'STAGED';

export interface VerificationSignal {
  id: string;
  name: string;
  description: string;
  metricKey: string;
  operator: '<' | '>' | '<=' | '>=';
  threshold: number;
  currentValue: number | null;
  unit: string;
  status: 'PASSED' | 'WARNING' | 'FAILED';
  evaluatedAt: string;
}

export interface DeploymentTimelineEvent {
  id: string;
  timestamp: string;
  timeFormatted: string;
  title: string;
  description: string;
  type: 'INFO' | 'SUCCESS' | 'WARNING' | 'DANGER' | 'SYSTEM';
  actor?: string;
  metadata?: Record<string, any>;
}

export interface LiveTelemetrySnapshot {
  telemetryStatus?: 'LIVE_VERIFIED' | 'SIMULATED' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_ERROR';
  timestamp: string;
  errorRate: number; // %
  p95Latency: number; // ms
  requestsPerMinute: number; // e.g. 12800
  cpuUtilization?: number; // %
  memoryUtilization?: number; // %
  canaryTrafficPercentage: number | null; // null when no traffic router exposes a real value
}

export interface Deployment {
  id: string;
  serviceId: string;
  serviceName: string;
  serviceTier: 'TIER_1' | 'TIER_2' | 'TIER_3';
  version: string;
  previousVersion: string;
  environment: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';
  status: DeploymentStatus;
  risk: {
    score: number;
    level: RiskLevel;
  };
  strategy: RolloutStrategy;
  currentTrafficPercentage: number | null; // null when real traffic routing is unavailable
  targetTrafficPercentage: number | null;
  stages: number[]; // [5, 25, 50, 100]
  currentStageIndex: number;
  health: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN';
  changeId: string;
  changeTitle: string;
  changeAuthor: string;
  repository: string;
  commitHash: string;
  rolloutName?: string;
  rolloutNamespace?: string;
  containerImage?: string;
  stableServiceName?: string;
  previousImage?: string;
  rolloutPhase?: string;
  stableRevision?: string | null;
  canaryRevision?: string | null;
  progressionMode?: 'REPLICA_BASED' | 'TRAFFIC_ROUTED';
  replicas?: { desired: number | null; current: number | null; updated: number | null; ready: number | null; available: number | null };
  providerStatus?: 'LIVE_VERIFIED' | 'TEST_ONLY' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_ERROR';
  telemetryStatus?: 'LIVE_VERIFIED' | 'SIMULATED' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_ERROR';
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  pausedReason?: string;
  rollbackReason?: string;
  currentTelemetry: {
    errorRate: number | null;
    p95Latency: number | null;
    requestsPerMinute: number | null;
    cpuUtilization?: number | null;
    memoryUtilization?: number | null;
  };
  telemetryHistory: LiveTelemetrySnapshot[];
  signals: VerificationSignal[];
  timeline: DeploymentTimelineEvent[];
}
