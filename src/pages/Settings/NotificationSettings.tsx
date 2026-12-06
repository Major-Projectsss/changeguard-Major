import React, { useState, useEffect } from 'react';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { Check, AlertCircle } from 'lucide-react';
import { useSettings } from '../../hooks/useSettings';
import { useAuth } from '../../context/AuthContext';
import { isLiveMode } from '../../utils/dataSource';

export const NotificationSettings: React.FC = () => {
  const { settings, loading, error, refetch, updateSection } = useSettings();
  const { hasRole } = useAuth();
  const canEdit = !isLiveMode() || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [slackAlertChannel, setSlackAlertChannel] = useState('#changeguard-war-room');
  const [slackWebhookUrl, setSlackWebhookUrl] = useState('');
  const [emailAlertsEnabled, setEmailAlertsEnabled] = useState(true);
  const [notifyOnSev1, setNotifyOnSev1] = useState(true);
  const [notifyOnSev2, setNotifyOnSev2] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.notifications) {
      setSlackAlertChannel(settings.notifications.slackAlertChannel);
      setSlackWebhookUrl(settings.notifications.slackWebhookUrl || '');
      setEmailAlertsEnabled(settings.notifications.emailAlertsEnabled);
      setNotifyOnSev1(settings.notifications.notifyOnSev1);
      setNotifyOnSev2(settings.notifications.notifyOnSev2);
    }
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaved(false);
    try {
      setSaving(true);
      await updateSection('notifications', {
        slackAlertChannel,
        slackWebhookUrl: slackWebhookUrl || undefined,
        emailAlertsEnabled,
        notifyOnSev1,
        notifyOnSev2,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save notification settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 max-w-2xl">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6 text-xs max-w-2xl">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Alert Dispatch &amp; Notification Rules</h3>
        <p className="text-slate-500 mt-0.5">
          Control which deployment safety events trigger in-app notifications, webhooks, and Slack alerts.
        </p>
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

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="font-semibold text-slate-700 block mb-1">Slack Alert Channel</label>
          <input
            type="text"
            value={slackAlertChannel}
            onChange={e => setSlackAlertChannel(e.target.value)}
            className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900 font-mono"
          />
        </div>
        <div>
          <label className="font-semibold text-slate-700 block mb-1">Slack Webhook URL</label>
          <input
            type="text"
            value={slackWebhookUrl}
            onChange={e => setSlackWebhookUrl(e.target.value)}
            placeholder="https://hooks.slack.com/services/..."
            className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900 font-mono"
          />
        </div>
      </div>

      <div className="space-y-3">
        <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-lg flex items-center justify-between gap-4">
          <div>
            <span className="font-semibold text-slate-900 block">Email Digests &amp; Incident Summaries</span>
            <span className="text-[11px] text-slate-500">Send postmortem summaries and blocked change notices via email.</span>
          </div>
          <input
            type="checkbox"
            checked={emailAlertsEnabled}
            onChange={e => setEmailAlertsEnabled(e.target.checked)}
            className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500 shrink-0"
          />
        </div>

        <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-lg flex items-center justify-between gap-4">
          <div>
            <span className="font-semibold text-slate-900 block">Production SEV-1 Incident Alerts</span>
            <span className="text-[11px] text-slate-500">Dispatch immediate alerts for critical outage or rollback events.</span>
          </div>
          <input
            type="checkbox"
            checked={notifyOnSev1}
            onChange={e => setNotifyOnSev1(e.target.checked)}
            className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500 shrink-0"
          />
        </div>

        <div className="p-3.5 bg-slate-50/70 border border-slate-200 rounded-lg flex items-center justify-between gap-4">
          <div>
            <span className="font-semibold text-slate-900 block">Production SEV-2 Canary Anomaly Alerts</span>
            <span className="text-[11px] text-slate-500">Notify when canary telemetry thresholds pause a staged rollout.</span>
          </div>
          <input
            type="checkbox"
            checked={notifyOnSev2}
            onChange={e => setNotifyOnSev2(e.target.checked)}
            className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500 shrink-0"
          />
        </div>
      </div>

      <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
        <Button variant="primary" size="sm" type="submit" loading={saving} disabled={!canEdit}>
          Save Notification Preferences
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
