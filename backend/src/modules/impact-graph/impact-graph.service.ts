import { db } from '../../db/index.js';
import { prometheusClient } from '../../services/prometheusClient.js';
import { ImpactGraphResult } from './impact-graph.types.js';

export class ImpactGraphService {
  public static async getImpactGraph(orgId: string, serviceId?: string, changeId?: string): Promise<ImpactGraphResult> {
    const graph = await db.getImpactGraph(orgId, serviceId, changeId);
    await Promise.all(graph.nodes.filter(node => node.type === 'SERVICE').map(async node => {
      const telemetry = await prometheusClient.resolveTelemetry(orgId, node.id, node.name);
      if (telemetry.source !== 'LIVE_VERIFIED' || !telemetry.telemetry) {
        node.health = 'UNKNOWN';
        node.currentErrorRate = 'N/A';
        return;
      }

      const { errorRate, p95Latency } = telemetry.telemetry;
      node.health = errorRate >= 5 || p95Latency >= 1000
        ? 'CRITICAL'
        : errorRate >= 2 || p95Latency >= 500
          ? 'DEGRADED'
          : errorRate >= 1 || p95Latency >= 300
            ? 'WARNING'
            : 'HEALTHY';
      node.currentErrorRate = `${errorRate}%`;
    }));

    const knownHealthNodes = graph.nodes.filter(node => node.health !== 'UNKNOWN');
    graph.metrics = {
      totalServices: graph.nodes.filter(node => node.type === 'SERVICE').length,
      tier1Services: graph.nodes.filter(node => node.type === 'SERVICE' && node.tier === 'TIER_1').length,
      criticalDatabases: graph.nodes.filter(node => node.type === 'DATABASE').length,
      healthyPercentage: knownHealthNodes.length
        ? Math.round(knownHealthNodes.filter(node => node.health === 'HEALTHY').length / knownHealthNodes.length * 100)
        : graph.nodes.length ? null : 0,
    };
    return graph;
  }
}
