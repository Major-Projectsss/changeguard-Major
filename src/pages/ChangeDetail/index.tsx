import React, { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  GitBranch,
  GitCommit,
  Clock,
  User,
  ShieldAlert,
  Rocket,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { useChange } from '../../hooks/useChanges';
import { useDeployments } from '../../hooks/useDeployments';
import { useBackendReadiness } from '../../hooks/useBackendReadiness';
import { useAuth } from '../../context/AuthContext';
import { RiskBadge } from '../../components/common/RiskBadge';
import { StatusBadge } from '../../components/common/StatusBadge';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { RiskScorePanel } from '../../components/changes/RiskScorePanel';
import { RiskFactorsList } from '../../components/changes/RiskFactorsList';
import { ChangeGuardAnalysis } from '../../components/changes/ChangeGuardAnalysis';
import { ChangeImpactView } from '../../components/changes/ChangeImpactView';
import { DiffViewer } from '../../components/changes/DiffViewer';
import { HistoricalSimilarity } from '../../components/changes/HistoricalSimilarity';
import { ReleasePolicyCard } from '../../components/changes/ReleasePolicyCard';
import { isLiveMode } from '../../utils/dataSource';

export const ChangeDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, hasRole } = useAuth();
  const { change, loading, error, approvePolicy, rejectPolicy, refetch } = useChange(id || '');
  const { deployments } = useDeployments();
  const { ready, isMongoConnected } = useBackendReadiness();
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const isLive = isLiveMode();

  const matchingDeployment = change
    ? deployments.find(
        d => d.changeId === change.id || d.changeId === `pr-${change.number}` || d.changeId === String(change.number)
      )
    : undefined;
  // Backend RBAC for approve/reject: ADMIN, PLATFORM_ENGINEER, APPROVER
  const canApprove = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER', 'APPROVER']);
  const permissionNotice = !canApprove
    ? `Your role (${user?.role}) does not have permission to approve changes. Requires ADMIN, PLATFORM_ENGINEER, or APPROVER.`
    : undefined;

  const handleApprove = async () => {
    setActionError(null);
    try {
      setActionLoading(true);
      await approvePolicy();
    } catch (err: any) {
      console.error('Approve failed:', err);
      setActionError(err.message || 'Failed to approve release policy');
    } finally {
      setActionLoading(false);
    }
  };

  const handleReject = async () => {
    setActionError(null);
    try {
      setActionLoading(true);
      await rejectPolicy();
    } catch (err: any) {
      console.error('Reject failed:', err);
      setActionError(err.message || 'Failed to reject change');
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-28" />
        </div>
        <div className="bg-white border border-slate-200/80 rounded-card p-6 shadow-card space-y-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-6 w-20" />
            <Skeleton className="h-6 w-24" />
          </div>
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            <Skeleton className="h-64 rounded-card" />
            <Skeleton className="h-48 rounded-card" />
          </div>
          <div className="lg:col-span-5 space-y-6">
            <Skeleton className="h-72 rounded-card" />
            <Skeleton className="h-64 rounded-card" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !change) {
    return (
      <div className="bg-white border border-slate-200 rounded-card p-12 text-center shadow-card space-y-4 max-w-lg mx-auto mt-8">
        <AlertCircle size={36} className="text-rose-500 mx-auto" />
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            {error ? 'Failed to Load Change' : 'Change Record Not Found'}
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            {error ? error.message : `No change record matching ID "${id}" could be located.`}
          </p>
        </div>
        <div className="flex items-center justify-center gap-3 pt-2">
          {error && (
            <Button variant="outline" size="sm" onClick={() => refetch()} icon={<RefreshCw size={13} />}>
              Retry
            </Button>
          )}
          <Link to="/changes">
            <Button variant="secondary" size="sm">
              Back to Changes List
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Back Navigation */}
      <div className="flex items-center justify-between">
        <Link
          to="/changes"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft size={14} />
          <span>Back to Changes</span>
        </Link>

        {change.status === 'APPROVED' && (
          <Link to={matchingDeployment ? `/deployments/${matchingDeployment.id}` : '/deployments'}>
            <Button
              variant="primary"
              size="sm"
              icon={<Rocket size={14} />}
            >
              {matchingDeployment ? 'Open Deployment Control Room' : 'View Deployments'}
            </Button>
          </Link>
        )}
      </div>

      {/* Action Error Alert */}
      {actionError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Action Failed</p>
              <p className="mt-0.5">{actionError}</p>
            </div>
          </div>
          <Button variant="ghost" size="xs" onClick={() => setActionError(null)}>
            Dismiss
          </Button>
        </div>
      )}

      <Link to={`/impact-graph?changeId=${encodeURIComponent(change.id)}`} className="inline-flex items-center text-xs font-medium text-brand-700 hover:underline">
        View this PR in the Impact Graph →
      </Link>

      {/* Main PR Header */}
      <div className="bg-white border border-slate-200/80 rounded-card p-6 shadow-card space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-sm font-mono font-bold text-brand-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                PR #{change.number}
              </span>
              <RiskBadge level={change.risk.level} score={change.risk.score} showScore size="sm" />
              <StatusBadge status={change.status} size="sm" />
              {isLive && ready && (
                <span
                  className={
                    isMongoConnected
                      ? 'text-[10px] font-mono font-semibold px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded'
                      : 'text-[10px] font-mono font-semibold px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded'
                  }
                >
                  {isMongoConnected ? 'MongoDB Connected' : 'Memory Fallback Active'}
                </span>
              )}
            </div>

            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {change.title}
            </h1>

            <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs font-mono text-slate-500 pt-1">
              <span className="flex items-center gap-1.5">
                <User size={13} className="text-slate-400" />
                <strong className="text-slate-800">{change.author.name}</strong>
              </span>
              <span>•</span>
              <span className="flex items-center gap-1.5">
                <GitBranch size={13} className="text-slate-400" />
                <span>{change.repository}</span> (<code>{change.branch.source}</code> → <code>{change.branch.target}</code>)
              </span>
              <span>•</span>
              <span className="flex items-center gap-1.5">
                <GitCommit size={13} className="text-slate-400" />
                <span>{change.commitHash}</span>
              </span>
              <span>•</span>
              <span className="flex items-center gap-1.5">
                <Clock size={13} className="text-slate-400" />
                <span>Created {change.createdAt}</span>
              </span>
              {change.externalUrl && (
                <>
                  <span>•</span>
                  <a
                    href={change.externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-brand-600 hover:underline font-semibold"
                  >
                    View on GitHub →
                  </a>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {(change.github?.body || (change.commits?.length || 0) > 0) && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {change.github?.body && (
            <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 font-mono mb-2">Pull Request Description</h2>
              <p className="text-xs text-slate-600 whitespace-pre-wrap break-words">{change.github.body}</p>
            </div>
          )}
          {(change.commits?.length || 0) > 0 && (
            <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 font-mono">GitHub Commits ({change.commits!.length})</h2>
              <ul className="divide-y divide-slate-100">
                {change.commits!.map(commit => (
                  <li key={commit.sha} className="py-2 first:pt-0 last:pb-0">
                    <p className="text-xs text-slate-800 whitespace-pre-wrap">{commit.message}</p>
                    <p className="mt-1 text-[10px] font-mono text-slate-500">
                      {commit.sha.slice(0, 12)} · {commit.authorName || commit.login || 'Unknown author'}{commit.authoredAt ? ` · ${new Date(commit.authoredAt).toLocaleString()}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Grid: Left Column (Risk Score, ChangeGuard Analysis, Risk Factors, Historical) & Right Column (Release Policy, Impact) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Col (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          {/* Risk Score Panel */}
          <RiskScorePanel
            score={change.risk.score}
            level={change.risk.level}
            confidence={change.risk.confidence}
            reasons={change.risk.reasons}
          />

          {/* ChangeGuard Analysis */}
          <ChangeGuardAnalysis
            overview={change.analysis.overview}
            technicalDetails={change.analysis.technicalDetails}
            identifiedRisks={change.analysis.identifiedRisks}
            recommendedVerification={change.analysis.recommendedVerification}
            generatedAt={change.analysis.generatedAt}
          />

          {/* Granular Risk Factors */}
          <RiskFactorsList factors={change.risk.factors} />

          {/* Historical Similarity */}
          {change.historicalSimilarity && change.historicalSimilarity.length > 0 && (
            <HistoricalSimilarity historicalChanges={change.historicalSimilarity} />
          )}
        </div>

        {/* Right Col (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          {/* Persisted Policy Engine Decision Card */}
          {change.policyEvaluation && (
            <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-900 font-mono">
                  Policy Engine Evaluation
                </span>
                <span
                  className={
                    change.policyEvaluation.decision === 'BLOCK'
                      ? 'px-2 py-0.5 text-[11px] font-mono font-bold rounded border bg-rose-50 text-rose-700 border-rose-200'
                      : change.policyEvaluation.decision === 'PAUSE'
                        ? 'px-2 py-0.5 text-[11px] font-mono font-bold rounded border bg-amber-50 text-amber-800 border-amber-200'
                        : 'px-2 py-0.5 text-[11px] font-mono font-bold rounded border bg-emerald-50 text-emerald-700 border-emerald-200'
                  }
                >
                  {change.policyEvaluation.decision}
                </span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{change.policyEvaluation.reason}</p>
              <div className="space-y-1.5">
                {change.policyEvaluation.policyEvaluations.map(ev => (
                  <div
                    key={`${ev.policyId}-${ev.policyVersion}`}
                    className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold text-slate-800">
                        {ev.policyName} (v{ev.policyVersion})
                      </span>
                      <span className="text-slate-500">
                        {ev.enforcementMode} · {ev.decision}
                      </span>
                    </div>
                    <p className="text-slate-600">{ev.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recommended Release Policy */}
          <ReleasePolicyCard
            policy={change.policyRecommendation}
            onApprove={handleApprove}
            onReject={handleReject}
            status={change.status}
            canApprove={canApprove}
            permissionNotice={permissionNotice}
            isApproving={actionLoading}
          />

          {/* Potential Impact & Blast Radius */}
          <ChangeImpactView
            servicesCount={change.impact.servicesCount}
            databasesCount={change.impact.databasesCount}
            apisCount={change.impact.apisCount}
            potentialUsers={change.impact.potentialUsersImpacted}
            dependencyChain={change.impact.dependencyChain}
            affectedServices={change.impact.affectedServices}
          />
        </div>
      </div>

      {/* Code & Diff Viewer */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 tracking-tight">
            Code Changes & Safety Annotation
          </h2>
          <span className="text-xs font-mono text-slate-500">
            {change.filesChangedCount} files changed ({change.additions} additions, {change.deletions} deletions)
          </span>
        </div>
        <DiffViewer
          diffs={change.diffs}
          commitHash={change.commitHash}
          environment={change.environment}
          dependencyChain={change.impact.dependencyChain}
          affectedServices={change.impact.affectedServices.map(s => s.name)}
          identifiedRisks={change.analysis.identifiedRisks}
        />
      </div>
    </div>
  );
};
