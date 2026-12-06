import React, { useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { useIntegrations } from '../../hooks/useIntegrations';
import { useAuth } from '../../context/AuthContext';
import { IntegrationCard } from '../../components/integrations/IntegrationCard';
import { IntegrationConfigModal } from '../../components/integrations/IntegrationConfigModal';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { Integration } from '../../types/integration';
import { isLiveMode } from '../../utils/dataSource';

export const IntegrationsPage: React.FC = () => {
  const { integrations, loading, error, refetch, updateIntegration, testIntegration } = useIntegrations();
  const { hasRole } = useAuth();
  const isLive = isLiveMode();
  const canEdit = !isLive || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null);
  const [isConfigOpen, setIsConfigOpen] = useState(false);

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
              {isLive ? 'Live API' : 'Demo Mode'}
            </strong>
          </span>
          <span className="text-xs font-mono text-slate-500 px-3 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
            Active Connectors:{' '}
            <strong className="text-brand-600 font-bold">
              {integrations.filter(i => i.status === 'CONNECTED').length} / {integrations.length}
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
          {integrations.map(integration => (
            <IntegrationCard
              key={integration.id}
              integration={integration}
              onConfigure={handleConfigure}
            />
          ))}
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
