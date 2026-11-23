import React from 'react';
import {
  Rocket,
  ShieldCheck,
  AlertTriangle,
  RotateCcw,
  Activity,
  GitPullRequest,
  CheckCircle2,
  TrendingDown,
} from 'lucide-react';
import { useSimulation } from '../../context/SimulationContext';
import { useDeployments } from '../../hooks/useDeployments';
import { useChanges } from '../../hooks/useChanges';
import { MetricCard } from '../../components/dashboard/MetricCard';
import { DeploymentSafetyChart } from '../../components/dashboard/DeploymentSafetyChart';
import { HealthOverview } from '../../components/dashboard/HealthOverview';
import { ActiveRolloutsTable } from '../../components/dashboard/ActiveRolloutsTable';
import { RecentChangesList } from '../../components/dashboard/RecentChangesList';

export const DashboardPage: React.FC = () => {
  const { incidents } = useSimulation();
  const { deployments } = useDeployments();
  const { changes } = useChanges();

  const activeRollouts = deployments.filter(
    d => d.status === 'MONITORING' || d.status === 'PROMOTING' || d.status === 'PAUSED'
  );
  const activeIncidents = incidents.filter(
    i => i.status === 'INVESTIGATING' || i.status === 'TRIGGERED'
  );
  const blockedChanges = changes.filter(c => c.status === 'POLICY_BLOCKED');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Overview</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Monitor software changes, deployment risk, and production health.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs font-mono text-emerald-800">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Autonomous Safety Guardrails: <strong>ENFORCING</strong></span>
          </div>
        </div>
      </div>

      {/* DORA & Deployment Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <MetricCard
          label="Active Rollouts"
          value={activeRollouts.length}
          trend={{ value: 12, isGood: true }}
          subtitle={`${deployments.length} total releases`}
          icon={<Rocket size={14} />}
        />

        <MetricCard
          label="High Risk Changes"
          value={changes.filter(c => c.risk.level === 'HIGH' || c.risk.level === 'CRITICAL').length}
          trend={{ value: -18, isGood: true }}
          subtitle="Score > 70/100"
          icon={<ShieldCheck size={14} />}
        />

        <MetricCard
          label="Blocked Changes"
          value={blockedChanges.length}
          subtitle="Policy violations"
          icon={<AlertTriangle size={14} />}
        />

        <MetricCard
          label="Autonomous Rollbacks"
          value={deployments.filter(d => d.status === 'ROLLED_BACK').length}
          trend={{ value: 0, isGood: true }}
          subtitle="Zero downtime prevented"
          icon={<RotateCcw size={14} />}
        />

        <MetricCard
          label="Change Failure Rate"
          value="3.8%"
          trend={{ value: -24, isGood: true }}
          subtitle="Target < 5.0%"
          icon={<Activity size={14} />}
        />
      </div>

      {/* Deployment Safety 30-Day Velocity Chart */}
      <DeploymentSafetyChart />

      {/* Production Telemetry System Health */}
      <HealthOverview />

      {/* Main Grid: Active Rollouts & Recent Ingested Changes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ActiveRolloutsTable deployments={deployments.slice(0, 4)} />
        <RecentChangesList changes={changes} />
      </div>
    </div>
  );
};
