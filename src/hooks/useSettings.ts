import { useState, useEffect, useCallback } from 'react';
import {
  settingsService,
  OrgSettings,
  SettingsSection,
} from '../services/settings.service';
import { isLiveMode } from '../utils/dataSource';

export function useSettings() {
  const [settings, setSettings] = useState<OrgSettings | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await settingsService.getSettings();
      setSettings(data);
    } catch (err: unknown) {
      console.error('[useSettings] Failed to load settings:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      if (isLiveMode()) {
        setSettings(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings();

    const handleModeChange = () => {
      fetchSettings();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchSettings]);

  const updateSection = useCallback(
    async <K extends SettingsSection>(
      section: K,
      payload: Partial<OrgSettings[K]> | OrgSettings[K]
    ): Promise<OrgSettings> => {
      const updated = await settingsService.updateSection(section, payload);
      setSettings(updated);
      return updated;
    },
    []
  );

  return {
    settings,
    loading,
    error,
    refetch: fetchSettings,
    updateSection,
  };
}
