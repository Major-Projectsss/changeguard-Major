import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ImpactGraph } from '../../components/graph/ImpactGraph';
import { useServices } from '../../hooks/useServices';

export const ImpactGraphPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const changeId = searchParams.get('changeId') || undefined;
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const { services } = useServices();

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Impact Graph &amp; Blast Radius</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Visualize persisted pull request files, registered services, approved dependencies, deployments and incidents.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={selectedServiceId}
            onChange={e => setSelectedServiceId(e.target.value)}
            aria-label="Filter impact graph by service"
            className="text-xs font-mono text-slate-700 px-2.5 py-1.5 bg-white border border-slate-200 rounded-md shadow-2xs focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">Full Topology (All Services)</option>
            {services.map(s => (
              <option key={s.id} value={s.id}>
                Isolate: {s.name}
              </option>
            ))}
          </select>

          <span className="text-xs font-mono text-slate-500 px-3 py-1 bg-white border border-slate-200 rounded-md shadow-2xs">
            Source:{' '}
            <strong className="text-brand-600 font-semibold">
              Authenticated Backend API
            </strong>
          </span>
        </div>
      </div>

      {/* Main Impact Graph Canvas */}
      <ImpactGraph serviceId={selectedServiceId || undefined} changeId={changeId} />
    </div>
  );
};
