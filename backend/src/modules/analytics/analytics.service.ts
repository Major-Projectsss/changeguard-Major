import { db } from '../../db/index.js';
import { ChangesRepository } from '../changes/changes.repository.js';
import { DeploymentsRepository } from '../deployments/deployments.repository.js';
import { IncidentsRepository } from '../incidents/incidents.repository.js';
import { ServicesRepository } from '../services/services.repository.js';
import { AnalyticsSummary, DoraMetricsResult, RiskCalibrationResult } from './analytics.types.js';

function toUtcDateKey(raw: string | undefined): string | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function formatDateBucketLabel(isoDate: string): string {
  const parsed = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed)) return isoDate;
  return new Date(parsed).toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  });
}

export class AnalyticsService {
  public static async getSummary(orgId: string): Promise<AnalyticsSummary> {
    const [dora, changesResult, deployments, incidents, services] = await Promise.all([
      db.getDoraMetrics(orgId, 30),
      ChangesRepository.list(orgId, { page: 1, limit: 10000 }),
      DeploymentsRepository.list(orgId),
      IncidentsRepository.list(orgId),
      ServicesRepository.list(orgId),
    ]);

    const changes = changesResult.data;
    const totalChanges = changes.length;
    const avgRisk = totalChanges
      ? Math.round(changes.reduce((acc, c) => acc + c.risk.score, 0) / totalChanges)
      : 0;

    const blockedChanges = changes.filter((c) => c.status === 'POLICY_BLOCKED');
    const blockedCount = blockedChanges.length;
    const activeRollouts = deployments.filter(
      (d) => d.status === 'MONITORING' || d.status === 'PROMOTING' || d.status === 'PAUSED'
    ).length;
    const rollbacks = deployments.filter((d) => d.status === 'ROLLED_BACK').length;
    const activeIncidents = incidents.filter(
      (i) => i.status === 'TRIGGERED' || i.status === 'INVESTIGATING' || i.status === 'MITIGATING'
    ).length;

    // Exact risk distribution from stored changes (no fabricated offsets)
    const riskDistribution = [
      { level: 'Low (< 40)', count: changes.filter((c) => c.risk.score < 40).length, color: '#16A34A' },
      { level: 'Medium (40-70)', count: changes.filter((c) => c.risk.score >= 40 && c.risk.score < 70).length, color: '#D97706' },
      { level: 'High (70-90)', count: changes.filter((c) => c.risk.score >= 70 && c.risk.score < 90).length, color: '#EA580C' },
      { level: 'Critical (>= 90)', count: changes.filter((c) => c.risk.score >= 90).length, color: '#DC2626' },
    ];

    // Failure rate per stored service calculated from stored deployments (each deployment counted once)
    const matchedDeploymentIds = new Set<string>();
    const serviceFailureRates = services.map((svc) => {
      const svcDeployments = deployments.filter(
        (d) => d.serviceId === svc.id || d.serviceName.toLowerCase() === svc.name.toLowerCase()
      );
      svcDeployments.forEach((d) => matchedDeploymentIds.add(d.id));
      const count = svcDeployments.length;
      const failedCount = svcDeployments.filter(
        (d) => d.status === 'ROLLED_BACK' || d.status === 'FAILED' || d.status === 'ABORTED'
      ).length;
      return {
        serviceName: svc.name,
        failureRate: count > 0 ? parseFloat(((failedCount / count) * 100).toFixed(1)) : 0,
        deployments: count,
      };
    });

    // Include unmatched deployments grouped by serviceName without double-counting
    const unmatchedByName = new Map<string, typeof deployments>();
    for (const dep of deployments) {
      if (matchedDeploymentIds.has(dep.id)) continue;
      const list = unmatchedByName.get(dep.serviceName) || [];
      list.push(dep);
      unmatchedByName.set(dep.serviceName, list);
    }
    for (const [serviceName, svcDeployments] of unmatchedByName.entries()) {
      const failedCount = svcDeployments.filter(
        (d) => d.status === 'ROLLED_BACK' || d.status === 'FAILED' || d.status === 'ABORTED'
      ).length;
      serviceFailureRates.push({
        serviceName,
        failureRate: svcDeployments.length > 0
          ? parseFloat(((failedCount / svcDeployments.length) * 100).toFixed(1))
          : 0,
        deployments: svcDeployments.length,
      });
    }

    // 30-day deployment velocity chart aggregated from stored deployment & blocked-change records
    const cutoffIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const buckets = new Map<
      string,
      { total: number; successful: number; failed: number; rollbacks: number; blocked: number }
    >();

    const ensureBucket = (isoDate: string) => {
      if (!buckets.has(isoDate)) {
        buckets.set(isoDate, { total: 0, successful: 0, failed: 0, rollbacks: 0, blocked: 0 });
      }
      return buckets.get(isoDate)!;
    };

    for (const dep of deployments) {
      const isoDate = toUtcDateKey(dep.startedAt) || toUtcDateKey(dep.updatedAt);
      if (!isoDate || isoDate < cutoffIso) continue;
      const bucket = ensureBucket(isoDate);
      bucket.total += 1;
      if (dep.status === 'ROLLED_BACK') {
        bucket.rollbacks += 1;
      } else if (dep.status === 'FAILED' || dep.status === 'ABORTED') {
        bucket.failed += 1;
      } else {
        bucket.successful += 1;
      }
    }

    for (const chg of blockedChanges) {
      const isoDate = toUtcDateKey(chg.updatedAt) || toUtcDateKey(chg.createdAt);
      if (!isoDate || isoDate < cutoffIso) continue;
      const bucket = ensureBucket(isoDate);
      bucket.total += 1;
      bucket.blocked += 1;
    }

    const deployments30Days = Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([isoDate, counts]) => ({
        date: formatDateBucketLabel(isoDate),
        ...counts,
      }));

