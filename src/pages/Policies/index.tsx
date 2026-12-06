import React, { useState } from 'react';
import { Plus, AlertCircle, RefreshCw, History } from 'lucide-react';
import { usePolicies } from '../../hooks/usePolicies';
import { useAuth } from '../../context/AuthContext';
import { PolicyCard } from '../../components/policies/PolicyCard';
import { PolicyEditorModal } from '../../components/policies/PolicyEditorModal';
import { Modal } from '../../components/common/Modal';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { Policy } from '../../types/policy';
import { PolicyVersion } from '../../services/policies.service';
import { isLiveMode } from '../../utils/dataSource';

export const PoliciesPage: React.FC = () => {
  const { policies, loading, error, refetch, createPolicy, updatePolicy, getVersions } = usePolicies();
  const { user, hasRole } = useAuth();
  const isLive = isLiveMode();
  const canEdit = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [selectedPolicy, setSelectedPolicy] = useState<Policy | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);

  const [versionPolicy, setVersionPolicy] = useState<Policy | null>(null);
  const [versions, setVersions] = useState<PolicyVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);

  const handleEdit = (policy: Policy) => {
    setSelectedPolicy(policy);
    setIsEditorOpen(true);
  };

  const handleCreateNew = () => {
    setSelectedPolicy(null);
    setIsEditorOpen(true);
  };

  const handleSave = async (policyData: Partial<Policy>) => {
    if (selectedPolicy) {
      await updatePolicy(selectedPolicy.id, policyData);
    } else {
      await createPolicy({
        name: policyData.name || 'Custom Safety Policy',
        description: policyData.description,
        environment: policyData.environment,
        tierScope: policyData.tierScope,
        rules: policyData.rules || [],
      });
    }
  };

  const handleViewVersions = async (policy: Policy) => {
    setVersionPolicy(policy);
    setVersions([]);
    try {
      setVersionsLoading(true);
      const list = await getVersions(policy.id);
      setVersions(list || []);
    } finally {
      setVersionsLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Release Policies &amp; Guardrails</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Define automated risk thresholds, mandatory canary stages, and autonomous rollback triggers.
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
            variant="primary"
            size="sm"
            icon={<Plus size={14} />}
            onClick={handleCreateNew}
            disabled={!canEdit}
            title={
              canEdit
                ? 'Create release policy'
                : `Role ${user?.role} cannot modify policies (requires ADMIN or PLATFORM_ENGINEER)`
            }
          >
            Create Policy
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-start justify-between gap-3 text-rose-800 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load release policies from backend API</p>
              <p className="mt-0.5 text-rose-700">{error.message}</p>
            </div>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {/* Policies Grid / Loading Skeleton */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {[1, 2].map(i => (
            <div key={i} className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-4">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-4 w-3/4" />
              <div className="space-y-2 pt-2">
                <Skeleton className="h-10 w-full rounded-lg" />
                <Skeleton className="h-10 w-full rounded-lg" />
                <Skeleton className="h-10 w-full rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {policies.map(policy => (
            <PolicyCard
              key={policy.id}
              policy={policy}
              onEdit={handleEdit}
              onViewVersions={handleViewVersions}
              canEdit={canEdit}
            />
          ))}
        </div>
      )}

      {/* Policy Editor Modal */}
      <PolicyEditorModal
        isOpen={isEditorOpen}
        onClose={() => setIsEditorOpen(false)}
        policy={selectedPolicy}
        onSave={handleSave}
      />

      {/* Policy Versions History Modal */}
      <Modal
        isOpen={!!versionPolicy}
        onClose={() => setVersionPolicy(null)}
        title={versionPolicy ? `Revision History: ${versionPolicy.name}` : 'Revision History'}
        description="Audit history of policy rule and threshold revisions."
        maxWidth="lg"
        footer={
          <Button variant="secondary" onClick={() => setVersionPolicy(null)}>
            Close
          </Button>
        }
      >
        {versionsLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full rounded-lg" />
            <Skeleton className="h-12 w-full rounded-lg" />
          </div>
        ) : versions.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500">
            <History size={24} className="mx-auto mb-2 text-slate-300" />
            No revision snapshots recorded yet for this policy.
          </div>
        ) : (
          <div className="space-y-2 text-xs">
            {versions.map(v => (
              <div
                key={v.id}
                className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-start justify-between gap-3"
              >
                <div>
                  <span className="font-mono font-bold text-slate-900">v{v.version}</span>
                  <p className="text-slate-700 mt-0.5">{v.summary}</p>
                </div>
                <div className="text-right font-mono text-[10px] text-slate-500 shrink-0">
                  <div>{v.changedBy}</div>
                  <div>{v.changedAt}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
};
