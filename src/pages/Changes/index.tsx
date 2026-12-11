import React, { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GitPullRequest, Filter, Plus, ShieldCheck, AlertCircle, RefreshCw } from 'lucide-react';
import { useChanges } from '../../hooks/useChanges';
import { ChangeTable } from '../../components/changes/ChangeTable';
import { ChangeFilters } from '../../components/changes/ChangeFilters';
import { Tabs } from '../../components/common/Tabs';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { RiskLevel, ChangeStatus, ChangeType } from '../../types/change';
import { isLiveMode } from '../../utils/dataSource';

export const ChangesPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTabParam = searchParams.get('tab') || 'all';

  const { changes, loading, error, refetch } = useChanges({ limit: 1000 });
  const isLive = isLiveMode();

  const [activeTab, setActiveTab] = useState(activeTabParam);
  useEffect(() => {
    setActiveTab(activeTabParam);
  }, [activeTabParam]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRisk, setSelectedRisk] = useState<RiskLevel | 'ALL'>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<ChangeStatus | 'ALL'>('ALL');
  const [selectedRepo, setSelectedRepo] = useState<string>('ALL');

  const repositories = useMemo(() => {
    return Array.from(new Set(changes.map(c => c.repository)));
  }, [changes]);

  const tabs = [
    { id: 'all', label: 'All Changes', count: changes.length },
    { id: 'prs', label: 'Pull Requests', count: changes.filter(c => c.type === 'PULL_REQUEST').length },
    { id: 'commits', label: 'Commits', count: changes.filter(c => c.type === 'COMMIT').length },
    { id: 'infrastructure', label: 'Infrastructure', count: changes.filter(c => c.type === 'INFRASTRUCTURE').length },
    { id: 'ai', label: 'AI Generated', count: changes.filter(c => c.type === 'AI_GENERATED').length },
    { id: 'blocked', label: 'Policy Blocked', count: changes.filter(c => c.status === 'POLICY_BLOCKED').length },
  ];

  const handleTabChange = (id: string) => {
    setActiveTab(id);
    setSearchParams({ tab: id });
  };

  const filteredChanges = useMemo(() => {
    return changes.filter(change => {
      // Tab filter
      if (activeTab === 'prs' && change.type !== 'PULL_REQUEST') return false;
      if (activeTab === 'commits' && change.type !== 'COMMIT') return false;
      if (activeTab === 'infrastructure' && change.type !== 'INFRASTRUCTURE') return false;
      if (activeTab === 'ai' && change.type !== 'AI_GENERATED') return false;
      if (activeTab === 'blocked' && change.status !== 'POLICY_BLOCKED') return false;

      // Search Query
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = change.title.toLowerCase().includes(q);
        const matchesNumber = String(change.number).includes(q);
        const matchesAuthor = change.author.name.toLowerCase().includes(q);
        const matchesRepo = change.repository.toLowerCase().includes(q);
        if (!matchesTitle && !matchesNumber && !matchesAuthor && !matchesRepo) return false;
      }

      // Risk Filter
      if (selectedRisk !== 'ALL' && change.risk.level !== selectedRisk) return false;

      // Status Filter
      if (selectedStatus !== 'ALL' && change.status !== selectedStatus) return false;

      // Repository Filter
      if (selectedRepo !== 'ALL' && change.repository !== selectedRepo) return false;

      return true;
    });
  }, [changes, activeTab, searchQuery, selectedRisk, selectedStatus, selectedRepo]);

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedRisk('ALL');
    setSelectedStatus('ALL');
    setSelectedRepo('ALL');
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Changes</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Understand the risk of every software change before it reaches production.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-slate-500 px-3 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
            Ingestion:{' '}
            <strong className="text-brand-600 font-semibold">
              {isLive ? 'Authenticated Backend API' : 'Unavailable'}
            </strong>
          </span>
          {isLive && (
            <Button
              variant="outline"
              size="xs"
              onClick={() => refetch()}
              className="text-slate-600"
              icon={<RefreshCw size={12} className={loading ? 'animate-spin' : ''} />}
              title="Refresh changes"
            >
              Refresh
            </Button>
          )}
        </div>
      </div>

      {/* Error state */}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load changes from backend API</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {/* Tabs */}
      <Tabs tabs={tabs} activeTab={activeTab} onChange={handleTabChange} />

      {/* Filter Controls */}
      <ChangeFilters
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        selectedRisk={selectedRisk}
        onRiskChange={setSelectedRisk}
        selectedStatus={selectedStatus}
        onStatusChange={setSelectedStatus}
        selectedRepo={selectedRepo}
        onRepoChange={setSelectedRepo}
        repositories={repositories}
        onReset={handleResetFilters}
      />

      {/* Changes Table / Loading Skeleton */}
      {loading ? (
        <div className="bg-white border border-slate-200/80 rounded-card shadow-card p-4 space-y-3">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-24" />
          </div>
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="flex items-center gap-4 py-3 border-b border-slate-100 last:border-0">
              <Skeleton className="h-4 w-12" />
              <div className="space-y-1.5 flex-1">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
              <Skeleton className="h-6 w-20 rounded" />
              <Skeleton className="h-6 w-24 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <ChangeTable changes={filteredChanges} />
      )}
    </div>
  );
};
