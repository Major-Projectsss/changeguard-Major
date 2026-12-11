import React, { useState, useEffect, useCallback } from 'react';
import { AlertCircle, RefreshCw, GitBranch, Webhook, Plus } from 'lucide-react';
import { useIntegrations } from '../../hooks/useIntegrations';
import { useAuth } from '../../context/AuthContext';
import { IntegrationCard } from '../../components/integrations/IntegrationCard';
import { IntegrationConfigModal } from '../../components/integrations/IntegrationConfigModal';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { Integration } from '../../types/integration';
import {
  integrationsService,
  GitHubRepositoriesResponse,
  WebhookDelivery,
} from '../../services/integrations.service';
import { isLiveMode } from '../../utils/dataSource';

export const IntegrationsPage: React.FC = () => {
  const { integrations, loading, error, refetch, updateIntegration, testIntegration } = useIntegrations();
  const { hasRole } = useAuth();
  const isLive = isLiveMode();
  const canEdit = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);
  const [isConfigOpen, setIsConfigOpen] = useState(false);

  const [repoState, setRepoState] = useState<GitHubRepositoriesResponse | null>(null);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [ghLoading, setGhLoading] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newInstallId, setNewInstallId] = useState('');
  const [repoFeedback, setRepoFeedback] = useState<string | null>(null);

  const loadGitHubData = useCallback(async () => {
    if (!isLiveMode()) {
      setRepoState(null);
      setDeliveries([]);
      return;
    }
    try {
      setGhLoading(true);
      const [reposRes, delivRes] = await Promise.all([
        integrationsService.listGitHubRepositories(true),
        integrationsService.listWebhookDeliveries(),
      ]);
      setRepoState(reposRes);
      setDeliveries(delivRes || []);
    } catch {
      // Ignore secondary panel errors; primary integrations error banner handles auth failures
    } finally {
      setGhLoading(false);
    }
  }, []);

  useEffect(() => {
    loadGitHubData();
    window.addEventListener('cg:data-source-change', loadGitHubData);
    return () => window.removeEventListener('cg:data-source-change', loadGitHubData);
  }, [loadGitHubData]);

  const handleMapRepository = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    setRepoFeedback(null);
    try {
      await integrationsService.registerGitHubRepository({
        fullName: newRepoName.trim(),
        ...(newInstallId.trim() ? { installationId: newInstallId.trim() } : {}),
      });
      setNewRepoName('');
      await loadGitHubData();
      setRepoFeedback('Repository mapped cleanly for webhook ingestion.');
    } catch (err: unknown) {
      setRepoFeedback(err instanceof Error ? err.message : 'Failed to map repository');
    }
  };

  const handleConfigure = (integration: Integration) => {
    setSelectedIntegration(integration);
    setIsConfigOpen(true);
  };

  const handleSave = async (id: string, updates: Partial<Integration>) => {
    await updateIntegration(id, updates);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Integrations &amp; Connectors</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Connect source control, CI/CD pipelines, Kubernetes clusters, telemetry collectors, and alerting systems.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono text-slate-500 px-3 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
            Source:{' '}
            <strong className="text-brand-600 font-semibold">
              {isLive ? 'Backend configuration; health checked live' : 'Unavailable'}
            </strong>
          </span>
          <span className="text-xs font-mono text-slate-500 px-3 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
            Live Verified Connectors:{' '}
            <strong className="text-brand-600 font-bold">
              {integrations.filter(i => i.connectionHealth === 'LIVE_VERIFIED').length} / {integrations.length}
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
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load integrations from backend API</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {/* Integrations Grid / Skeleton */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <Skeleton key={i} className="h-44 rounded-card" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {integrations.length === 0 ? (
            <div className="md:col-span-2 lg:col-span-3 p-6 text-center text-xs text-slate-500 bg-white border border-dashed border-slate-200 rounded-card">
              No integrations configured yet for this organization. Map a GitHub repository below or configure connectors via API.
            </div>
          ) : (
            integrations.map(integration => (
              <IntegrationCard
                key={integration.id}
                integration={integration}
                onConfigure={handleConfigure}
              />
            ))
          )}
        </div>
      )}

      {/* Live Mode: GitHub Repository Mapping & Webhook Delivery Status */}
      {isLive && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <GitBranch size={15} className="text-brand-600" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-900 font-mono">
                  Connected GitHub Repositories
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500">
                App: {repoState?.githubAppConfigured ? 'Configured' : 'Not Configured'}
              </span>
            </div>

            {repoState?.githubError && (
              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-800">
                GitHub API notice: {repoState.githubError}
              </div>
            )}

            {canEdit && (
              <form onSubmit={handleMapRepository} className="flex flex-col sm:flex-row gap-2 text-xs">
                <input
                  type="text"
                  value={newRepoName}
                  onChange={e => setNewRepoName(e.target.value)}
                  placeholder="owner/repository"
                  className="flex-1 bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono text-xs text-slate-900"
                />
                <input
                  type="text"
                  value={newInstallId}
                  onChange={e => setNewInstallId(e.target.value)}
                  placeholder="Installation ID (optional)"
                  className="sm:w-40 bg-white border border-slate-300 rounded px-2.5 py-1.5 font-mono text-xs text-slate-900"
                />
                <Button type="submit" variant="primary" size="xs" icon={<Plus size={12} />}>
                  Map Repo
                </Button>
              </form>
            )}

            {repoFeedback && (
              <p className="text-[11px] font-mono text-slate-600">{repoFeedback}</p>
            )}

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {ghLoading ? (
                <Skeleton className="h-12 w-full" />
              ) : (repoState?.mapped.length || 0) === 0 ? (
                <p className="text-xs text-slate-500 py-2">No GitHub repositories mapped to this organization yet.</p>
              ) : (
                repoState?.mapped.map(repo => (
                  <div
                    key={repo.id}
                    className="p-2.5 bg-slate-50 border border-slate-200 rounded flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-slate-900">{repo.fullName}</span>
                      <span className="block text-[11px] text-slate-500 font-mono">
                        Branch: {repo.defaultBranch} · Env: {repo.environment}
                        {repo.installationId ? ` · Install #${repo.installationId}` : ''}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                      {repo.webhookActive ? 'ACTIVE' : 'PAUSED'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Webhook size={15} className="text-brand-600" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-900 font-mono">
                  Webhook Delivery History
                </h2>
              </div>
              <Button variant="ghost" size="xs" onClick={() => loadGitHubData()} icon={<RefreshCw size={12} />}>
                Refresh
              </Button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {deliveries.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  No GitHub webhook deliveries received for this organization yet.
                </p>
              ) : (
                deliveries.map(d => (
                  <div
                    key={d.id}
                    className="p-2.5 bg-slate-50 border border-slate-200 rounded flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-slate-900 truncate">
                        {d.repository || 'unknown'} {d.prNumber ? `#${d.prNumber}` : ''} ({d.action || d.event})
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 truncate">
                        {d.deliveryId} {d.error ? `· ${d.error}` : ''}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-700 shrink-0">
                      {d.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Integration Configuration Modal */}
      <IntegrationConfigModal
        isOpen={isConfigOpen}
        onClose={() => setIsConfigOpen(false)}
        integration={selectedIntegration}
        onSave={handleSave}
        onTest={testIntegration}
        canEdit={canEdit}
      />
    </div>
  );
};
