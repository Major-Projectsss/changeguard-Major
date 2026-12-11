import { GraphEdgeData, GraphNodeData } from '../types/graph';
import { apiClient } from './apiClient';

export interface BackendImpactGraphNode {
  id: string;
  name: string;
  type: 'SERVICE' | 'DATABASE' | 'QUEUE' | 'API_GATEWAY' | 'CACHE' | 'THIRD_PARTY' | 'PULL_REQUEST' | 'FILE' | 'DEPLOYMENT' | 'INCIDENT';
  tier: 'TIER_1' | 'TIER_2' | 'TIER_3' | 'UNKNOWN';
  health: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN';
  currentErrorRate: string;
  blastRadiusScore: number | null;
  environment: string;
  ownerTeam?: string;
  url?: string;
  repository?: string;
  number?: number;
  status?: string;
  author?: string;
  riskScore?: number;
  changeId?: string;
  serviceId?: string;
  filePath?: string;
}

export interface BackendImpactGraphEdge {
  id: string;
  source: string;
  target: string;
  type: 'SERVICE' | 'DATABASE' | 'QUEUE' | 'API_GATEWAY' | 'CACHE' | 'THIRD_PARTY' | 'PULL_REQUEST' | 'FILE' | 'DEPLOYMENT' | 'INCIDENT';
  protocol: string;
}

export interface ImpactGraphMetrics {
  totalServices: number;
  tier1Services: number;
  criticalDatabases: number;
  healthyPercentage: number | null;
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

function scoreToRiskLevel(score: number | null): 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | 'UNKNOWN' {
  if (score === null) return 'UNKNOWN';
  if (score >= 85) return 'CRITICAL';
  if (score >= 65) return 'HIGH';
  if (score >= 35) return 'MEDIUM';
  return 'LOW';
}

function layoutAndTransformGraph(response: BackendImpactGraphResponse): ImpactGraphData {
  const nodeNameById = new Map(response.nodes.map(n => [n.id, n.name]));
  const layerCounts: Record<string, number> = { pullRequest: 0, mid: 0, bottom: 0 };

  const nodes: GraphNodeData[] = response.nodes.map(node => {
    let x: number;
    let y: number;

    if (node.type === 'PULL_REQUEST') {
      const idx = layerCounts.pullRequest++;
      x = 80 + (idx % 4) * 190;
      y = 60 + Math.floor(idx / 4) * 120;
    } else if (node.type === 'SERVICE' || node.type === 'API_GATEWAY') {
      const idx = layerCounts.mid++;
      x = 80 + (idx % 4) * 190;
      y = 220 + Math.floor(idx / 4) * 130;
    } else {
      const idx = layerCounts.bottom++;
      x = 80 + (idx % 4) * 190;
      y = 420 + Math.floor(idx / 4) * 130;
    }

    const outgoing = response.edges
      .filter(e => e.source === node.id)
      .map(e => nodeNameById.get(e.target) || e.target);
    const incoming = response.edges
      .filter(e => e.target === node.id)
      .map(e => nodeNameById.get(e.source) || e.source);

    const risk = scoreToRiskLevel(node.riskScore ?? node.blastRadiusScore);

    return {
      id: node.id,
      label: node.name,
      sublabel: node.type === 'PULL_REQUEST'
        ? `${node.repository || 'Repository unavailable'} #${node.number ?? ''} · ${node.status || 'status unavailable'}`
        : node.type === 'FILE'
          ? `${node.repository || 'Repository unavailable'} · changed file`
          : node.type === 'DEPLOYMENT' || node.type === 'INCIDENT'
            ? `${node.environment} · ${node.status || 'status unavailable'}`
            : `${node.environment} | Error ${node.currentErrorRate}`,
      type: node.type,
      status: node.health,
      risk,
      riskScore: node.riskScore ?? node.blastRadiusScore ?? undefined,
      owner: node.ownerTeam || 'Unassigned',
      tier: node.tier.replace('_', ' '),
      dependencies: outgoing,
      dependents: incoming,
      telemetrySummary: `Error rate ${node.currentErrorRate}`,
      incidents: response.edges.filter(edge => edge.type === 'INCIDENT' && (edge.source === node.id || edge.target === node.id)).length,
      x,
      y,
      url: node.url,
      repository: node.repository,
      author: node.author,
      number: node.number,
      changeId: node.changeId,
      filePath: node.filePath,
      entityStatus: node.status,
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
  async getImpactGraph(serviceId?: string, changeId?: string): Promise<ImpactGraphData> {
    const endpoint = serviceId ? `/impact-graph/${encodeURIComponent(serviceId)}` : '/impact-graph';
    const response = await apiClient.get<BackendImpactGraphResponse>(endpoint, { params: { changeId } });
    return layoutAndTransformGraph(response);
  }
}

export const impactGraphService = new ImpactGraphService();