    // Containment, intervention, false-positive, and MTTD derived strictly from stored records
    const containedOrResolvedIncidents = incidents.filter(
      (i) => i.status === 'CONTAINED' || i.status === 'RESOLVED'
    ).length;
    const incidentContainmentRate = incidents.length > 0
      ? parseFloat(((containedOrResolvedIncidents / incidents.length) * 100).toFixed(1))
      : 0;

    const intervenedDeployments = deployments.filter(
      (d) => d.status === 'PAUSED' || d.status === 'ROLLED_BACK' || d.status === 'ABORTED'
    ).length;
    const operatorInterventionRate = deployments.length > 0
      ? parseFloat(((intervenedDeployments / deployments.length) * 100).toFixed(1))
      : 0;

    const highRiskChanges = changes.filter(
      (c) => c.risk.level === 'HIGH' || c.risk.level === 'CRITICAL'
    );
    const highRiskCleanPromotions = highRiskChanges.filter((c) => {
      const linked = deployments.filter((d) => d.changeId === c.id);
      return linked.length > 0 && linked.every((d) => d.status === 'PROMOTED');
    }).length;
    const falsePositiveRate = highRiskChanges.length > 0
      ? parseFloat(((highRiskCleanPromotions / highRiskChanges.length) * 100).toFixed(1))
      : 0;

    const mttdSamples = incidents
      .map((inc) => {
        const trigger = Date.parse(inc.startedAt);
        const firstAction = inc.timeline
          .filter((t) => t.type !== 'TRIGGER')
          .map((t) => Date.parse(t.timestamp))
          .filter((ts) => !Number.isNaN(ts) && ts >= trigger)
          .sort((a, b) => a - b)[0];
        if (Number.isNaN(trigger) || firstAction === undefined) return null;
        return (firstAction - trigger) / (1000 * 60);
      })
      .filter((v): v is number => v !== null);
    const mttdMinutes = mttdSamples.length > 0
      ? parseFloat((mttdSamples.reduce((a, b) => a + b, 0) / mttdSamples.length).toFixed(1))
      : 0;

    return {
      pullRequestCount: changes.filter(change => change.type === 'PULL_REQUEST').length,
      highRiskPullRequestCount: changes.filter(change => change.type === 'PULL_REQUEST' && (change.risk.level === 'HIGH' || change.risk.level === 'CRITICAL')).length,
      deploymentRiskAverage: avgRisk,
      deploymentRiskTrend: 0,
      activeRolloutsCount: activeRollouts,
      blockedChangesCount: blockedCount,
      activeIncidentsCount: activeIncidents,
      rollbacksCount: rollbacks,
      changeFailureRate: dora.changeFailureRatePercentage,
      mttdMinutes,
      mttrMinutes: dora.meanTimeToRecoveryMinutes,
      falsePositiveRate,
      incidentContainmentRate,
      operatorInterventionRate,
      deployments30Days,
      riskDistribution,
      serviceFailureRates,
    };
  }

  public static async getDora(orgId: string, periodDays = 30): Promise<DoraMetricsResult> {
    return db.getDoraMetrics(orgId, periodDays);
  }

  public static async getRiskCalibration(orgId: string): Promise<RiskCalibrationResult> {
    return db.getRiskCalibration(orgId);
  }
}
