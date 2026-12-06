export interface GraphNodeData {
  id: string;
  label: string;
  sublabel: string;
  type: 'SERVICE' | 'DATABASE' | 'QUEUE' | 'API_GATEWAY' | 'CACHE' | 'THIRD_PARTY';
  status: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL';
  risk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  riskScore: number;
  owner: string;
  tier: string;
  dependencies: string[];
  dependents: string[];
  telemetrySummary: string;
  incidents: number;
  x: number;
  y: number;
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