import React, { useState, useMemo } from 'react';
import { RefreshCw, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useServices } from '../../hooks/useServices';
import { useAuth } from '../../context/AuthContext';
import { ServiceTable } from '../../components/services/ServiceTable';
import { SearchInput } from '../../components/common/SearchInput';
import { Tabs } from '../../components/common/Tabs';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { isLiveMode } from '../../utils/dataSource';

export const ServicesPage: React.FC = () => {
  const { services, loading, error, refetch, syncServices } = useServices();
  const { user, hasRole } = useAuth();
  const isLive = isLiveMode();
  const canSync = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER', 'SRE']);

  const [activeTab, setActiveTab] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const tabs = [
    { id: 'all', label: 'All Services', count: services.length },
    { id: 'tier1', label: 'Tier-1 Critical', count: services.filter(s => s.tier === 'TIER_1').length },
    { id: 'tier2', label: 'Tier-2 Core', count: services.filter(s => s.tier === 'TIER_2').length },
    {
      id: 'active_deployments',
      label: 'Active Rollouts',
      count: services.filter(s => (s.activeDeploymentsCount ?? 0) > 0).length,
    },
  ];

  const filteredServices = useMemo(() => {
    return services.filter(srv => {
      if (activeTab === 'tier1' && srv.tier !== 'TIER_1') return false;
      if (activeTab === 'tier2' && srv.tier !== 'TIER_2') return false;
      if (activeTab === 'active_deployments' && (srv.activeDeploymentsCount ?? 0) === 0) return false;

      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesName = (srv.name ?? '').toLowerCase().includes(q);
        const matchesOwner = (srv.owner?.team ?? '').toLowerCase().includes(q);
        const matchesRepo = (srv.repository ?? '').toLowerCase().includes(q);
        if (!matchesName && !matchesOwner && !matchesRepo) return false;
      }

      return true;
    });
  }, [services, activeTab, searchQuery]);

  const handleSync = async () => {
    setSyncError(null);
    setSyncMessage(null);
    try {
      setSyncing(true);
      const result = await syncServices();
      setSyncMessage(
        `Catalog synced: ${result.discovered} discovered, ${result.synced} telemetry updated (${result.totalServices} total).`
      );
    } catch (err: unknown) {
      setSyncError(err instanceof Error ? err.message : 'Failed to sync service catalog');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Services Catalog</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Microservice registry, risk profiles, dependency mapping, and runtime reliability.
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
              className="text-slate-600"
              icon={<RefreshCw size={12} className={loading ? 'animate-spin' : ''} />}
              title="Refresh services"
            >
              Refresh
            </Button>
          )}
          <Button
            variant="secondary"
            size="xs"
            onClick={handleSync}
            disabled={!canSync || syncing}
            loading={syncing}
            icon={<RefreshCw size={12} />}
            title={
              canSync
                ? 'Trigger service catalog & telemetry sync'
                : `Role ${user?.role} cannot sync services (requires ADMIN, PLATFORM_ENGINEER, or SRE)`
            }
          >
            Sync Catalog
          </Button>
        </div>
      </div>

      {/* Sync / Error Banners */}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load services from backend API</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {syncError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-center gap-2">
            <AlertCircle size={15} className="text-rose-600 shrink-0" />
            <span>{syncError}</span>
          </div>
          <button onClick={() => setSyncError(null)} className="text-rose-600 hover:underline font-medium">
            Dismiss
          </button>
        </div>
      )}

      {syncMessage && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between gap-3 text-emerald-800 text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
            <span>{syncMessage}</span>
          </div>
          <button onClick={() => setSyncMessage(null)} className="text-emerald-700 hover:underline font-medium">
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <Tabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />
        <div className="w-full md:w-64">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search services or owners..."
          />
        </div>
      </div>

      {/* Services Table / Loading Skeleton */}
      {loading ? (
        <div className="bg-white border border-slate-200/80 rounded-card shadow-card p-4 space-y-3">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-24" />
          </div>
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="flex items-center gap-4 py-3 border-b border-slate-100 last:border-0">
              <div className="space-y-1.5 flex-1">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-32" />
              </div>
              <Skeleton className="h-5 w-16 rounded" />
              <Skeleton className="h-5 w-24 rounded" />
              <Skeleton className="h-5 w-20 rounded" />
              <Skeleton className="h-7 w-16 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <ServiceTable services={filteredServices} />
      )}
    </div>
  );
};
