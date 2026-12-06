import React, { useState, useMemo } from 'react';
import { Download, AlertCircle, RefreshCw, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAudit } from '../../hooks/useAudit';
import { useAuth } from '../../context/AuthContext';
import { SearchInput } from '../../components/common/SearchInput';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { isLiveMode } from '../../utils/dataSource';
import { cn } from '../../utils/cn';

export const AuditLogPage: React.FC = () => {
  const [page, setPage] = useState(1);
  const { auditEvents, meta, loading, error, refetch, exportCsv } = useAudit({ page, limit: 20 });
  const { user, hasRole } = useAuth();
  const isLive = isLiveMode();
  const canExport = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSource, setSelectedSource] = useState('ALL');
  const [selectedResult, setSelectedResult] = useState('ALL');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const filteredEvents = useMemo(() => {
    return auditEvents.filter(event => {
      if (selectedSource !== 'ALL' && event.source !== selectedSource) return false;
      if (selectedResult !== 'ALL' && event.result !== selectedResult) return false;

      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesAction = event.actionTitle.toLowerCase().includes(q);
        const matchesActor = event.actor.name.toLowerCase().includes(q);
        const matchesResource = event.resource.name.toLowerCase().includes(q);
        const matchesDetails = event.details.toLowerCase().includes(q);
        if (!matchesAction && !matchesActor && !matchesResource && !matchesDetails) return false;
      }

      return true;
    });
  }, [auditEvents, searchQuery, selectedSource, selectedResult]);

  const handleExport = async () => {
    setExportError(null);
    try {
      setExporting(true);
      await exportCsv();
    } catch (err: unknown) {
      setExportError(err instanceof Error ? err.message : 'Failed to export audit CSV');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Audit Trail &amp; Governance Log</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Immutable trace of operator signoffs, policy engine enforcements, and autonomous containment actions.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono text-slate-500 px-3 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
            Source:{' '}
            <strong className="text-brand-600 font-semibold">
              {isLive ? 'Live API (Fastify + MongoDB)' : 'Simulation Demo Mode'}
            </strong>
          </span>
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
          <Button
            variant="secondary"
            size="xs"
            icon={<Download size={13} />}
            onClick={handleExport}
            loading={exporting}
            disabled={!canExport || exporting}
            title={
              canExport
                ? 'Export audit log as CSV'
                : `Role ${user?.role} cannot export CSV (requires ADMIN or PLATFORM_ENGINEER)`
            }
          >
            Export Audit CSV
          </Button>
        </div>
      </div>

      {/* Error banners */}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load audit log from backend API</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {exportError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between gap-3 text-rose-800 text-xs">
          <span>{exportError}</span>
          <button onClick={() => setExportError(null)} className="font-medium hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Filter bar */}
      <div className="bg-white border border-slate-200/80 rounded-card p-3 sm:p-4 shadow-card flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="w-full sm:w-80">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search action, actor, or resource..."
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={selectedSource}
            onChange={e => setSelectedSource(e.target.value)}
            className="bg-white border border-slate-300 text-slate-700 rounded-input px-2.5 py-1.5 focus:outline-none"
          >
            <option value="ALL">All Sources</option>
            <option value="POLICY_ENGINE">Policy Engine</option>
            <option value="WEB_CONSOLE">Web Console (Operator)</option>
            <option value="ARGO_CONTROLLER">Argo Controller</option>
          </select>

          <select
            value={selectedResult}
            onChange={e => setSelectedResult(e.target.value)}
            className="bg-white border border-slate-300 text-slate-700 rounded-input px-2.5 py-1.5 focus:outline-none"
          >
            <option value="ALL">All Results</option>
            <option value="SUCCESS">Success</option>
            <option value="WARNING">Warning</option>
            <option value="FAILED">Failed</option>
          </select>
        </div>
      </div>

      {/* Audit Table / Loading Skeleton */}
      {loading ? (
        <div className="bg-white border border-slate-200/80 rounded-card shadow-card p-4 space-y-3">
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="flex items-center gap-4 py-2.5 border-b border-slate-100 last:border-0">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-44 flex-1" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      ) : (
        <div className="bg-white border border-slate-200/80 rounded-card shadow-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 text-slate-500 font-medium border-b border-slate-200/80 uppercase text-[11px] font-mono">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-3">Actor</th>
                  <th className="py-3 px-3">Action</th>
                  <th className="py-3 px-3">Target Resource</th>
                  <th className="py-3 px-3">Result</th>
                  <th className="py-3 px-3">Source Engine</th>
                  <th className="py-3 px-4">Audit Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700 font-mono text-[11px]">
                {filteredEvents.map(event => (
                  <tr key={event.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                      {event.timeFormatted}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap font-sans font-medium text-slate-800">
                      <div>{event.actor.name}</div>
                      {event.actor.email && (
                        <div className="text-[10px] text-slate-400 font-mono">{event.actor.email}</div>
                      )}
                    </td>

                    <td className="py-3 px-3 font-sans font-semibold text-slate-900 whitespace-nowrap">
                      {event.actionTitle}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap text-brand-700 font-medium">
                      {event.resource.name}
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full border font-bold text-[10px]',
                          event.result === 'SUCCESS'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : event.result === 'WARNING'
                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        )}
                      >
                        {event.result}
                      </span>
                    </td>

                    <td className="py-3 px-3 whitespace-nowrap text-slate-500">
                      {event.source}
                    </td>

                    <td className="py-3 px-4 font-sans text-slate-600 text-xs max-w-sm">
                      {event.details}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {meta.totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 font-mono">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} total events)
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={page <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  icon={<ChevronLeft size={12} />}
                >
                  Prev
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={page >= meta.totalPages}
                  onClick={() => setPage(p => Math.min(meta.totalPages, p + 1))}
                  icon={<ChevronRight size={12} />}
                  iconPosition="right"
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
