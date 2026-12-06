import React from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from 'recharts';
import { AnalyticsSummary } from '../../types/telemetry';

interface AnalyticsChartsProps {
  data: AnalyticsSummary;
}

export const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({ data }) => {
  const totalEvaluatedChanges = data.riskDistribution.reduce((sum, item) => sum + item.count, 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Risk Distribution Breakdown */}
      <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Change Risk Score Distribution</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Breakdown of {totalEvaluatedChanges} ingested change{totalEvaluatedChanges === 1 ? '' : 's'} evaluated by the Risk Engine
          </p>
        </div>

        {totalEvaluatedChanges === 0 ? (
          <div className="h-[250px] flex items-center justify-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-400">
            No scored changes recorded yet.
          </div>
        ) : (
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.riskDistribution} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                <XAxis
                  dataKey="level"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'Inter' }}
                />
                <YAxis
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                />
                <Tooltip
                  content={({ active, payload }: any) => {
                    if (active && payload && payload.length) {
                      return (
                        <div className="bg-white p-2.5 border border-slate-200 rounded shadow-dropdown text-xs font-mono">
                          <span className="font-semibold text-slate-900">{payload[0].payload.level}: </span>
                          <span className="font-bold text-brand-600">{payload[0].value} changes</span>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Bar dataKey="count" name="Changes" radius={[4, 4, 0, 0]}>
                  {data.riskDistribution.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Failure Rate by Service */}
      <div className="bg-white border border-slate-200/80 rounded-card p-5 shadow-card space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Change Failure Rate by Service</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Target threshold: &lt; 2.0% for Tier-1 services
          </p>
        </div>

        {data.serviceFailureRates.length === 0 ? (
          <div className="h-[250px] flex items-center justify-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-400">
            No service deployment data recorded yet.
          </div>
        ) : (
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.serviceFailureRates}
                layout="vertical"
                margin={{ top: 10, right: 20, left: 40, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F1F5F9" />
                <XAxis
                  type="number"
                  unit="%"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'JetBrains Mono' }}
                />
                <YAxis
                  type="category"
                  dataKey="serviceName"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'Inter' }}
                />
                <Tooltip
                  content={({ active, payload }: any) => {
                    if (active && payload && payload.length) {
                      return (
                        <div className="bg-white p-2.5 border border-slate-200 rounded shadow-dropdown text-xs font-mono">
                          <span className="font-semibold text-slate-900">{payload[0].payload.serviceName}: </span>
                          <span className="font-bold text-rose-600">
                            {payload[0].value}% ({payload[0].payload.deployments} deployments)
                          </span>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Bar dataKey="failureRate" name="Failure Rate" fill="#2563EB" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
};
