import React, { useState, useMemo } from 'react';
import { AlertCircle, Plus, RefreshCw, X } from 'lucide-react';
import { useIncidents } from '../../hooks/useIncidents';
import { useAuth } from '../../context/AuthContext';
import { IncidentTable } from '../../components/incidents/IncidentTable';
import { Tabs } from '../../components/common/Tabs';
import { SearchInput } from '../../components/common/SearchInput';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { IncidentSeverity } from '../../types/incident';
import { isLiveMode } from '../../utils/dataSource';

export const IncidentsPage: React.FC = () => {
  const { incidents, loading, error, refetch, createIncident } = useIncidents();
  const { user, hasRole } = useAuth();
  const isLive = isLiveMode();
  const canMutate = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER', 'SRE']);

  const [activeTab, setActiveTab] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity>('SEV-2');
  const [affectedService, setAffectedService] = useState('Checkout API');
  const [rcaSummary, setRcaSummary] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const tabs = [
    { id: 'all', label: 'All Incidents', count: incidents.length },
    {
      id: 'active',
      label: 'Active & Mitigating',
      count: incidents.filter(
        i => i.status === 'INVESTIGATING' || i.status === 'TRIGGERED' || i.status === 'MITIGATING'
      ).length,
    },
    {
      id: 'deployment_related',
      label: 'Deployment Triggered',
      count: incidents.filter(i => !!i.relatedDeploymentId).length,
    },
    {
      id: 'resolved',
      label: 'Resolved & Postmortems',
      count: incidents.filter(i => i.status === 'RESOLVED' || i.status === 'CONTAINED').length,
    },
  ];

  const filteredIncidents = useMemo(() => {
    return incidents.filter(inc => {
      if (
        activeTab === 'active' &&
        !(inc.status === 'INVESTIGATING' || inc.status === 'TRIGGERED' || inc.status === 'MITIGATING')
      ) {
        return false;
      }
      if (activeTab === 'deployment_related' && !inc.relatedDeploymentId) return false;
      if (activeTab === 'resolved' && !(inc.status === 'RESOLVED' || inc.status === 'CONTAINED')) {
        return false;
      }

      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const matchesCode = inc.code.toLowerCase().includes(q);
        const matchesTitle = inc.title.toLowerCase().includes(q);
        const matchesService = inc.affectedServices.some(s => s.toLowerCase().includes(q));
        if (!matchesCode && !matchesTitle && !matchesService) return false;
      }

      return true;
    });
  }, [incidents, activeTab, searchQuery]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreateError(null);
    try {
      setCreating(true);
      await createIncident({
        title: title.trim(),
        severity,
        affectedServices: affectedService
          .split(',')
          .map(s => s.trim())
          .filter(Boolean),
        rca_summary: rcaSummary.trim() || undefined,
      });
      setTitle('');
      setRcaSummary('');
      setShowCreateForm(false);
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create incident');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Incidents &amp; Containment</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Real-time incident response, blast radius telemetry, and automated rollback history.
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
            >
              Refresh
            </Button>
          )}
          <Button
            variant="primary"
            size="xs"
            disabled={!canMutate}
            onClick={() => setShowCreateForm(prev => !prev)}
            icon={<Plus size={12} />}
            title={
              canMutate
                ? 'Declare new incident'
                : `Role ${user?.role} cannot create incidents (requires ADMIN, PLATFORM_ENGINEER, or SRE)`
            }
          >
            Declare Incident
          </Button>
        </div>
      </div>

      {/* Create Incident Form */}
      {showCreateForm && (
        <form
          onSubmit={handleCreate}
          className="bg-white border border-slate-200 rounded-card p-5 shadow-card space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">Declare Production Incident</h3>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X size={16} />
            </button>
          </div>

          {createError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-700">
              {createError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Incident Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="e.g., Elevated 504 latency on Checkout API canary"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Severity</label>
              <select
                value={severity}
                onChange={e => setSeverity(e.target.value as IncidentSeverity)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                <option value="SEV-1">SEV-1 (Critical)</option>
                <option value="SEV-2">SEV-2 (High)</option>
                <option value="SEV-3">SEV-3 (Medium)</option>
                <option value="SEV-4">SEV-4 (Low)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Affected Services</label>
              <input
                type="text"
                value={affectedService}
                onChange={e => setAffectedService(e.target.value)}
                placeholder="Checkout API, PostgreSQL Primary"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Initial RCA Summary (optional)</label>
              <input
                type="text"
                value={rcaSummary}
                onChange={e => setRcaSummary(e.target.value)}
                placeholder="Initial diagnostic summary..."
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="xs" onClick={() => setShowCreateForm(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="xs" loading={creating}>
              Create Incident
            </Button>
          </div>
        </form>
      )}

      {/* Error state */}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load incidents from backend API</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <Tabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />
        <div className="w-full md:w-64">
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search INC code, title, or service..."
          />
        </div>
      </div>

      {/* Incidents Table / Loading Skeleton */}
      {loading ? (
        <div className="bg-white border border-slate-200/80 rounded-card shadow-card p-4 space-y-3">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="flex items-center gap-4 py-3 border-b border-slate-100 last:border-0">
              <Skeleton className="h-5 w-20 rounded" />
              <div className="space-y-1.5 flex-1">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
              <Skeleton className="h-5 w-24 rounded" />
            </div>
          ))}
        </div>
      ) : (
        <IncidentTable incidents={filteredIncidents} />
      )}
    </div>
  );
};
