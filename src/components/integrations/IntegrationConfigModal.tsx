import React, { useState, useEffect } from 'react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { Integration } from '../../types/integration';
import { IntegrationTestResult } from '../../services/integrations.service';

interface IntegrationConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  integration: Integration | null;
  onSave: (id: string, updates: Partial<Integration>) => Promise<void> | void;
  onTest?: (id: string) => Promise<IntegrationTestResult>;
  canEdit?: boolean;
}

export const IntegrationConfigModal: React.FC<IntegrationConfigModalProps> = ({
  isOpen,
  onClose,
  integration,
  onSave,
  onTest,
  canEdit = true,
}) => {
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('main');
  const [installationId, setInstallationId] = useState('');
  const [webhookEnabled, setWebhookEnabled] = useState(true);
  const [endpoint, setEndpoint] = useState('https://api.github.com');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!integration || !isOpen) return;
    setRepo(integration.config.repository || '');
    setBranch(integration.config.branch || 'main');
    setInstallationId(integration.config.installationId || '');
    setWebhookEnabled(integration.config.webhookEnabled ?? true);
    setEndpoint(integration.config.endpoint || 'https://api.github.com');
    setFeedback(null);
  }, [integration, isOpen]);

  if (!integration) return null;

  const handleSave = async () => {
    setFeedback(null);
    try {
      setSaving(true);
      await onSave(integration.id, {
        status: 'CONNECTED',
        config: {
          ...integration.config,
          repository: repo,
          branch,
          ...(installationId.trim() ? { installationId: installationId.trim() } : {}),
          webhookEnabled,
          endpoint,
        },
      });
      onClose();
    } catch (err: unknown) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save integration configuration',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!onTest) return;
    setFeedback(null);
    try {
      setTesting(true);
      const res = await onTest(integration.id);
      setFeedback({
        ok: res.ok !== false && res.connected !== false,
        text:
          res.message ||
          `Connection verified${res.latencyMs !== undefined ? ` (${res.latencyMs}ms)` : ''}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Connection test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`${integration.name} Integration Configuration`}
      description={`Manage connection parameters, authentication tokens, and event subscriptions for ${integration.name}.`}
      maxWidth="lg"
      footer={
        <>
          {onTest && canEdit && (
            <Button variant="outline" onClick={handleTest} loading={testing} disabled={saving}>
              Test Connection
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave} loading={saving} disabled={!canEdit}>
            Save Configuration
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {feedback && (
          <div
            className={`p-2.5 rounded border text-xs ${feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
          >
            {feedback.text}
          </div>
        )}

        {integration.config.endpoint !== undefined && (
          <div>
            <label className="font-semibold text-slate-700 block mb-1">API Endpoint / Host</label>
            <input
              type="text"
              value={endpoint}
              onChange={e => setEndpoint(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 font-mono"
            />
          </div>
        )}

        {integration.config.repository !== undefined && (
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Repository Target</label>
            <input
              type="text"
              value={repo}
              onChange={e => setRepo(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 font-mono"
            />
          </div>
        )}

        {integration.config.branch !== undefined && (
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Default Ingestion Branch</label>
            <input
              type="text"
              value={branch}
              onChange={e => setBranch(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 font-mono"
            />
          </div>
        )}

        {(integration.id === 'int-github' || integration.category === 'VCS') && (
          <div>
            <label className="font-semibold text-slate-700 block mb-1">GitHub App Installation ID (Optional Override)</label>
            <input
              type="text"
              value={installationId}
              onChange={e => setInstallationId(e.target.value)}
              placeholder="e.g. 189798411"
              className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 font-mono"
            />
          </div>
        )}

        <div className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div>
            <span className="font-semibold text-slate-900 block">Real-time Webhook Receiver</span>
            <span className="text-[11px] text-slate-500">
              Receive instant PR commit and deployment events
            </span>
          </div>
          <input
            type="checkbox"
            checked={webhookEnabled}
            onChange={e => setWebhookEnabled(e.target.checked)}
            className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
          />
        </div>

        <div className="text-[11px] font-mono text-slate-400">
          Last synchronization: {integration.lastSyncAt}
        </div>
      </div>
    </Modal>
  );
};
