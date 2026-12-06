import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  ArrowLeft,
  AlertOctagon,
  Rocket,
  GitPullRequest,
  Layers,
  AlertCircle,
  RefreshCw,
  Edit3,
  Check,
} from 'lucide-react';
import { useIncident } from '../../hooks/useIncidents';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { IncidentStatus } from '../../types/incident';
import { isLiveMode } from '../../utils/dataSource';
import { cn } from '../../utils/cn';

const STATUS_TRANSITIONS: IncidentStatus[] = ['INVESTIGATING', 'CONTAINED', 'RESOLVED'];

export const IncidentDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { incident, loading, error, refetch, updateStatus, updateRca } = useIncident(id || '');
  const { user, hasRole } = useAuth();
  const isLive = isLiveMode();
  const canMutate = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER', 'SRE']);

  const [statusLoading, setStatusLoading] = useState<IncidentStatus | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [editingRca, setEditingRca] = useState(false);
  const [summary, setSummary] = useState('');
  const [triggerMechanism, setTriggerMechanism] = useState('');
  const [failureContainedBy, setFailureContainedBy] = useState('');
  const [preventativeRecommendation, setPreventativeRecommendation] = useState('');
  const [savingRca, setSavingRca] = useState(false);

  useEffect(() => {
    if (incident) {
      setSummary(incident.rootCauseAnalysis.summary);
      setTriggerMechanism(incident.rootCauseAnalysis.triggerMechanism);
      setFailureContainedBy(incident.rootCauseAnalysis.failureContainedBy);
      setPreventativeRecommendation(incident.rootCauseAnalysis.preventativeRecommendation);
    }
  }, [incident]);

  const handleStatusChange = async (nextStatus: IncidentStatus) => {
    setActionError(null);
    try {
      setStatusLoading(nextStatus);
      await updateStatus({ status: nextStatus });
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : `Failed to transition status to ${nextStatus}`);
    } finally {
      setStatusLoading(null);
    }
  };

  const handleSaveRca = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    try {
      setSavingRca(true);
      await updateRca({
        summary,
        triggerMechanism,
        failureContainedBy,
        preventativeRecommendation,
      });
      setEditingRca(false);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to update root cause analysis');
    } finally {
      setSavingRca(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-4 w-32" />
        <div className="bg-white border border-slate-200/80 rounded-card p-6 shadow-card space-y-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-6 w-20" />
            <Skeleton className="h-6 w-16" />
            <Skeleton className="h-6 w-24 rounded-full" />
          </div>
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map(i => (
            <Skeleton key={i} className="h-24 rounded-card" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-7 h-80 rounded-card" />
          <Skeleton className="lg:col-span-5 h-80 rounded-card" />
        </div>
      </div>
    );
  }

  if (error || !incident) {
    return (
      <div className="bg-white border border-slate-200 rounded-card p-12 text-center shadow-card space-y-4 max-w-lg mx-auto mt-8">
        <AlertCircle size={36} className="text-rose-500 mx-auto" />
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            {error ? 'Failed to Load Incident' : 'Incident Record Not Found'}
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            {error ? error.message : `No incident record matching ID "${id}" could be located.`}
          </p>
        </div>
        <div className="flex items-center justify-center gap-3 pt-2">
          {error && (
            <Button variant="outline" size="sm" onClick={() => refetch()} icon={<RefreshCw size={13} />}>
              Retry
            </Button>
          )}
          <Link to="/incidents">
            <Button variant="secondary" size="sm">
              Back to Incidents
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Back button & Status Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/incidents"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to Incidents</span>
        </Link>

        <div className="flex items-center gap-2 flex-wrap">
          {STATUS_TRANSITIONS.map(st => (
            <Button
              key={st}
              variant={incident.status === st ? 'primary' : 'outline'}
              size="xs"
              disabled={!canMutate || incident.status === st || statusLoading !== null}
              loading={statusLoading === st}
              onClick={() => handleStatusChange(st)}
              title={
                canMutate
                  ? `Transition status to ${st}`
                  : `Role ${user?.role} cannot update incident status`
              }
            >
              {st}
            </Button>
          ))}
          {incident.relatedDeploymentId && (
            <Link to={`/deployments/${incident.relatedDeploymentId}`}>
              <Button variant="secondary" size="xs" icon={<Rocket size={13} />}>
                View Related Deployment
              </Button>
            </Link>
          )}
        </div>
      </div>

      {actionError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-center gap-2">
            <AlertCircle size={15} className="text-rose-600 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button onClick={() => setActionError(null)} className="text-rose-600 hover:underline font-medium">
            Dismiss
          </button>
        </div>
      )}

      {/* Header Bar */}
      <div className="bg-white border border-slate-200/80 rounded-card p-6 shadow-card space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-mono text-sm font-bold text-slate-900 bg-slate-100 px-2.5 py-0.5 rounded border border-slate-200">
                {incident.code}
              </span>
              <span
                className={cn(
                  'px-2 py-0.5 rounded text-xs font-mono font-bold border',
                  incident.severity === 'SEV-1'
                    ? 'bg-rose-50 text-rose-800 border-rose-300'
                    : 'bg-orange-50 text-orange-800 border-orange-300'
                )}
              >
                {incident.severity}
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-medium bg-amber-50 text-amber-800 border border-amber-300">
                {incident.status}
              </span>
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {incident.title}
            </h1>

            <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs font-mono text-slate-500 pt-1">
              <span>Duration: <strong className="text-slate-800">{incident.durationFormatted}</strong></span>
              <span>•</span>
              <span>Triggered: <strong className="text-slate-800">{incident.startedAt}</strong></span>
              <span>•</span>
              <span>Affected: <strong className="text-slate-800">{incident.affectedServices.join(', ')}</strong></span>
            </div>
          </div>
        </div>
      </div>

      {/* Interconnected Entities Chain Banner */}
      <div className="bg-slate-50 border border-slate-200 rounded-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
        <span className="font-semibold text-slate-700 font-mono">Linked Pipeline Entities:</span>
        <div className="flex flex-wrap items-center gap-2">
          {incident.relatedChangeId && (
            <Link
              to={`/changes/${incident.relatedChangeId}`}
              className="px-2.5 py-1 bg-white border border-slate-300 rounded font-mono text-brand-700 hover:border-brand-500 flex items-center gap-1.5 shadow-2xs"
            >
              <GitPullRequest size={12} />
              <span>Change #{incident.relatedChangeId.replace('pr-', '')}</span>
            </Link>
          )}

          {incident.relatedDeploymentId && (
            <Link
              to={`/deployments/${incident.relatedDeploymentId}`}
              className="px-2.5 py-1 bg-white border border-slate-300 rounded font-mono text-brand-700 hover:border-brand-500 flex items-center gap-1.5 shadow-2xs"
            >
              <Rocket size={12} />
              <span>Deployment ({incident.relatedDeploymentVersion || 'Control Room'})</span>
            </Link>
          )}

          <Link
            to="/impact-graph"
            className="px-2.5 py-1 bg-white border border-slate-300 rounded font-mono text-brand-700 hover:border-brand-500 flex items-center gap-1.5 shadow-2xs"
          >
            <Layers size={12} />
            <span>Impact Graph</span>
          </Link>
        </div>
      </div>

      {/* Impact Telemetry Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">Peak Error Rate</span>
          <span className="text-xl font-bold font-mono text-rose-600 mt-1 block">
            {incident.metrics.peakErrorRate}
          </span>
          <span className="text-[10px] text-slate-400 font-mono">Threshold &lt; 1.0%</span>
        </div>

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">Peak P95 Latency</span>
          <span className="text-xl font-bold font-mono text-rose-600 mt-1 block">
            {incident.metrics.peakP95Latency}
          </span>
          <span className="text-[10px] text-slate-400 font-mono">Baseline 182ms</span>
        </div>

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">Impacted Requests</span>
          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">
            {incident.metrics.impactedRequests.toLocaleString()}
          </span>
          <span className="text-[10px] text-slate-400 font-mono">504 Gateway Timeouts</span>
        </div>

        <div className="p-4 bg-white border border-slate-200/80 rounded-card shadow-card">
          <span className="text-xs text-slate-500 font-medium block">Impacted Users</span>
          <span className="text-xl font-bold font-mono text-slate-900 mt-1 block">
            {incident.metrics.impactedUsers.toLocaleString()}
          </span>
          <span className="text-[10px] text-emerald-600 font-mono">Contained at 42%</span>
        </div>
      </div>

      {/* Grid: Root Cause Analysis & Sequential Incident Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* RCA (7 cols) */}
        <div className="lg:col-span-7 bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-900 font-mono">
              Root Cause Diagnostic &amp; Failure Containment
            </h3>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-slate-400">Postmortem</span>
              {canMutate && !editingRca && (
                <Button
                  variant="outline"
                  size="xs"
                  icon={<Edit3 size={11} />}
                  onClick={() => setEditingRca(true)}
                >
                  Edit RCA
                </Button>
              )}
            </div>
          </div>

          {editingRca ? (
            <form onSubmit={handleSaveRca} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-900 block mb-1">Executive Summary</label>
                <textarea
                  rows={3}
                  value={summary}
                  onChange={e => setSummary(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-900 block mb-1">Trigger Mechanism</label>
                <textarea
                  rows={2}
                  value={triggerMechanism}
                  onChange={e => setTriggerMechanism(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-900 block mb-1">Containment Mechanism</label>
                <textarea
                  rows={2}
                  value={failureContainedBy}
                  onChange={e => setFailureContainedBy(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-900 block mb-1">Preventative Recommendation</label>
                <textarea
                  rows={2}
                  value={preventativeRecommendation}
                  onChange={e => setPreventativeRecommendation(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button type="button" variant="secondary" size="xs" onClick={() => setEditingRca(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="xs" loading={savingRca} icon={<Check size={12} />}>
                  Save RCA
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3 text-xs leading-relaxed text-slate-700">
              <div>
                <span className="font-semibold text-slate-900 block mb-1">Executive Summary:</span>
                <p className="bg-slate-50 p-3 rounded-lg border border-slate-200/60">
                  {incident.rootCauseAnalysis.summary}
                </p>
              </div>

              <div>
                <span className="font-semibold text-slate-900 block mb-1">Trigger Mechanism:</span>
                <p>{incident.rootCauseAnalysis.triggerMechanism}</p>
              </div>

              <div className="p-3 bg-emerald-50/60 border border-emerald-200 rounded-lg text-emerald-900 space-y-1">
                <span className="font-semibold block font-mono text-[11px] uppercase">
                  Containment Mechanism:
                </span>
                <p>{incident.rootCauseAnalysis.failureContainedBy}</p>
              </div>

              <div className="p-3 bg-blue-50/60 border border-blue-200 rounded-lg text-blue-900 space-y-1">
                <span className="font-semibold block font-mono text-[11px] uppercase">
                  Preventative Recommendation:
                </span>
                <p>{incident.rootCauseAnalysis.preventativeRecommendation}</p>
              </div>
            </div>
          )}

          {/* Actions Taken */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <span className="font-semibold text-slate-900 text-xs block">Remediation Steps Taken:</span>
            <ul className="list-disc pl-5 text-xs text-slate-600 space-y-1">
              {incident.actionsTaken.map((act, idx) => (
                <li key={idx}>{act}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Timeline (5 cols) */}
        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-900 font-mono">
              Incident Response Timeline
            </h3>
            <span className="text-[11px] font-mono text-slate-400">Chronological</span>
          </div>

          <div className="relative pl-6 space-y-4 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
            {incident.timeline.map((event) => (
              <div key={event.id} className="relative">
                <div className="absolute -left-6 top-1 w-5 h-5 rounded-full bg-white border border-slate-300 flex items-center justify-center text-rose-600 shadow-2xs">
                  <AlertOctagon size={12} />
                </div>
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/60 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{event.title}</span>
                    <span className="font-mono text-[10px] text-slate-400">{event.timeFormatted}</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[11px]">{event.description}</p>
                  <div className="text-[10px] font-mono text-slate-400 pt-0.5">
                    Actor: {event.actor}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
