import { AnalyticsSummary } from '../types/telemetry';
import { apiClient } from './apiClient';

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

class AnalyticsService {
  async getAnalyticsSummary(): Promise<AnalyticsSummary> {
    return apiClient.get<AnalyticsSummary>('/analytics/summary');
  }

  async getDoraMetrics(periodDays = 30): Promise<DoraMetrics> {
    return apiClient.get<DoraMetrics>('/analytics/dora', { params: { periodDays } });
  }

  async getRiskCalibration(): Promise<RiskCalibrationPoint[]> {
    return apiClient.get<RiskCalibrationPoint[]>('/analytics/risk-calibration');
  }
}

export const analyticsService = new AnalyticsService();
