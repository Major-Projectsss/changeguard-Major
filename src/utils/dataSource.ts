
export type DataSourceMode = 'live';

export function getDataSourceMode(): DataSourceMode {
  return 'live';
}

export function setDataSourceMode(_mode: DataSourceMode): void {
  window.dispatchEvent(
    new CustomEvent('cg:data-source-change', {
      detail: { mode: 'live' },
    })
  );
}

export function isLiveMode(): boolean {
  return true;
}

export function isDemoMode(): boolean {
  return false;
}
