import React from 'react';
import { Rocket, ShieldAlert, Clock, RotateCcw, CheckCircle2, Sliders } from 'lucide-react';
import { AnalyticsSummary } from '../../types/telemetry';
import { DoraMetrics } from '../../services/analytics.service';
import { MetricCard } from '../dashboard/MetricCard';

interface DoraMetricsRowProps {
  data: AnalyticsSummary;
  dora?: DoraMetrics | null;
}

export const DoraMetricsRow: React.FC<DoraMetricsRowProps> = ({ data, dora }) => {
  const velocity = dora ? `${dora.deploymentFrequencyPerDay} / day` : '--';
  const cfr = dora ? dora.changeFailureRatePercentage : data.changeFailureRate;
  const mttr = dora ? dora.meanTimeToRecoveryMinutes : data.mttrMinutes;
  const evaluatedCount = data.riskDistribution.reduce((sum, item) => sum + item.count, 0);
  const calibrationAccuracy =
    evaluatedCount > 0 ? `${Number((100 - data.falsePositiveRate).toFixed(1))}%` : '--';

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      <MetricCard
        label="Deployment Velocity"
        value={velocity}
        subtitle={dora ? `DORA Tier: ${dora.rating}` : 'Window unavailable'}
        icon={<Rocket size={14} />}
      />

      <MetricCard
        label="Change Failure Rate"
        value={`${cfr}%`}
        subtitle="Industry elite benchmark < 5%"
        icon={<ShieldAlert size={14} />}
      />

      <MetricCard
        label="Mean Time to Detect (MTTD)"
        value={data.mttdMinutes > 0 ? `${data.mttdMinutes}m` : '0m'}
        subtitle="Telemetry anomaly latency"
        icon={<Clock size={14} />}
      />

      <MetricCard
        label="Mean Time to Rollback (MTTR)"
        value={mttr > 0 ? `${mttr}m` : '0m'}
        subtitle="Automated traffic restore"
        icon={<RotateCcw size={14} />}
      />

      <MetricCard
        label="Failure Containment"
        value={`${data.incidentContainmentRate}%`}
        subtitle="Halted or resolved incidents"
        icon={<CheckCircle2 size={14} />}
      />

      <MetricCard
        label="Risk Calibration Accuracy"
        value={calibrationAccuracy}
        subtitle={`${data.falsePositiveRate}% false positive rate`}
        icon={<Sliders size={14} />}
      />
    </div>
  );
};
