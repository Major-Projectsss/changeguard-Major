import React from 'react';
import { Server, AlertCircle } from 'lucide-react';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { useSettings } from '../../hooks/useSettings';

export const EnvironmentSettings: React.FC = () => {
  const { settings, loading, error, refetch } = useSettings();
  const envs = settings?.environments || [];

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6 text-xs">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Configured Kubernetes Environments</h3>
        <p className="text-slate-500 mt-0.5">
          Manage cluster bindings, policy mappings, and canary ingress gateways for each target tier.
        </p>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{error.message}</span>
          </div>
          <Button variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      <div className="space-y-4">
        {envs.length === 0 && !error ? (
          <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
            No Kubernetes environments configured for this organization.
          </div>
        ) : (
          envs.map(env => (
          <div
            key={`${env.type}-${env.name}`}
            className="p-4 bg-slate-50/70 border border-slate-200 rounded-lg space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900 text-sm">{env.name}</span>
                <span className="px-2 py-0.2 rounded-full font-mono text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                  {env.type}
                </span>
                {env.isProduction && (
                  <span className="px-2 py-0.2 rounded-full font-mono text-[10px] bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                    PROTECTED
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-600 font-mono text-[11px]">
              <div className="flex items-center gap-2">
                <Server size={13} className="text-slate-400" />
                <span>
                  Cluster: <strong className="text-slate-900">{env.clusterUrl}</strong>
                </span>
              </div>
            </div>
          </div>
          ))
        )}
      </div>
    </div>
  );
};
