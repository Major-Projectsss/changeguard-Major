
import React, { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw, AlertCircle } from 'lucide-react';

import { useDeployments } from '../../hooks/useDeployments';
import { DeploymentTable } from '../../components/deployments/DeploymentTable';
import { Tabs } from '../../components/common/Tabs';
import { SearchInput } from '../../components/common/SearchInput';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';

export const DeploymentsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const changeId = searchParams.get('changeId') || undefined;
  const activeTabParam = searchParams.get('tab') || (changeId ? 'all' : 'active');

  const {
    deployments,
    loading,
    error,
    refetch,
  } = useDeployments({ changeId });

  const [activeTab, setActiveTab] = useState(activeTabParam);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setActiveTab(activeTabParam);
  }, [activeTabParam]);

  const tabs = [
    {
      id: 'active',
      label: 'Active Rollouts',
      count: deployments.filter(
        d =>
          d.status === 'MONITORING' ||
          d.status === 'PROMOTING' ||
          d.status === 'PAUSED'
      ).length,
    },
    {
      id: 'completed',
      label: 'Completed (100%)',
      count: deployments.filter(d => d.status === 'PROMOTED').length,
    },
    {
      id: 'rolled_back',
      label: 'Rolled Back',
      count: deployments.filter(
        d =>
          d.status === 'ROLLED_BACK' ||
          d.status === 'ROLLING_BACK'
      ).length,
    },
    {
      id: 'failed',
      label: 'Failed / Aborted',
      count: deployments.filter(
        d =>
          d.status === 'FAILED' ||
          d.status === 'ABORTED'
      ).length,
    },
    {
      id: 'all',
      label: 'All Deployments',
      count: deployments.length,
    },
  ];

  const handleTabChange = (id: string) => {
    setActiveTab(id);
    setSearchParams(params => {
      params.set('tab', id);
      return params;
    });
  };

  const filteredDeployments = useMemo(() => {
    return deployments.filter(dep => {
      if (
        activeTab === 'active' &&
        !(
          dep.status === 'MONITORING' ||
          dep.status === 'PROMOTING' ||
          dep.status === 'PAUSED'
        )
      ) {
        return false;
      }

      if (
        activeTab === 'completed' &&
        dep.status !== 'PROMOTED'
      ) {
        return false;
      }

      if (
        activeTab === 'rolled_back' &&
        !(
          dep.status === 'ROLLED_BACK' ||
          dep.status === 'ROLLING_BACK'
        )
      ) {
        return false;
      }

      if (
        activeTab === 'failed' &&
        !(
          dep.status === 'FAILED' ||
          dep.status === 'ABORTED'
        )
      ) {
        return false;
      }

      if (searchQuery) {
        const q = searchQuery.toLowerCase();

        const matchesService = dep.serviceName.toLowerCase().includes(q);
        const matchesVersion = dep.version.toLowerCase().includes(q);
        const matchesTitle = dep.changeTitle.toLowerCase().includes(q);

        if (!matchesService && !matchesVersion && !matchesTitle) {
          return false;
        }
      }

      return true;
    });
  }, [deployments, activeTab, searchQuery]);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Deployments
          </h1>

          <p className="text-xs text-slate-500 mt-0.5">
            Real-time progressive delivery, canary progression, and automated rollback controls.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          className="text-slate-600"
          icon={
            <RefreshCw
              size={12}
              className={loading ? 'animate-spin' : ''}
            />
          }
          title="Refresh deployments"
        >
          Refresh
        </Button>
      </div>

      <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
        Deployment execution is unavailable in this build because no live Argo Rollouts provider is implemented. Existing persisted deployment records remain viewable.
      </div>

      {/* Error Banner */}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle
              size={16}
              className="text-rose-600 shrink-0 mt-0.5"
            />

            <div>
              <p className="font-semibold">
                Failed to load deployments from backend API
              </p>

              <p className="mt-0.5 text-rose-700">
                {error.message}
              </p>
            </div>
          </div>

          <Button
            variant="secondary"
            size="xs"
            onClick={() => void refetch()}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <Tabs
          tabs={tabs}
          activeTab={activeTab}
          onChange={handleTabChange}
        />

        <div className="w-full md:w-64">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search deployments..."
          />
        </div>
      </div>

      {/* Deployments Table / Loading Skeleton */}
      {loading ? (
        <div className="bg-white border border-slate-200/80 rounded-card shadow-card p-4 space-y-3">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-24" />
          </div>

          {[1, 2, 3, 4].map(i => (
            <div
              key={i}
              className="flex items-center gap-4 py-3 border-b border-slate-100 last:border-0"
            >
              <Skeleton className="h-4 w-28" />

              <div className="space-y-1.5 flex-1">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </div>

              <Skeleton className="h-6 w-20 rounded" />
              <Skeleton className="h-6 w-24 rounded" />
            </div>
          ))}
        </div>
      ) : !error && changeId && deployments.length === 0 ? (
        <div className="bg-white border border-slate-200/80 rounded-card shadow-card p-8 text-center">
          <p className="text-sm font-semibold text-slate-700">This pull request has not been deployed yet.</p>
          <p className="mt-1 text-xs text-slate-500">No deployment record is associated with Change {changeId}.</p>
        </div>
      ) : (
        <DeploymentTable deployments={filteredDeployments} />
      )}
    </div>
  );
};
