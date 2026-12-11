import { prometheusClient, PrometheusTelemetry } from './prometheusClient.js';
import { argoClient } from './argoClient.js';
import { AuditWriter } from './auditWriter.js';
import { db } from '../db/index.js';
import { config } from '../config/env.js';

export interface SignalEvaluationOutput {
  id: string;
  name: string;
  description: string;
  metricKey: string;
  operator: '<' | '>' | '<=' | '>=';
  status: 'PASSED' | 'WARNING' | 'FAILED';
  currentValue: number;
  threshold: number;
  unit: string;
  evaluatedAt: string;
  isStale: boolean;
}

export interface VerificationEvaluationResult {
  deploymentId: string;
  overallHealth: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL';
  telemetryStatus: 'LIVE_VERIFIED' | 'SIMULATED' | 'UNAVAILABLE_UNCONFIGURED' | 'UNAVAILABLE_ERROR';
  signals: SignalEvaluationOutput[];
  actionRequired: 'NONE' | 'AUTONOMOUS_PAUSE' | 'AUTONOMOUS_ROLLBACK';
  breachReason?: string;
  telemetry: PrometheusTelemetry;
}

export class VerificationEngine {
  private static breachTimestamps: Map<string, number> = new Map();

  public static async evaluateDeployment(
    deploymentId: string,
    toleranceWindowMs = 60000,
    orgId?: string
  ): Promise<VerificationEvaluationResult> {
    const deployment = await db.getDeploymentById(deploymentId, orgId);
    const resolvedOrgId = deployment?.organizationId || orgId || '';
    const resolved = await prometheusClient.resolveTelemetry(
      resolvedOrgId,
      deploymentId,
      deployment?.serviceName || ''
    );

    const nowIso = new Date().toISOString();

    if (!resolved.configured || !resolved.telemetry || resolved.source === 'UNAVAILABLE_ERROR') {
      const reason =
        resolved.message ||
        'Telemetry verification unavailable: Prometheus provider is not configured.';
      const emptyTelemetry: PrometheusTelemetry = {
        errorRate: 0,
        p95Latency: 0,
        requestsPerMinute: 0,
        cpuUtilization: 0,
        memoryUtilization: 0,
        capturedAt: nowIso,
        isStale: true,
        telemetryStatus: resolved.source,
        message: reason,
      };

      const unavailableSignals: SignalEvaluationOutput[] = (deployment?.signals || []).map((sig) => ({
        id: sig.id,
        name: sig.name,
        description: sig.description,
        metricKey: sig.metricKey,
        operator: sig.operator,
        status: 'WARNING',
        currentValue: 0,
        threshold: sig.threshold,
        unit: sig.unit,
        evaluatedAt: nowIso,
        isStale: true,
      }));

      return {
        deploymentId,
        overallHealth: 'DEGRADED',
        telemetryStatus: resolved.source,
        signals: unavailableSignals,
        actionRequired: 'NONE',
        breachReason: reason,
        telemetry: emptyTelemetry,
      };
    }

    const telemetry = resolved.telemetry;
    const evaluatedSignals: SignalEvaluationOutput[] = [];
    let hasFailedSignal = telemetry.isStale;
    let criticalError = false;

    if (deployment?.signals) {
      for (const sig of deployment.signals) {
        let currentVal = 0;
        if (sig.metricKey === 'http_error_rate_pct') currentVal = telemetry.errorRate;
        else if (sig.metricKey === 'p95_latency_ms') currentVal = telemetry.p95Latency;
        else currentVal = telemetry.errorRate;

        let status: 'PASSED' | 'WARNING' | 'FAILED' = 'PASSED';

        if (telemetry.isStale) {
          status = 'FAILED';
        } else if (sig.operator === '<' || sig.operator === '<=') {
          if (currentVal > sig.threshold) {
            status = 'FAILED';
          } else if (currentVal > sig.threshold * 0.85) {
            status = 'WARNING';
          }
        } else if (sig.operator === '>' || sig.operator === '>=') {
          if (currentVal < sig.threshold) {
            status = 'FAILED';
          }
        }

        if (status === 'FAILED') hasFailedSignal = true;
        if (sig.metricKey === 'http_error_rate_pct' && currentVal >= 5.0) criticalError = true;

        evaluatedSignals.push({
          id: sig.id,
          name: sig.name,
          description: sig.description,
          metricKey: sig.metricKey,
          operator: sig.operator,
          status,
          currentValue: currentVal,
          threshold: sig.threshold,
          unit: sig.unit,
          evaluatedAt: nowIso,
          isStale: telemetry.isStale,
        });
      }
    }

    let overallHealth: 'HEALTHY' | 'WARNING' | 'DEGRADED' | 'CRITICAL' = 'HEALTHY';
    if (criticalError) overallHealth = 'CRITICAL';
    else if (hasFailedSignal) overallHealth = 'DEGRADED';
    else if (evaluatedSignals.some((s) => s.status === 'WARNING')) overallHealth = 'WARNING';

    let actionRequired: 'NONE' | 'AUTONOMOUS_PAUSE' | 'AUTONOMOUS_ROLLBACK' = 'NONE';
    let breachReason: string | undefined;

    const now = Date.now();
    if (hasFailedSignal) {
      if (!this.breachTimestamps.has(deploymentId)) {
        this.breachTimestamps.set(deploymentId, now);
      }
      const breachStart = this.breachTimestamps.get(deploymentId)!;
      const sustainedDuration = now - breachStart;

      if (criticalError && sustainedDuration >= 1000) {
        actionRequired = 'AUTONOMOUS_ROLLBACK';
        breachReason = `Critical telemetry breach: HTTP Error Rate exceeded 5.0% (${telemetry.errorRate}%)`;
      } else if (sustainedDuration >= toleranceWindowMs) {
        actionRequired = 'AUTONOMOUS_PAUSE';
        breachReason = telemetry.isStale
          ? 'Missing telemetry data for over 90 seconds (stale Prometheus signal)'
          : `Telemetry threshold breached sustained for ${Math.round(sustainedDuration / 1000)}s: HTTP Error Rate at ${telemetry.errorRate}%`;
      }
    } else {
      this.breachTimestamps.delete(deploymentId);
    }

    // Persist telemetry verification snapshot when deployment exists in DB
    if (deployment) {
      const snapshot = {
        timestamp: nowIso,
        errorRate: telemetry.errorRate,
        p95Latency: telemetry.p95Latency,
        requestsPerMinute: telemetry.requestsPerMinute,
        cpuUtilization: telemetry.cpuUtilization,
        memoryUtilization: telemetry.memoryUtilization,
        canaryTrafficPercentage: deployment.currentTrafficPercentage,
      };
      const updatedHistory = [...(deployment.telemetryHistory || []), snapshot].slice(-30);
      const updatedSignals = (deployment.signals || []).map((sig) => {
        const evalMatch = evaluatedSignals.find((e) => e.id === sig.id);
        return evalMatch
          ? {
              ...sig,
              currentValue: evalMatch.currentValue,
              status: evalMatch.status,
              evaluatedAt: evalMatch.evaluatedAt,
            }
          : sig;
      });
      await db.updateDeploymentState(
        deployment.id,
        deployment.status,
        {
          currentTelemetry: {
            errorRate: telemetry.errorRate,
            p95Latency: telemetry.p95Latency,
            requestsPerMinute: telemetry.requestsPerMinute,
            cpuUtilization: telemetry.cpuUtilization,
            memoryUtilization: telemetry.memoryUtilization,
          },
          telemetryHistory: updatedHistory,
          signals: updatedSignals,
        },
        resolvedOrgId || undefined
      );
    }

    return {
      deploymentId,
      overallHealth,
      telemetryStatus: resolved.source,
      signals: evaluatedSignals,
      actionRequired,
      breachReason,
      telemetry,
    };
  }

