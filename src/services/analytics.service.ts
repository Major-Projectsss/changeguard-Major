import { AnalyticsSummary } from '../types/telemetry';
import { mockAnalyticsSummary } from '../data/mockMetrics';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

export interface DoraMetrics {
  deploymentFrequencyPerDay: number;
  leadTimeForChangesHours: number;
  changeFailureRatePercentage: number;
  meanTimeToRecoveryMinutes: number;
  rating: 'ELITE' | 'HIGH' | 'MEDIUM' | 'LOW';
  periodDays: number;
}

export interface RiskCalibrationPoint {
  changeId: string;
  changeTitle: string;
  predictedRiskScore: number;
  actualOutcome: 'CLEAN' | 'WARNING' | 'INCIDENT' | 'ROLLBACK';
  serviceName: string;
  calibratedAt: string;
}

const DEMO_CALIBRATION_POINTS: RiskCalibrationPoint[] = [
  {
    changeId: 'pr-1824',
    changeTitle: 'Optimize checkout payment index & add non-null constraint',
    predictedRiskScore: 78,
    actualOutcome: 'ROLLBACK',
    serviceName: 'Checkout API',
    calibratedAt: '10m ago',
  },
  {
    changeId: 'pr-1823',
    changeTitle: 'Update Redis session pool retry backoff',
    predictedRiskScore: 54,
    actualOutcome: 'WARNING',
    serviceName: 'Auth Service',
    calibratedAt: '25m ago',
  },
  {
    changeId: 'pr-1820',
    changeTitle: 'Vector search batch warm-up tuning',
    predictedRiskScore: 32,
    actualOutcome: 'CLEAN',
    serviceName: 'Search API',
    calibratedAt: '1h ago',
  },
];

class AnalyticsService {
  async getAnalyticsSummary(): Promise<AnalyticsSummary> {
    if (isLiveMode()) {
      return apiClient.get<AnalyticsSummary>('/analytics/summary');
    }
    return Promise.resolve({ ...mockAnalyticsSummary });
  }

  async getDoraMetrics(periodDays = 30): Promise<DoraMetrics> {
    if (isLiveMode()) {
      return apiClient.get<DoraMetrics>('/analytics/dora', {
        params: { periodDays },
      });
    }

    return Promise.resolve({
      deploymentFrequencyPerDay: 14.2,
      leadTimeForChangesHours: 2.4,
      changeFailureRatePercentage: mockAnalyticsSummary.changeFailureRate,
      meanTimeToRecoveryMinutes: mockAnalyticsSummary.mttrMinutes,
      rating: 'ELITE',
      periodDays,
    });
  }

  async getRiskCalibration(): Promise<RiskCalibrationPoint[]> {
    if (isLiveMode()) {
      return apiClient.get<RiskCalibrationPoint[]>('/analytics/risk-calibration');
    }
    return Promise.resolve([...DEMO_CALIBRATION_POINTS]);
  }
}

export const analyticsService = new AnalyticsService();
