import React, { useState, useEffect } from 'react';
import { Button } from '../../components/common/Button';
import { Skeleton } from '../../components/common/Skeleton';
import { Check, Shield, AlertCircle } from 'lucide-react';
import { useSettings } from '../../hooks/useSettings';
import { useAuth } from '../../context/AuthContext';
import { isLiveMode } from '../../utils/dataSource';

export const AiSettings: React.FC = () => {
  const { settings, loading, error, refetch, updateSection } = useSettings();
  const { hasRole } = useAuth();
  const canEdit = !isLiveMode() || hasRole(['ADMIN', 'PLATFORM_ENGINEER']);

  const [provider, setProvider] = useState<'ANTHROPIC' | 'OPENAI' | 'MOCK'>('ANTHROPIC');
  const [model, setModel] = useState('claude-3-5-sonnet-latest');
  const [temperature, setTemperature] = useState(0.2);
  const [riskCalibrationAutoTune, setRiskCalibrationAutoTune] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (settings?.ai) {
      setProvider(settings.ai.provider);
      setModel(settings.ai.model);
      setTemperature(settings.ai.temperature);
      setRiskCalibrationAutoTune(settings.ai.riskCalibrationAutoTune);
    }
  }, [settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaved(false);
    try {
      setSaving(true);
      await updateSection('ai', {
        provider,
        model,
        temperature: Number(temperature),
        riskCalibrationAutoTune,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save AI configuration');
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
        <h3 className="text-sm font-bold text-slate-900">ChangeGuard Risk Engine &amp; ML Calibration</h3>
        <p className="text-slate-500 mt-0.5">
          Configure deterministic risk scoring heuristics, model backends, and historical similarity calibration.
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
            <span className="font-semibold text-slate-900 block">Automatic Risk Calibration Loop</span>
            <span className="text-[11px] text-slate-500">
              Automatically calibrate risk factor weights from canary rollback and incident outcomes
            </span>
          </div>
          <input
            type="checkbox"
            checked={riskCalibrationAutoTune}
            onChange={e => setRiskCalibrationAutoTune(e.target.checked)}
            className="w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="font-semibold text-slate-700 block mb-1">Inference Engine Provider</label>
            <select
              value={provider}
              onChange={e => setProvider(e.target.value as 'ANTHROPIC' | 'OPENAI' | 'MOCK')}
              className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900"
            >
              <option value="ANTHROPIC">Anthropic (Enterprise Isolated)</option>
              <option value="OPENAI">OpenAI (Dedicated VPC)</option>
              <option value="MOCK">Deterministic Local Heuristics</option>
            </select>
          </div>

          <div>
            <label className="font-semibold text-slate-700 block mb-1">Model Identifier</label>
            <input
              type="text"
              value={model}
              onChange={e => setModel(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900 font-mono"
            />
          </div>
        </div>

        <div>
          <label className="font-semibold text-slate-700 block mb-1">Reasoning Temperature</label>
          <input
            type="number"
            step="0.1"
            min={0}
            max={1}
            value={temperature}
            onChange={e => setTemperature(Number(e.target.value))}
            className="w-40 bg-white border border-slate-300 rounded-input px-3 py-2 text-xs text-slate-900 font-mono"
          />
        </div>

        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between text-emerald-900">
          <div className="flex items-center gap-2">
            <Shield size={16} className="text-emerald-700 shrink-0" />
            <div>
              <span className="font-semibold block">Strict Enterprise Data Isolation</span>
              <span className="text-[11px] text-emerald-800">
                Proprietary code and diffs are never stored or shared with external model trainers.
              </span>
            </div>
          </div>
          <span className="px-2 py-0.5 bg-emerald-100 rounded text-[10px] font-mono font-bold">
            ZERO RETENTION
          </span>
        </div>
      </div>

      <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
        <Button variant="primary" size="sm" type="submit" loading={saving} disabled={!canEdit}>
          Save Engine Configuration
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
