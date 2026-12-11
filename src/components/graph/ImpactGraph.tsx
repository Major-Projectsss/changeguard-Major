import React, { useState, useEffect } from 'react';
import {
  Server,
  Database,
  Radio,
  Layers,
  ZoomIn,
  ZoomOut,
  Maximize2,
  AlertCircle,
  RefreshCw,
  Network,
} from 'lucide-react';
import { GraphNodeData } from '../../types/graph';
import { useImpactGraph } from '../../hooks/useImpactGraph';
import { GraphInspector } from './GraphInspector';
import { Button } from '../common/Button';
import { Skeleton } from '../common/Skeleton';
import { cn } from '../../utils/cn';

interface ImpactGraphProps {
  serviceId?: string;
  changeId?: string;
}

export const ImpactGraph: React.FC<ImpactGraphProps> = ({ serviceId, changeId }) => {
  const { nodes, edges, metrics, loading, error, refetch } = useImpactGraph(serviceId, changeId);
  const [selectedNode, setSelectedNode] = useState<GraphNodeData | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const canvasHeight = Math.max(560, ...nodes.map(node => node.y + 100));

  useEffect(() => {
    if (nodes.length === 0) {
      setSelectedNode(null);
      return;
    }

    setSelectedNode(prev => {
      if (prev) {
        const stillExists = nodes.find(n => n.id === prev.id);
        if (stillExists) return stillExists;
      }
      return (serviceId ? nodes.find(n => n.id === serviceId) : undefined) || nodes[0];
    });
  }, [nodes, serviceId]);

  const getNodeIcon = (type: GraphNodeData['type']) => {
    switch (type) {
      case 'DATABASE':
        return <Database size={14} className="text-indigo-600" />;
      case 'API_GATEWAY':
        return <Layers size={14} className="text-brand-600" />;
      case 'CACHE':
        return <Radio size={14} className="text-rose-600" />;
      case 'QUEUE':
        return <Radio size={14} className="text-amber-600" />;
      default:
        return <Server size={14} className="text-slate-600" />;
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col lg:flex-row gap-5">
        <div className="flex-1 bg-white border border-slate-200/80 rounded-card p-4 shadow-card min-h-[580px] space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-64" />
              <Skeleton className="h-3 w-80" />
            </div>
            <Skeleton className="h-7 w-24 rounded" />
          </div>
          <Skeleton className="h-[480px] w-full rounded-lg" />
        </div>
        <div className="w-full lg:w-80">
          <Skeleton className="h-[480px] w-full rounded-card" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 bg-rose-50 border border-rose-200 rounded-card flex items-start justify-between gap-4 text-rose-800 text-xs">
        <div className="flex items-start gap-3">
          <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-sm">Failed to load impact graph from backend API</p>
            <p className="mt-1 text-rose-700">{error.message}</p>
          </div>
        </div>
        <Button variant="secondary" size="xs" onClick={() => refetch()} icon={<RefreshCw size={12} />}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Topology Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 bg-white border border-slate-200/80 rounded-card shadow-2xs">
          <span className="text-[11px] text-slate-500 font-medium block">Graph Services</span>
          <span className="text-lg font-bold font-mono text-slate-900">{metrics.totalServices}</span>
        </div>
        <div className="p-3 bg-white border border-slate-200/80 rounded-card shadow-2xs">
          <span className="text-[11px] text-slate-500 font-medium block">Tier-1 Critical</span>
          <span className="text-lg font-bold font-mono text-slate-900">{metrics.tier1Services}</span>
        </div>
        <div className="p-3 bg-white border border-slate-200/80 rounded-card shadow-2xs">
          <span className="text-[11px] text-slate-500 font-medium block">Critical Databases</span>
          <span className="text-lg font-bold font-mono text-slate-900">{metrics.criticalDatabases}</span>
        </div>
        <div className="p-3 bg-white border border-slate-200/80 rounded-card shadow-2xs">
          <span className="text-[11px] text-slate-500 font-medium block">Healthy Nodes</span>
          <span className="text-lg font-bold font-mono text-emerald-700">
            {metrics.healthyPercentage === null ? 'Unknown' : nodes.length > 0 ? `${metrics.healthyPercentage}%` : '--'}
          </span>
        </div>
      </div>

      {nodes.length === 0 ? (
        <div className="bg-white border border-slate-200/80 rounded-card p-12 shadow-card text-center space-y-2">
          <Network size={28} className="text-slate-300 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-800">No service topology or dependency data available</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Register services and configure their upstream/downstream dependencies in the Service Catalog to visualize blast radius and dependency paths.
          </p>
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row gap-5">
          {/* Graph Visualizer Canvas */}
          <div className="flex-1 bg-white border border-slate-200/80 rounded-card p-4 shadow-card flex flex-col min-h-[580px] relative overflow-hidden">
            {/* Canvas Controls Toolbar */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Interactive Blast Radius &amp; Service Topology
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select any node to inspect upstream/downstream dependencies and risk propagation
                </p>
              </div>

              <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-lg border border-slate-200">
                <button
                  onClick={() => setZoomLevel(prev => Math.min(prev + 0.1, 1.4))}
                  className="p-1 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-200/60"
                  title="Zoom in"
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  onClick={() => setZoomLevel(prev => Math.max(prev - 0.1, 0.7))}
                  className="p-1 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-200/60"
                  title="Zoom out"
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  onClick={() => setZoomLevel(1)}
                  className="p-1 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-200/60"
                  title="Reset Zoom"
                >
                  <Maximize2 size={14} />
                </button>
              </div>
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-500 py-1.5 px-2 bg-slate-50/70 rounded-md border border-slate-200/50 mb-3">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded bg-white border border-slate-300" /> Service Node
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded bg-indigo-50 border border-indigo-200" /> Database / Store
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-orange-500" /> High-Risk Propagation Path
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-blue-400" /> Normal Dependency Link
              </span>
              {edges.length === 0 && (
                <span className="text-amber-700 font-semibold ml-auto">
                  No dependency edges recorded yet
                </span>
              )}
            </div>

            {/* SVG Interactive Canvas */}
            <div className="flex-1 relative overflow-auto border border-slate-100 rounded-lg bg-[#FAFBFC] min-h-[460px] flex items-center justify-center">
              <div
                className="w-[820px] relative transition-transform duration-200 origin-top-left"
                style={{ height: canvasHeight, transform: `scale(${zoomLevel})` }}
              >
                {/* SVG Connecting Edges */}
                <svg className="absolute inset-0 w-full h-full pointer-events-none z-0">
                  <defs>
                    <marker
                      id="arrow-blue"
                      viewBox="0 0 10 10"
                      refX="6"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#93C5FD" />
                    </marker>
                    <marker
                      id="arrow-orange"
                      viewBox="0 0 10 10"
                      refX="6"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#EA580C" />
                    </marker>
                  </defs>

                  {edges.map(edge => {
                    const sourceNode = nodes.find(n => n.id === edge.source);
                    const targetNode = nodes.find(n => n.id === edge.target);
                    if (!sourceNode || !targetNode) return null;

                    const isSelectedEdge =
                      selectedNode &&
                      (selectedNode.id === edge.source || selectedNode.id === edge.target);

                    return (
                      <g key={edge.id}>
                        <line
                          x1={sourceNode.x + 80}
                          y1={sourceNode.y + 35}
                          x2={targetNode.x + 80}
                          y2={targetNode.y + 15}
                          stroke={
                            edge.isHighRiskPath
                              ? '#EA580C'
                              : isSelectedEdge
                              ? '#2563EB'
                              : '#CBD5E1'
                          }
                          strokeWidth={edge.isHighRiskPath ? 2.5 : isSelectedEdge ? 2 : 1.5}
                          strokeDasharray={edge.isHighRiskPath ? '4 3' : undefined}
                          markerEnd={edge.isHighRiskPath ? 'url(#arrow-orange)' : 'url(#arrow-blue)'}
                        />
                      </g>
                    );
                  })}
                </svg>

                {/* Nodes Container */}
                {nodes.map(node => {
                  const isSelected = selectedNode?.id === node.id;
                  const isHighRisk = node.risk === 'HIGH' || node.risk === 'CRITICAL';

                  return (
                    <div
                      key={node.id}
                      onClick={() => setSelectedNode(node)}
                      className={cn(
                        'absolute w-[160px] p-2.5 rounded-lg border bg-white shadow-card cursor-pointer transition-all select-none z-10 hover:shadow-dropdown',
                        isSelected
                          ? 'ring-2 ring-brand-500 border-brand-500 shadow-md -translate-y-0.5'
                          : isHighRisk
                          ? 'border-orange-300 hover:border-orange-400'
                          : 'border-slate-200 hover:border-slate-300'
                      )}
                      style={{ left: `${node.x}px`, top: `${node.y}px` }}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {getNodeIcon(node.type)}
                          <span className="font-semibold text-slate-900 text-xs truncate">
                            {node.label}
                          </span>
                        </div>
                        <span
                          className={cn(
                            'w-2 h-2 rounded-full shrink-0',
                            node.status === 'UNKNOWN'
                              ? 'bg-slate-300'
                              : node.status === 'HEALTHY'
                              ? 'bg-emerald-500'
                              : node.status === 'WARNING'
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                          )}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 border-t border-slate-100 pt-1 mt-1">
                        <span>{node.type}</span>
                        <span
                          className={cn(
                            'font-bold',
                            node.risk === 'HIGH' || node.risk === 'CRITICAL'
                              ? 'text-orange-600'
                              : 'text-slate-700'
                          )}
                        >
                          {node.riskScore == null ? '—' : `${node.riskScore}/100`}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Side Inspector Panel */}
          <GraphInspector node={selectedNode} onClose={() => setSelectedNode(null)} />
        </div>
      )}
    </div>
  );
};
