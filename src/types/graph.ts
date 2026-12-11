export interface GraphNodeData {
  id: string;
  label: string;
  sublabel: string;
  type: 'SERVICE' | 'DATABASE' | 'QUEUE' | 'API_GATEWAY' | 'CACHE' | 'THIRD_PARTY' | 'PULL_REQUEST' | 'FILE' | 'DEPLOYMENT' | 'INCIDENT';
  status: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN';
  risk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';
  riskScore?: number;
  owner: string;
  tier: string;
  dependencies: string[];
  dependents: string[];
  telemetrySummary: string;
  incidents: number;
  x: number;
  y: number;
  url?: string;
  repository?: string;
  author?: string;
  number?: number;
  changeId?: string;
  filePath?: string;
  entityStatus?: string;
}

export interface GraphEdgeData {
  id: string;
  source: string;
  target: string;
  label?: string;
  protocol: string;
  trafficVolume?: string;
  isHighRiskPath?: boolean;
}
