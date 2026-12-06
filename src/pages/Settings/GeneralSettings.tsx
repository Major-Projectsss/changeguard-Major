import React, { useState, useEffect } from 'react';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { Check, AlertCircle } from 'lucide-react';
import { useSettings } from '../../hooks/useSettings';
import { useAuth } from '../../context/AuthContext';
import { isLiveMode } from '../../utils/dataSource';

export const GeneralSettings: React.FC = () => {
  const { settings, loading, error, refetch, updateSection } = useSettings();
  const { hasRole } = useAuth();
  const canEdit = !isLiveMode() || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [orgName, setOrgName] = useState('');
  const [defaultEnv, setDefaultEnv] = useState('PRODUCTION');
  const [riskScoreThreshold, setRiskScoreThreshold] = useState(75);
  const [slackChannel, setSlackChannel] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.general) {
      setOrgName(settings.general.orgName);
      setDefaultEnv(settings.general.defaultEnvironment);
      setRiskScoreThreshold(settings.general.riskScoreThreshold);
      setSlackChannel(settings.general.slackChannel);
    }
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaved(false);
    try {
      setSaving(true);
      await updateSection('general', {
        orgName,
        defaultEnvironment: defaultEnv,
        riskScoreThreshold: Number(riskScoreThreshold),
        slackChannel,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save general settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 max-w-2xl">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6 text-xs max-w-2xl">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Organization &amp; Workspace Settings</h3>
        <p className="text-slate-500 mt-0.5">Manage workspace identity, risk gates, and default presentation.</p>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-center justify-between text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{error.message}</span>
          </div>
          <Button type="button" variant="secondary" size="xs" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      )}

      {saveError && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">{saveError}</div>
      )}

      <div className="space-y-4">
        <div>
          <label className="font-semibold text-slate-700 block mb-1">Organization Name</label>
          <input
            type="text"
            value={orgName}
            onChange={e => setOrgName(e.target.value)}
            className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900"
          />
        </div>

        <div>
          <label className="font-semibold text-slate-700 block mb-1">Default Production Environment</label>
          <select
            value={defaultEnv}
            onChange={e => setDefaultEnv(e.target.value)}
            className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900"
          >
            <option value="PRODUCTION">Production (Primary Cluster)</option>
            <option value="STAGING">Staging</option>
            <option value="DEVELOPMENT">Development</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Risk Score Alert Threshold</label>
            <input
              type="number"
              min={0}
              max={100}
              value={riskScoreThreshold}
              onChange={e => setRiskScoreThreshold(Number(e.target.value))}
              className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900 font-mono"
            />
          </div>

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Default Slack Channel</label>
            <input
              type="text"
              value={slackChannel}
              onChange={e => setSlackChannel(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900 font-mono"
            />
          </div>
        </div>

        <div>
          <label className="font-semibold text-slate-700 block mb-1">Application Theme</label>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
            <div>
              <span className="font-medium text-slate-900 block">Enterprise Light Interface</span>
              <span className="text-[11px] text-slate-500">
                Optimized for technical readability, high contrast, and engineering precision.
              </span>
            </div>
            <span className="px-2 py-1 bg-white border border-slate-300 rounded text-[11px] font-mono font-semibold text-slate-700 shadow-2xs">
              Light Mode Only
            </span>
          </div>
        </div>
      </div>

      <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
        <Button variant="primary" size="sm" type="submit" loading={saving} disabled={!canEdit}>
          Save Changes
        </Button>
        {saved && (
          <span className="text-emerald-700 font-medium flex items-center gap-1">
            <Check size={14} /> Saved successfully
          </span>
        )}
      </div>
    </form>
  );
};
