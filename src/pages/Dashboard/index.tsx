import React from 'react';
import {
  Rocket,
  ShieldCheck,
  AlertTriangle,
  RotateCcw,
  Activity,
  AlertCircle,
  RefreshCw,
  GitPullRequest,
} from 'lucide-react';
import { useIncidents } from '../../hooks/useIncidents';
import { useAnalytics } from '../../hooks/useAnalytics';
import { useDeployments } from '../../hooks/useDeployments';
import { useChanges } from '../../hooks/useChanges';
import { useServices } from '../../hooks/useServices';
import { MetricCard } from '../../components/dashboard/MetricCard';
import { AttentionPanel } from '../../components/dashboard/AttentionPanel';
import { DeploymentSafetyChart } from '../../components/dashboard/DeploymentSafetyChart';
import { HealthOverview } from '../../components/dashboard/HealthOverview';
import { ActiveRolloutsTable } from '../../components/dashboard/ActiveRolloutsTable';
import { RecentChangesList } from '../../components/dashboard/RecentChangesList';
import { Skeleton } from '../../components/common/Skeleton';
import { Button } from '../../components/common/Button';
import { isLiveMode } from '../../utils/dataSource';

export const DashboardPage: React.FC = () => {
  const isLive = isLiveMode();
  const {
    incidents,
    loading: incidentsLoading,
    error: incidentsError,
    refetch: refetchIncidents,
  } = useIncidents();
  const {
    data: analytics,
    dora,
    loading: analyticsLoading,
    error: analyticsError,
    refetch: refetchAnalytics,
  } = useAnalytics();
  const {
    deployments,
    loading: deploymentsLoading,
    error: deploymentsError,
    refetch: refetchDeployments,
  } = useDeployments();
  const {
    changes,
    loading: changesLoading,
    error: changesError,
    refetch: refetchChanges,
  } = useChanges({ limit: 1000 });
  const {
    services,
    loading: servicesLoading,
    error: servicesError,
    refetch: refetchServices,
  } = useServices();

  const kpisLoading =
    deploymentsLoading || changesLoading || incidentsLoading || analyticsLoading;

  const combinedErrors = [
    deploymentsError ? `Deployments: ${deploymentsError.message}` : null,
    changesError ? `Changes: ${changesError.message}` : null,
    incidentsError ? `Incidents: ${incidentsError.message}` : null,
    analyticsError ? `Analytics: ${analyticsError.message}` : null,
    servicesError ? `Services: ${servicesError.message}` : null,
  ].filter(Boolean) as string[];

  const refetchAll = () => {
    void Promise.all([
      refetchDeployments(),
      refetchChanges(),
      refetchIncidents(),
      refetchAnalytics(),
      refetchServices(),
    ]);
  };

  const activeRollouts = deployments.filter(
    d => d.status === 'MONITORING' || d.status === 'PROMOTING' || d.status === 'PAUSED'
  );
  const highRiskChanges = changes.filter(
    c => c.risk.level === 'HIGH' || c.risk.level === 'CRITICAL'
  );
  const blockedChangesCount =
    analytics?.blockedChangesCount ?? changes.filter(c => c.status === 'POLICY_BLOCKED').length;
  const activeIncidentsCount = incidents.filter(
    i => i.status === 'INVESTIGATING' || i.status === 'TRIGGERED' || i.status === 'MITIGATING'
  ).length;
  const rollbacksCount =
    analytics?.rollbacksCount ?? deployments.filter(d => d.status === 'ROLLED_BACK').length;
  const changeFailureRate =
    dora?.changeFailureRatePercentage ?? analytics?.changeFailureRate;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Overview</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Monitor software changes, deployment risk, and service health.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-600">
            Policy enforcement state is available on individual change evaluations.
          </div>
          <span className="text-xs font-mono text-slate-500 px-3 py-1.5 bg-white border border-slate-200 rounded-md shadow-2xs">
            Source:{' '}
            <strong className="text-brand-600 font-semibold">
              Authenticated Backend API
            </strong>
          </span>

        </div>
      </div>

      {/* Aggregated Error Banner */}
      {combinedErrors.length > 0 && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Some dashboard data failed to load from backend API</p>
              <ul className="mt-1 list-disc pl-4 space-y-0.5 text-rose-700">
                {combinedErrors.map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={refetchAll}>
            Retry
          </Button>
        </div>
      )}

      {/* High-Risk Attention Banner (renders only when high/critical active changes exist) */}
      {!changesLoading && <AttentionPanel changes={changes} />}

      {/* DORA & Deployment Metric Cards */}
      {kpisLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <Skeleton key={i} className="h-24 rounded-card" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
          <MetricCard
            label="Pull Requests"
            value={analytics?.pullRequestCount ?? changes.filter(c => c.type === 'PULL_REQUEST').length}
            icon={<GitPullRequest size={14} />}
            to="/changes?tab=prs"
          />
          <MetricCard
            label="Active Rollouts"
            value={analytics?.activeRolloutsCount ?? activeRollouts.length}
            subtitle={`${deployments.length} total releases`}
            icon={<Rocket size={14} />}
            to="/deployments"
          />

          <MetricCard
            label="High Risk Changes"
            value={analytics?.highRiskPullRequestCount ?? highRiskChanges.length}
            subtitle={
              analytics
                ? `Avg score: ${analytics.deploymentRiskAverage}/100`
                : 'Score > 70/100'
            }
            icon={<ShieldCheck size={14} />}
            to="/changes"
          />

          <MetricCard
            label="Deployments"
            value={deployments.length}
            icon={<Rocket size={18} />}
            to="/deployments"
          />

          <MetricCard
            label="Blocked Changes"
            value={blockedChangesCount}
            subtitle={`${activeIncidentsCount} active incident${activeIncidentsCount === 1 ? '' : 's'}`}
            icon={<AlertTriangle size={14} />}
            to="/changes"
          />

          <MetricCard
            label="Autonomous Rollbacks"
            value={analytics?.rollbacksCount ?? rollbacksCount}
            subtitle={
              analytics
                ? `${analytics.incidentContainmentRate}% containment rate`
                : 'Containment unavailable'
            }
            icon={<RotateCcw size={14} />}
            to="/deployments"
          />

          <MetricCard
            label="Change Failure Rate"
            value={changeFailureRate !== undefined ? `${changeFailureRate}%` : '--'}
            subtitle={dora ? `DORA rating: ${dora.rating}` : 'Target < 5.0%'}
            icon={<Activity size={14} />}
            to="/analytics"
          />
        </div>
      )}

      {/* Deployment Safety 30-Day Velocity Chart */}
      <DeploymentSafetyChart
        deployments30Days={analytics?.deployments30Days}
        loading={analyticsLoading}
        error={analyticsError}
        onRetry={() => refetchAnalytics()}
      />

      {/* Service Health Telemetry */}
      <HealthOverview
        services={services}
        loading={servicesLoading}
        error={servicesError}
        onRetry={() => refetchServices()}
      />

      {/* Main Grid: Active Rollouts & Recent Ingested Changes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ActiveRolloutsTable
          deployments={deployments.slice(0, 4)}
          loading={deploymentsLoading}
          error={deploymentsError}
          onRetry={() => refetchDeployments()}
        />
        <RecentChangesList
          changes={changes}
          loading={changesLoading}
          error={changesError}
          onRetry={() => refetchChanges()}
        />
      </div>
    </div>
  );
};
