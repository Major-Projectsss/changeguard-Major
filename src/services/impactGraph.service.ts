import { GraphEdgeData, GraphNodeData } from '../types/graph';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';
import { getSimulationDemoImpactGraph } from '../demo/impactGraphDemo';

export interface BackendImpactGraphNode {
  id: string;
  name: string;
  type: 'SERVICE' | 'DATABASE' | 'QUEUE' | 'API_GATEWAY' | 'CACHE' | 'THIRD_PARTY';
  tier: 'TIER_1' | 'TIER_2' | 'TIER_3';
  health: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL';
  currentErrorRate: string;
  blastRadiusScore: number;
  environment: string;
  ownerTeam?: string;
}

export interface BackendImpactGraphEdge {
  id: string;
  source: string;
  target: string;
  type: 'SERVICE' | 'DATABASE' | 'QUEUE' | 'API_GATEWAY' | 'CACHE' | 'THIRD_PARTY';
  protocol: string;
}

export interface ImpactGraphMetrics {
  totalServices: number;
  tier1Services: number;
  criticalDatabases: number;
  healthyPercentage: number;
}

export interface BackendImpactGraphResponse {
  nodes: BackendImpactGraphNode[];
  edges: BackendImpactGraphEdge[];
  metrics: ImpactGraphMetrics;
}

export interface ImpactGraphData {
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  metrics: ImpactGraphMetrics;
}

export const EMPTY_IMPACT_GRAPH: ImpactGraphData = {
  nodes: [],
  edges: [],
  metrics: {
    totalServices: 0,
    tier1Services: 0,
    criticalDatabases: 0,
    healthyPercentage: 0,
  },
};

function scoreToRiskLevel(score: number): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' {
  if (score >= 85) return 'CRITICAL';
  if (score >= 65) return 'HIGH';
  if (score >= 35) return 'MEDIUM';
  return 'LOW';
}

function layoutAndTransformGraph(response: BackendImpactGraphResponse): ImpactGraphData {
  const nodeNameById = new Map(response.nodes.map(n => [n.id, n.name]));
  const layerCounts: Record<string, number> = { top: 0, mid: 0, bottom: 0 };

  const nodes: GraphNodeData[] = response.nodes.map(node => {
    let x: number;
    let y: number;

    if (node.type === 'API_GATEWAY') {
      const idx = layerCounts.top++;
      x = 120 + idx * 200;
      y = 60;
    } else if (node.type === 'SERVICE') {
      const idx = layerCounts.mid++;
      x = 80 + (idx % 4) * 190;
      y = 190 + Math.floor(idx / 4) * 140;
    } else {
      const idx = layerCounts.bottom++;
      x = 80 + (idx % 4) * 190;
      y = 440 + Math.floor(idx / 4) * 110;
    }

    const outgoing = response.edges
      .filter(e => e.source === node.id)
      .map(e => nodeNameById.get(e.target) || e.target);
    const incoming = response.edges
      .filter(e => e.target === node.id)
      .map(e => nodeNameById.get(e.source) || e.source);

    const risk = scoreToRiskLevel(node.blastRadiusScore);

    return {
      id: node.id,
      label: node.name,
      sublabel: `${node.environment} | Error ${node.currentErrorRate}`,
      type: node.type,
      status: node.health,
      risk,
      riskScore: node.blastRadiusScore,
      owner: node.ownerTeam || 'Unassigned',
      tier: node.tier.replace('_', ' '),
      dependencies: outgoing,
      dependents: incoming,
      telemetrySummary: `Error rate ${node.currentErrorRate}`,
      incidents: node.health === 'CRITICAL' || node.health === 'DEGRADED' ? 1 : 0,
      x,
      y,
    };
  });

  const riskById = new Map(nodes.map(n => [n.id, n.risk]));

  const edges: GraphEdgeData[] = response.edges.map(edge => {
    const srcRisk = riskById.get(edge.source);
    const dstRisk = riskById.get(edge.target);
    const isHighRiskPath =
      srcRisk === 'HIGH' || srcRisk === 'CRITICAL' || dstRisk === 'HIGH' || dstRisk === 'CRITICAL';

    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      protocol: edge.protocol,
      isHighRiskPath,
    };
  });

  return {
    nodes,
    edges,
    metrics: response.metrics,
  };
}

class ImpactGraphService {
  async getImpactGraph(serviceId?: string): Promise<ImpactGraphData> {
    if (isLiveMode()) {
      const endpoint = serviceId
        ? `/impact-graph/${encodeURIComponent(serviceId)}`
        : '/impact-graph';
      const response = await apiClient.get<BackendImpactGraphResponse>(endpoint);
      return layoutAndTransformGraph(response);
    }

    return Promise.resolve(getSimulationDemoImpactGraph(serviceId));
  }
}

export const impactGraphService = new ImpactGraphService();