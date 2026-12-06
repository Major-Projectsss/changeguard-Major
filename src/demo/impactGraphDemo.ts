import { GraphEdgeData, GraphNodeData } from '../types/graph';
import { mockGraphEdges, mockGraphNodes } from '../data/mockGraph';
import type { ImpactGraphData, ImpactGraphMetrics } from '../services/impactGraph.service';

function computeDemoMetrics(nodes: GraphNodeData[]): ImpactGraphMetrics {
  const serviceNodes = nodes.filter(n => n.type === 'SERVICE' || n.type === 'API_GATEWAY');
  const totalServices = serviceNodes.length;
  const tier1Services = serviceNodes.filter(n => n.tier.toUpperCase().includes('1')).length;
  const criticalDatabases = nodes.filter(n => n.type === 'DATABASE').length;
  const healthyCount = nodes.filter(n => n.status === 'HEALTHY').length;
  const healthyPercentage = nodes.length > 0 ? Math.round((healthyCount / nodes.length) * 100) : 0;

  return {
    totalServices,
    tier1Services,
    criticalDatabases,
    healthyPercentage,
  };
}

export function getSimulationDemoImpactGraph(serviceId?: string): ImpactGraphData {
  if (serviceId) {
    const connectedEdges = mockGraphEdges.filter(
      e => e.source === serviceId || e.target === serviceId
    );
    const relevantIds = new Set<string>([serviceId]);
    connectedEdges.forEach(e => {
      relevantIds.add(e.source);
      relevantIds.add(e.target);
    });

    const nodes: GraphNodeData[] = mockGraphNodes
      .filter(n => relevantIds.has(n.id))
      .map(node => ({
        ...node,
        telemetrySummary: 'Demo Simulation Mode',
      }));

    const edges = mockGraphEdges.filter(
      e => relevantIds.has(e.source) && relevantIds.has(e.target)
    );

    return {
      nodes,
      edges,
      metrics: computeDemoMetrics(nodes),
    };
  }

  const nodes: GraphNodeData[] = mockGraphNodes.map(node => ({
    ...node,
    telemetrySummary: 'Demo Simulation Mode',
  }));

  return {
    nodes,
    edges: [...mockGraphEdges],
    metrics: computeDemoMetrics(nodes),
  };
}