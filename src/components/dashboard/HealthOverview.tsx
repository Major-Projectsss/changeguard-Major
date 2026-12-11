import React from 'react';
import { Activity, Clock, AlertCircle, Cpu, Server, RefreshCw } from 'lucide-react';
import { Service } from '../../types/service';
import { isLiveMode } from '../../utils/dataSource';
import { cn } from '../../utils/cn';
import { Skeleton } from '../common/Skeleton';
import { Button } from '../common/Button';

interface HealthOverviewProps {
  services?: Service[];
  loading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  apiHealth?: number;
  p95Latency?: number;
  errorRate?: number;
  cpu?: number;
  memory?: number;
}

export const HealthOverview: React.FC<HealthOverviewProps> = ({
  services,
  loading = false,
  error = null,
  onRetry,
  apiHealth,
  p95Latency,
  errorRate,
  cpu,
  memory,
}) => {
  const live = isLiveMode();
  const hasServices = Array.isArray(services) && services.length > 0;
  const hasExplicitOverrides =
    apiHealth !== undefined ||
    p95Latency !== undefined ||
    errorRate !== undefined ||
    cpu !== undefined ||
    memory !== undefined;

  if (loading) {
    return (
      <div className="bg-white border border-slate-200/80 rounded-card p-4 shadow-card space-y-3">
        <div className="flex items-center justify-between pb-2.5 border-b border-slate-100">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-4 w-28" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map(i => (
            <Skeleton key={i} className="h-20 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white border border-rose-200 rounded-card p-4 shadow-card flex items-start justify-between gap-3 text-xs text-rose-800">
        <div className="flex items-start gap-2.5">
          <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Failed to load service health telemetry</p>
            <p className="mt-0.5 text-rose-700">{error.message}</p>
          </div>
        </div>
        {onRetry && (
          <Button variant="secondary" size="xs" onClick={onRetry} icon={<RefreshCw size={12} />}>
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (!hasServices && !hasExplicitOverrides) {
    return (
      <div className="bg-white border border-slate-200/80 rounded-card p-6 shadow-card text-center text-xs text-slate-500">
        <Activity size={22} className="text-slate-300 mx-auto mb-2" />
        <p className="font-medium text-slate-700">No service telemetry available</p>
        <p className="mt-0.5 text-slate-400">
          Register services in the catalog to view aggregated latency, error rate, and resource metrics.
        </p>
      </div>
    );
  }

  const avg = (values: number[]): number =>
    values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;


  // Safely extract valid service data
  const validServices = (services ?? []).filter(
    (s) => s && typeof s === 'object'
  );

  const getValidValues = (selector: (s: Service) => number | undefined) =>
    validServices
      .map(selector)
      .filter((value): value is number =>
        typeof value === 'number' && Number.isFinite(value)
      );

  const computedApiHealth =
    apiHealth ?? Number(
      avg(getValidValues(s => s.uptimePercentage)).toFixed(2)
    );

  const computedLatency =
    p95Latency ?? Math.round(
      avg(getValidValues(s => s.telemetry?.p95Latency))
    );

  const computedErrorRate =
    errorRate ?? Number(
      avg(getValidValues(s => s.telemetry?.errorRate)).toFixed(2)
    );

  const computedCpu =
    cpu ?? Math.round(
      avg(getValidValues(s => s.telemetry?.cpuPercentage))
    );

  const computedMemory =
    memory ?? Math.round(
      avg(getValidValues(s => s.telemetry?.memoryPercentage))
    );

  const metrics = [
    {
      label: 'Global API Health',
      value: `${computedApiHealth}%`,
      status: computedApiHealth > 99.9 ? 'healthy' : 'warning',
      icon: Activity,
    },
    {
      label: 'P95 Response Latency',
      value: `${computedLatency}ms`,
      status: computedLatency < 300 ? 'healthy' : 'warning',
      icon: Clock,
    },
    {
      label: 'Aggregated Error Rate',
      value: `${computedErrorRate}%`,
      status: computedErrorRate < 1.0 ? 'healthy' : 'critical',
      icon: AlertCircle,
    },
    {
      label: 'Service CPU Usage',
      value: `${computedCpu}%`,
      status: computedCpu < 70 ? 'healthy' : 'warning',
      icon: Cpu,
    },
    {
      label: 'Service Memory Usage',
      value: `${computedMemory}%`,
      status: computedMemory < 80 ? 'healthy' : 'warning',
      icon: Server,
    },
  ];

  return (
    <div className="bg-white border border-slate-200/80 rounded-card p-4 shadow-card">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 border-b border-slate-100 pb-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 font-mono">
          Service Health Telemetry (Simulated Baseline)
        </h3>
        <span className="inline-flex items-center gap-1.5 text-xs text-amber-700 font-medium">
          <span className="w-2 h-2 rounded-full bg-amber-500" />
          {live
            ? `Simulated Telemetry (${services?.length || 0} registered service${(services?.length || 0) === 1 ? '' : 's'})`
            : 'Demo Simulation Mode'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {metrics.map((m, idx) => {
          const Icon = m.icon;
          return (
            <div
              key={idx}
              className="p-3 bg-slate-50/70 border border-slate-200/60 rounded-lg flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-slate-400 mb-1">
                <span className="text-[11px] font-medium text-slate-600 truncate">{m.label}</span>
                <Icon size={13} />
              </div>
              <div className="flex items-baseline justify-between mt-1">
                <span className="text-lg font-bold text-slate-900 font-mono tracking-tight">
                  {m.value}
                </span>
                <span
                  className={cn(
                    'w-1.5 h-1.5 rounded-full',
                    m.status === 'healthy'
                      ? 'bg-emerald-500'
                      : m.status === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-rose-500 animate-pulse'
                  )}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};