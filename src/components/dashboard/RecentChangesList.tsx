import React from 'react';
import { Link } from 'react-router-dom';
import { GitPullRequest, ArrowUpRight, Cpu, AlertCircle, RefreshCw } from 'lucide-react';
import { Change } from '../../types/change';
import { RiskBadge } from '../common/RiskBadge';
import { Button } from '../common/Button';
import { Skeleton } from '../common/Skeleton';

interface RecentChangesListProps {
  changes: Change[];
  loading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
}

export const RecentChangesList: React.FC<RecentChangesListProps> = ({
  changes,
  loading = false,
  error = null,
  onRetry,
}) => {
  return (
    <div className="bg-white border border-slate-200/80 rounded-card shadow-card overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Recent Software Changes</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Ingested PRs and commits scored by the ChangeGuard Risk Engine
          </p>
        </div>
        <Link to="/changes">
          <Button variant="ghost" size="xs" icon={<ArrowUpRight size={13} />} iconPosition="right">
            All Changes
          </Button>
        </Link>
      </div>

      {loading ? (
        <div className="p-4 space-y-3">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-0">
              <div className="space-y-1.5 flex-1">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
              <Skeleton className="h-6 w-20 rounded" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="p-5 flex items-start justify-between gap-3 text-xs text-rose-800 bg-rose-50/50">
          <div className="flex items-start gap-2">
            <AlertCircle size={15} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load recent changes</p>
              <p className="text-rose-700 mt-0.5">{error.message}</p>
            </div>
          </div>
          {onRetry && (
            <Button variant="secondary" size="xs" onClick={onRetry} icon={<RefreshCw size={12} />}>
              Retry
            </Button>
          )}
        </div>
      ) : changes.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">
          <GitPullRequest size={22} className="text-slate-300 mx-auto mb-2" />
          <p className="font-medium text-slate-700">No software changes ingested yet</p>
          <p className="mt-0.5 text-slate-400">Incoming PRs and commits scored by ChangeGuard will appear here.</p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {changes.slice(0, 5).map(change => (
            <div
              key={change.id}
              className="p-4 hover:bg-slate-50/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Link
                    to={`/changes/${change.id}`}
                    className="font-medium text-xs text-slate-900 hover:text-brand-600 truncate flex items-center gap-1.5"
                  >
                    <span className="font-mono text-slate-500 font-semibold">#{change.number}</span>
                    <span className="font-semibold">{change.title}</span>
                  </Link>
                  {change.author.isAiAgent && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.2 bg-purple-50 text-purple-700 border border-purple-200 rounded text-[10px] font-medium">
                      <Cpu size={10} />
                      AI Agent
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap font-mono">
                  <span>{change.repository}</span>
                  <span>•</span>
                  <span>{change.filesChangedCount} files</span>
                  <span>•</span>
                  <span className="text-slate-700 font-medium">
                    {change.impact.servicesCount} affected services
                  </span>
                  <span>•</span>
                  <span>{change.createdAt}</span>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <RiskBadge level={change.risk.level} score={change.risk.score} showScore size="sm" />
                <Link to={`/changes/${change.id}`}>
                  <Button variant="secondary" size="xs">
                    Review
                  </Button>
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
