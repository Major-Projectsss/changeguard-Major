import { useState, useEffect, useCallback } from 'react';
import {
  impactGraphService,
  ImpactGraphData,
  EMPTY_IMPACT_GRAPH,
} from '../services/impactGraph.service';
import { isLiveMode } from '../utils/dataSource';

export function useImpactGraph(serviceId?: string, changeId?: string) {
  const [graph, setGraph] = useState<ImpactGraphData>(EMPTY_IMPACT_GRAPH);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchGraph = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await impactGraphService.getImpactGraph(serviceId, changeId);
      setGraph(data);
    } catch (err: unknown) {
      console.error('[useImpactGraph] Failed to load impact graph:', err);
      setError(err instanceof Error ? err : new Error(String(err)));
      if (isLiveMode()) {
        setGraph(EMPTY_IMPACT_GRAPH);
      }
    } finally {
      setLoading(false);
    }
  }, [serviceId, changeId]);

  useEffect(() => {
    fetchGraph();

    const handleModeChange = () => {
      fetchGraph();
    };

    window.addEventListener('cg:data-source-change', handleModeChange);
    return () => {
      window.removeEventListener('cg:data-source-change', handleModeChange);
    };
  }, [fetchGraph]);

  return {
    nodes: graph.nodes,
    edges: graph.edges,
    metrics: graph.metrics,
    loading,
    error,
    refetch: fetchGraph,
  };
}
