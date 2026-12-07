import React, { useState, useEffect } from 'react';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { Check, AlertCircle } from 'lucide-react';
import { useSettings } from '../../hooks/useSettings';
import { useAuth } from '../../context/AuthContext';
import { isLiveMode } from '../../utils/dataSource';

export const SecuritySettings: React.FC = () => {
  const { settings, loading, error, refetch, updateSection } = useSettings();
  const { hasRole } = useAuth();
  const canEdit = !isLiveMode() || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [ssoEnabled, setSsoEnabled] = useState(false);
  const [ssoProvider, setSsoProvider] = useState<'OKTA' | 'AZURE_AD' | 'GOOGLE' | 'GENERIC_SAML'>('GENERIC_SAML');
  const [ssoEntrypoint, setSsoEntrypoint] = useState('');
  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState(0);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.security) {
      setSsoEnabled(settings.security.ssoEnabled);
      setSsoProvider(settings.security.ssoProvider);
      setSsoEntrypoint(settings.security.ssoEntrypoint);
      setSessionTimeoutMinutes(settings.security.sessionTimeoutMinutes);
      setMfaRequired(settings.security.mfaRequired);
    }
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaved(false);
    try {
      setSaving(true);
      await updateSection('security', {
        ssoEnabled,
        ssoProvider,
        ssoEntrypoint,
        sessionTimeoutMinutes: Number(sessionTimeoutMinutes),
        mfaRequired,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save security policy');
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
        <h3 className="text-sm font-bold text-slate-900">Security, Authentication &amp; Signoff Gates</h3>
        <p className="text-slate-500 mt-0.5">
          Enforce single sign-on, MFA gates for production access, and session timeouts.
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

      <div className="space-y-4">
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
          <div>
            <span className="font-semibold text-slate-900 block">SAML 2.0 / Corporate SSO Enforcement</span>
            <span className="text-[11px] text-slate-500">Require corporate identity provider for platform access</span>
          </div>
          <input
            type="checkbox"
            checked={ssoEnabled}
            onChange={e => setSsoEnabled(e.target.checked)}
            className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
          />
        </div>

        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between">
          <div>
            <span className="font-semibold text-slate-900 block">Require Multi-Factor Authentication (MFA)</span>
            <span className="text-[11px] text-slate-500">
              Enforce hardware key or TOTP verification for deployment &amp; policy signoffs
            </span>
          </div>
          <input
            type="checkbox"
            checked={mfaRequired}
            onChange={e => setMfaRequired(e.target.checked)}
            className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="font-semibold text-slate-700 block mb-1">SSO Provider</label>
            <select
              value={ssoProvider}
              onChange={e =>
                setSsoProvider(e.target.value as 'OKTA' | 'AZURE_AD' | 'GOOGLE' | 'GENERIC_SAML')
              }
              className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="OKTA">Okta</option>
              <option value="AZURE_AD">Microsoft Entra ID (Azure AD)</option>
              <option value="GOOGLE">Google Workspace</option>
              <option value="GENERIC_SAML">Generic SAML 2.0</option>
            </select>
          </div>

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Session Inactivity Timeout (Minutes)</label>
            <input
              type="number"
              value={sessionTimeoutMinutes}
              onChange={e => setSessionTimeoutMinutes(Number(e.target.value))}
              className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 font-mono"
            />
          </div>
        </div>

        <div>
          <label className="font-semibold text-slate-700 block mb-1">SSO Entrypoint URL</label>
          <input
            type="text"
            value={ssoEntrypoint}
            onChange={e => setSsoEntrypoint(e.target.value)}
            className="w-full bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 font-mono"
          />
        </div>
      </div>

      <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
        <Button variant="primary" size="sm" type="submit" loading={saving} disabled={!canEdit}>
          Save Security Policy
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
