
import React from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ArrowLeft,
  Network,
  Users,
  GitBranch,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';

import { useService } from '../../hooks/useServices';
import { useDeployments } from '../../hooks/useDeployments';
import { useIncidents } from '../../hooks/useIncidents';
import { useChanges } from '../../hooks/useChanges';

import { RiskBadge } from '../../components/common/RiskBadge';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { ServiceDependencies } from '../../components/services/ServiceDependencies';
import { DeploymentTable } from '../../components/deployments/DeploymentTable';
import { IncidentTable } from '../../components/incidents/IncidentTable';

export const ServiceDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();

  const { service, loading, error, refetch } = useService(id || '');
  const { deployments } = useDeployments();
  const { incidents } = useIncidents();
  const { changes } = useChanges({ limit: 1000 });

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-7 w-36 rounded" />
        </div>

        <div className="bg-white border border-slate-200/80 rounded-card p-6 shadow-card space-y-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-5 w-16 rounded" />
            <Skeleton className="h-5 w-24 rounded" />
          </div>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map(i => (
            <Skeleton key={i} className="h-24 rounded-card" />
          ))}
        </div>

        <Skeleton className="h-48 rounded-card" />
      </div>
    );
  }

  if (error || !service) {
    return (
      <div className="bg-white border border-slate-200 rounded-card p-12 text-center shadow-card space-y-4 max-w-lg mx-auto mt-8">
        <AlertCircle size={36} className="text-rose-500 mx-auto" />

        <div>
          <h3 className="text-base font-semibold text-slate-900">
            {error ? 'Failed to Load Service' : 'Service Not Found'}
          </h3>

          <p className="text-xs text-slate-500 mt-1">
            {error
              ? error.message
              : `No service matching ID "${id}" could be located.`}
          </p>
        </div>

        <div className="flex items-center justify-center gap-3 pt-2">
          {error && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              icon={<RefreshCw size={13} />}
            >
              Retry
            </Button>
          )}

          <Link to="/services">
            <Button variant="secondary" size="sm">
              Back to Services
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const serviceDeployments = deployments.filter(
    d =>
      d.serviceId === service.id ||
      d.serviceName?.toLowerCase() === service.name?.toLowerCase()
  );

  const serviceIncidents = incidents.filter(
    i =>
      (i.affectedServices ?? []).includes(service.name) ||
      (i.affectedServices ?? []).includes(service.id)
  );

  const serviceChanges = changes.filter(change =>
    (change.impact?.affectedServices ?? []).some(
      affected =>
        affected.id === service.id ||
        affected.name?.toLowerCase() === service.name?.toLowerCase()
    )
  );

  const owner = service.owner;

  return (
    <div className="space-y-6">

      {/* Back button */}
      <div className="flex items-center justify-between">
        <Link
          to="/services"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to Services</span>
        </Link>

        <Link to="/impact-graph">
          <Button
            variant="secondary"
            size="xs"
            icon={<Network size={13} />}
          >
            View in Impact Graph
          </Button>
        </Link>
      </div>

      {/* Service Header Bar */}
      <div className="bg-white border border-slate-200/80 rounded-card p-6 shadow-card space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                {service.name}
              </h1>

              <span className="font-mono text-xs font-semibold px-2 py-0.5 bg-slate-100 rounded border border-slate-200 text-slate-700">
                {service.tier}
              </span>

              <RiskBadge
                level={service.currentRisk}
                score={service.riskScore}
                showScore
                size="sm"
              />
            </div>

            <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
              {service.description}
            </p>

            {/* Owner and Repository Information */}
            <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs font-mono text-slate-500 pt-1">
              <span className="flex items-center gap-1.5">
                <Users size={13} className="text-slate-400" />

                <span>
                  Owner:{' '}
                  <strong className="text-slate-800">
                    {owner?.team ?? 'Unassigned'}
                  </strong>{' '}
                  ({owner?.lead ?? 'No lead assigned'})
                </span>
              </span>

              <span>•</span>

              <span className="flex items-center gap-1.5">
                <GitBranch size={13} className="text-slate-400" />
                <span>{service.repository ?? 'Not configured'}</span>
              </span>

              <span>•</span>

              <span>
                Slack:{' '}
                <strong className="text-brand-600">
                  {owner?.slackChannel ?? 'Not configured'}
                </strong>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Telemetry Snapshot Row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">
            Telemetry Source
          </span>

          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">
            {service.telemetrySource === 'LIVE_VERIFIED'
              ? 'Live'
              : 'Unavailable'}
          </span>

          <span className="text-[10px] text-slate-500 font-mono">
            {service.telemetryMessage ||
              service.telemetrySource ||
              'No provider data'}
          </span>
        </div>

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">
            P95 Latency
          </span>

          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">
            {service.telemetrySource === 'LIVE_VERIFIED' &&
            service.telemetry?.p95Latency != null
              ? `${service.telemetry.p95Latency}ms`
              : '—'}
          </span>

          <span className="text-[10px] text-slate-400 font-mono">
            Prometheus p95
          </span>
        </div>

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">
            Error Rate
          </span>

          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">
            {service.telemetrySource === 'LIVE_VERIFIED' &&
            service.telemetry?.errorRate != null
              ? `${service.telemetry.errorRate}%`
              : '—'}
          </span>

          <span className="text-[10px] text-slate-400 font-mono">
            Prometheus error rate
          </span>
        </div>

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">
            Throughput
          </span>

          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">
            {service.telemetrySource === 'LIVE_VERIFIED' &&
            service.telemetry?.requestsPerSecond != null
              ? `${service.telemetry.requestsPerSecond.toFixed(1)} rps`
              : '—'}
          </span>

          <span className="text-[10px] text-slate-400 font-mono">
            Prometheus throughput
          </span>
        </div>

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">
            Total Releases
          </span>

          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">
            {service.deploymentsCount ?? 0}
          </span>

          <span className="text-[10px] text-slate-400 font-mono">
            Latest: {service.lastDeploymentVersion ?? 'N/A'}
          </span>
        </div>
      </div>

      {/* Dependency Mapping */}
      <ServiceDependencies
        dependencies={service.dependencies ?? []}
        dependents={service.dependents ?? []}
      />

      {/* Related Pull Requests */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-slate-900">
          Related Pull Requests ({serviceChanges.length})
        </h3>

        {serviceChanges.length ? (
          <div className="bg-white border border-slate-200/80 rounded-card p-3 space-y-2">
            {serviceChanges.map(change => (
              <Link
                key={change.id}
                to={`/changes/${change.id}`}
                className="block rounded-md border border-slate-100 px-3 py-2 hover:bg-slate-50"
              >
                <span className="text-xs font-mono text-brand-700">
                  {change.repository} #{change.number}
                </span>

                <span className="block text-sm text-slate-800">
                  {change.title}
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            No persisted PR impact relationship is recorded for this service.
          </p>
        )}
      </div>

      {/* Service Releases */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-slate-900">
          Recent Service Deployments
        </h3>

        <DeploymentTable deployments={serviceDeployments} />
      </div>

      {/* Incidents */}
      {serviceIncidents.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold text-slate-900">
            Incident History
          </h3>

          <IncidentTable incidents={serviceIncidents} />
        </div>
      )}

    </div>
  );
};
