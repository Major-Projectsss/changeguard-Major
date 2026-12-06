import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ShieldAlert, History } from 'lucide-react';
import { Change } from '../../types/change';
import { Button } from '../common/Button';
import { RiskBadge } from '../common/RiskBadge';

interface AttentionPanelProps {
  changes?: Change[];
}

export const AttentionPanel: React.FC<AttentionPanelProps> = ({ changes = [] }) => {
  const priorityChange = [...changes]
    .filter(
      c =>
        (c.risk.level === 'HIGH' || c.risk.level === 'CRITICAL') &&
        c.status !== 'DEPLOYED' &&
        c.status !== 'REJECTED'
    )
    .sort((a, b) => b.risk.score - a.risk.score)[0];

  if (!priorityChange) {
    return null;
  }

  const topReasons = priorityChange.risk.reasons.slice(0, 2);
  const similarRollbacks = priorityChange.historicalSimilarity.filter(
    h => h.outcome === 'ROLLBACK' || h.outcome === 'INCIDENT'
  ).length;

  return (
    <div className="bg-white border-2 border-orange-300 rounded-card p-4 sm:p-5 shadow-sm relative overflow-hidden bg-gradient-to-r from-orange-50/40 via-white to-white">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Left Side: Warning Header & Context */}
        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            <RiskBadge
              level={priorityChange.risk.level}
              score={priorityChange.risk.score}
              showScore
              size="sm"
            />
            <span className="text-xs font-mono font-medium text-slate-500">
              PR #{priorityChange.number} &bull; {priorityChange.repository}
            </span>
          </div>

          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              {priorityChange.title}
            </h3>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
              {priorityChange.risk.summary}
            </p>
          </div>

          {/* Key Risk Signals derived from actual change analysis */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {topReasons.map((reason, idx) => (
              <div
                key={idx}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-md text-xs text-slate-700 shadow-2xs"
              >
                <ShieldAlert size={13} className="text-orange-600 shrink-0" />
                <span className="font-medium">{reason}</span>
              </div>
            ))}
            {similarRollbacks > 0 && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded-md text-xs text-slate-700 shadow-2xs">
                <History size={13} className="text-orange-600 shrink-0" />
                <span className="font-medium">
                  Historical similarity: {similarRollbacks} previous rollback/incident{similarRollbacks === 1 ? '' : 's'}
                </span>
              </div>
            )}
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 border border-blue-200 rounded-md text-xs text-brand-700 font-medium">
              <span>
                Recommended strategy: {priorityChange.policyRecommendation.strategy}
              </span>
            </div>
          </div>
        </div>

        {/* Right Side: CTA Button */}
        <div className="flex items-center gap-2 shrink-0 pt-2 lg:pt-0">
          <Link to={`/changes/${priorityChange.id}`}>
            <Button
              variant="primary"
              size="md"
              icon={<ArrowRight size={14} />}
              iconPosition="right"
              className="w-full sm:w-auto"
            >
              Review Change &amp; Safety Policy
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
};