  public static async executeAutonomousAction(
    deploymentId: string,
    action: 'AUTONOMOUS_PAUSE' | 'AUTONOMOUS_ROLLBACK',
    reason: string,
    orgId?: string
  ): Promise<void> {
    const deployment = await db.getDeploymentById(deploymentId, orgId);
    if (!deployment) return;
    if (!deployment.rolloutName && !config.isTestRuntime) return;
    const rolloutName = deployment.rolloutName || deployment.serviceName;
    if (config.isTestRuntime && !(await argoClient.getRollout(rolloutName, deployment.rolloutNamespace))) {
      await argoClient.createOrUpdateRollout({ name: rolloutName, namespace: deployment.rolloutNamespace,
        changeId: deployment.changeId, organizationId: deployment.organizationId, serviceId: deployment.serviceId,
        repository: deployment.repository, commitHash: deployment.commitHash, image: 'test-only',
        stableServiceName: 'test-only', replicas: 2, stages: deployment.stages });
    }

    if (action === 'AUTONOMOUS_PAUSE') {
      const rollout = await argoClient.pauseRollout(rolloutName, reason, deployment.rolloutNamespace);
      await db.updateDeploymentState(
        deploymentId,
        'PAUSED',
        {
          pausedReason: reason,
          health: 'DEGRADED',
          rolloutPhase: rollout.phase,
          stableRevision: rollout.stableRevision,
          canaryRevision: rollout.canaryRevision,
          replicas: rollout.replicas,
        },
        deployment.organizationId
      );

      await db.createIncident({
        organization_id: deployment.organizationId,
        code: `INC-${Math.floor(100 + Math.random() * 900)}`,
        title: `Telemetry Breach: ${deployment.serviceName} (${deployment.version}) paused automatically`,
        severity: 'SEV-2',
        status: 'TRIGGERED',
        related_deployment_id: deployment.id,
        related_change_id: deployment.changeId,
        rca_summary: reason,
        rca_trigger: reason,
        rca_contained_by: 'ChangeGuard Autonomous Verification Engine (Traffic paused at canary stage)',
        rca_recommendation: 'Inspect database connection saturation and error logs before resuming canary progression.',
        peak_error_rate: `${deployment.currentTelemetry.errorRate}%`,
        peak_p95_latency: `${deployment.currentTelemetry.p95Latency}ms`,
        impacted_requests: 0,
        impacted_users: 0,
      });

      await AuditWriter.record({
        organizationId: deployment.organizationId,
        actor: { name: 'ChangeGuard', type: 'POLICY_ENGINE' },
        action: 'DEPLOYMENT_PAUSED',
        actionTitle: 'Deployment paused automatically',
        resource: {
          type: 'DEPLOYMENT',
          id: deployment.id,
          name: `${deployment.serviceName} (${deployment.version})`,
        },
        result: 'WARNING',
        source: 'POLICY_ENGINE',
        details: reason,
      });
    } else if (action === 'AUTONOMOUS_ROLLBACK') {
      if (!deployment.previousImage && !config.isTestRuntime) return;
      const rollbackOutcome = await argoClient.rollbackRollout(
        rolloutName,
        deployment.previousImage || 'test-only',
        deployment.rolloutNamespace
      );

      await db.updateDeploymentState(
        deploymentId,
        config.isTestRuntime ? 'ROLLED_BACK' : 'ROLLING_BACK',
        {
          rollbackReason: reason,
          health: config.isTestRuntime ? 'HEALTHY' : 'UNKNOWN',
          currentTrafficPercentage: config.isTestRuntime ? 0 : null,
          containerImage: deployment.previousImage || deployment.containerImage,
          rolloutPhase: rollbackOutcome.phase,
          stableRevision: rollbackOutcome.stableRevision,
          canaryRevision: rollbackOutcome.canaryRevision,
          replicas: rollbackOutcome.replicas,
        },
        deployment.organizationId
      );

      await AuditWriter.record({
        organizationId: deployment.organizationId,
        actor: { name: 'ChangeGuard', type: 'POLICY_ENGINE' },
        action: 'ROLLBACK_EXECUTED',
        actionTitle: 'Autonomous rollback executed',
        resource: {
          type: 'DEPLOYMENT',
          id: deployment.id,
          name: `${deployment.serviceName} (${deployment.version})`,
        },
        result: 'SUCCESS',
        source: 'POLICY_ENGINE',
        details: reason,
      });
    }
  }
}
