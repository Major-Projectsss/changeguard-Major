export type DataSourceMode = 'live' | 'demo';

const STORAGE_KEY = 'cg_data_source';

export function getDataSourceMode(): DataSourceMode {
  // 1. Check localStorage override first
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'live' || saved === 'demo') {
      return saved;
    }
  }

  // 2. Check environment variable VITE_DATA_SOURCE
  try {
    if (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_DATA_SOURCE) {
      const envMode = (import.meta as any).env.VITE_DATA_SOURCE.toLowerCase();
      if (envMode === 'demo') return 'demo';
      if (envMode === 'live') return 'live';
    }
  } catch {
    // import.meta not available
  }

  // 3. Default to live mode per Phase 1 instructions
  return 'live';
}

export function setDataSourceMode(mode: DataSourceMode): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, mode);
    window.dispatchEvent(new CustomEvent('cg:data-source-change', { detail: { mode } }));
  }
}

export function isLiveMode(): boolean {
  return getDataSourceMode() === 'live';
}

export function isDemoMode(): boolean {
  return getDataSourceMode() === 'demo';
}
