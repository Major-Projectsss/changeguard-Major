import React, { useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useAnalytics } from '../../hooks/useAnalytics';
import { DoraMetricsRow } from '../../components/analytics/DoraMetricsRow';
import { AnalyticsCharts } from '../../components/analytics/AnalyticsCharts';
import { DeploymentSafetyChart } from '../../components/dashboard/DeploymentSafetyChart';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { isLiveMode } from '../../utils/dataSource';
import { cn } from '../../utils/cn';

export const AnalyticsPage: React.FC = () => {
  const [periodDays, setPeriodDays] = useState<number>(30);
  const { data, dora, riskCalibration, loading, error, refetch } = useAnalytics(periodDays);
  const isLive = isLiveMode();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">DORA &amp; Reliability Analytics</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Measure deployment safety calibration, progressive rollout performance, and containment velocity.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono text-slate-500 px-3 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
            Source:{' '}
            <strong className="text-brand-600 font-semibold">
              {isLive ? 'Live API (Fastify + MongoDB)' : 'Simulation Demo Mode'}
            </strong>
          </span>

          <select
            value={periodDays}
            onChange={e => setPeriodDays(Number(e.target.value))}
            aria-label="Analytics period"
            className="text-xs font-mono text-slate-700 px-2.5 py-1.5 bg-white border border-slate-200 rounded-md shadow-2xs focus:outline-none"
          >
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
            <option value={90}>Last 90 Days</option>
          </select>

          {isLive && (
            <Button
              variant="outline"
              size="xs"
              onClick={() => refetch()}
              icon={<RefreshCw size={12} className={loading ? 'animate-spin' : ''} />}
            >
              Refresh
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load analytics from backend API</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {loading || !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[1, 2, 3, 4, 5, 6].map(i => (
              <Skeleton key={i} className="h-24 rounded-card" />
            ))}
          </div>
          <Skeleton className="h-72 w-full rounded-card" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Skeleton className="h-64 rounded-card" />
            <Skeleton className="h-64 rounded-card" />
          </div>
        </div>
      ) : (
        <>
          {/* DORA & Safety KPIs Row */}
          <DoraMetricsRow data={data} dora={dora} />

          {/* 30 Day Deployment Safety Velocity Chart */}
          <DeploymentSafetyChart deployments30Days={data.deployments30Days} />

          {/* Granular Charts */}
          <AnalyticsCharts data={data} />

          {/* Risk Calibration History */}
          <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Risk Score Calibration Log</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Predicted pre-release risk scores compared against actual rollout outcomes
                </p>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                {riskCalibration.length} calibrated release{riskCalibration.length === 1 ? '' : 's'}
              </span>
            </div>

            {riskCalibration.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-400">
                No completed releases calibrated yet. Calibration points appear after deployments complete or roll back.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/80 text-slate-500 font-mono text-[11px] uppercase border-b border-slate-200/80">
                    <tr>
                      <th className="py-2.5 px-3">Change</th>
                      <th className="py-2.5 px-3">Service</th>
                      <th className="py-2.5 px-3">Predicted Risk</th>
                      <th className="py-2.5 px-3">Actual Outcome</th>
                      <th className="py-2.5 px-3">Calibrated</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {riskCalibration.map(pt => (
                      <tr key={pt.changeId} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-medium text-slate-900">{pt.changeTitle}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{pt.serviceName}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-800">{pt.predictedRiskScore}/100</td>
                        <td className="py-2.5 px-3 font-mono">
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[10px] font-bold border',
                              pt.actualOutcome === 'CLEAN'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : pt.actualOutcome === 'WARNING'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            )}
                          >
                            {pt.actualOutcome}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-400">{pt.calibratedAt}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};