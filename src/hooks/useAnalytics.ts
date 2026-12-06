import { useState, useEffect, useCallback } from 'react';
import { AnalyticsSummary } from '../types/telemetry';
import {
  analyticsService,
  DoraMetrics,
  RiskCalibrationPoint,
} from '../services/analytics.service';

export function useAnalytics(periodDays = 30) {
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [dora, setDora] = useState<DoraMetrics | null>(null);
  const [riskCalibration, setRiskCalibration] = useState<RiskCalibrationPoint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchAnalytics = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const [summaryRes, doraRes, calibrationRes] = await Promise.all([
        analyticsService.getAnalyticsSummary(),
        analyticsService.getDoraMetrics(periodDays),
        analyticsService.getRiskCalibration(),
      ]);
      setData(summaryRes);
      setDora(doraRes);
      setRiskCalibration(calibrationRes || []);
    } catch (err: unknown) {
      console.error('[useAnalytics] Failed to fetch analytics:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      setData(null);
      setDora(null);
      setRiskCalibration([]);
    } finally {
      setLoading(false);
    }
  }, [periodDays]);

  useEffect(() => {
    fetchAnalytics();

    const handleModeChange = () => {
      fetchAnalytics();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchAnalytics]);

  return {
    data,
    dora,
    riskCalibration,
    loading,
    error,
    refetch: fetchAnalytics,
  };
}