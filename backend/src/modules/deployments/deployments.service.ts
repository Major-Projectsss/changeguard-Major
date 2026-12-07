import { db } from '../../db/index.js';
import { AppError } from '../../errors/AppError.js';
import { argoClient } from '../../services/argoClient.js';
import { prometheusClient } from '../../services/prometheusClient.js';
import { VerificationEngine } from '../../services/verificationEngine.js';
import { AuditWriter } from '../../services/auditWriter.js';
import { DeploymentsRepository } from './deployments.repository.js';
import {
  CreateDeploymentBody,
  DeploymentRecord,
  PauseDeploymentBody,
  RollbackDeploymentBody,
  SimulateFailureBody,
} from './deployments.types.js';

export class DeploymentsService {
  public static async listDeployments(
    orgId: string,
    filters?: { environment?: string; status?: string; serviceId?: string }
  ): Promise<DeploymentRecord[]> {
    return DeploymentsRepository.list(orgId, filters);
  }

  public static async getDeploymentById(id: string, orgId?: string): Promise<DeploymentRecord> {
    const deployment = await DeploymentsRepository.findById(id, orgId);
    if (!deployment) {
      throw AppError.notFound(`Deployment ${id}`);
    }
    return deployment;
  }

  public static async createDeployment(
    body: CreateDeploymentBody,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<DeploymentRecord> {
    const linkedChange = body.changeId
      ? await db.getChangeById(body.changeId, user.organizationId)
      : null;

    if (linkedChange) {
      if (
        linkedChange.status === 'POLICY_BLOCKED' ||
        linkedChange.status === 'REJECTED' ||
        linkedChange.policyEvaluation?.decision === 'BLOCK'
      ) {
        await AuditWriter.record({
          organizationId: user.organizationId,
          actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
          action: 'DEPLOYMENT_BLOCKED',
          actionTitle: `Blocked Deployment for ${body.serviceName} (${body.version})`,
          resource: { type: 'CHANGE', id: linkedChange.id, name: `PR #${linkedChange.number}` },
          result: 'FAILED',
          source: 'POLICY_ENGINE',
          details:
            linkedChange.policyEvaluation?.reason ||
            `Change ${linkedChange.id} is in ${linkedChange.status} state and blocked from deployment.`,
        });
        throw AppError.forbidden(
          `Deployment blocked by policy: change ${linkedChange.id} has status ${linkedChange.status}.`
        );
      }

      if (
        linkedChange.status === 'AWAITING_REVIEW' ||
        linkedChange.status === 'AWAITING_SECOND_APPROVAL'
      ) {
        await AuditWriter.record({
          organizationId: user.organizationId,
          actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
          action: 'DEPLOYMENT_PAUSED',
          actionTitle: `Paused Deployment Creation for ${body.serviceName} (${body.version})`,
          resource: { type: 'CHANGE', id: linkedChange.id, name: `PR #${linkedChange.number}` },
          result: 'WARNING',
          source: 'POLICY_ENGINE',
          details: `Change ${linkedChange.id} requires approval (${linkedChange.status}) before deployment can proceed.`,
        });
        throw AppError.conflict(
          `Deployment paused: change ${linkedChange.id} requires policy approval (${linkedChange.status}).`
        );
      }
    }

    const orgIntegrations = await db.listIntegrations(user.organizationId);
    const liveClusterConfigured = argoClient.isLiveConfigured(orgIntegrations);

    if (body.environment === 'PRODUCTION' && !body.dryRun && !liveClusterConfigured) {
      await AuditWriter.record({
        organizationId: user.organizationId,
        actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
        action: 'DEPLOYMENT_BLOCKED',
        actionTitle: `Blocked Production Rollout: ${body.serviceName} (${body.version})`,
        resource: { type: 'SERVICE', id: body.serviceId, name: body.serviceName },
        result: 'FAILED',
        source: 'ARGO_CONTROLLER',
        details:
          'Production deployment prevented: live Kubernetes/Argo Rollouts integration is not configured (use dryRun: true for safe verification).',
      });
      throw new AppError(
        503,
        'DEPLOYMENT_INTEGRATION_UNAVAILABLE',
        'Live Kubernetes/Argo Rollouts integration is not configured for production execution. Pass dryRun: true for safe verification or configure a cluster/Argo integration.'
      );
    }

    const stages = linkedChange?.policyRecommendation?.stages || [5, 25, 50, 100];
    const initialTraffic = stages[0] ?? 5;

    const created = await DeploymentsRepository.create({
      organizationId: user.organizationId,
      serviceId: body.serviceId,
      serviceName: body.serviceName,
      serviceTier: body.serviceTier,
      version: body.version,
      previousVersion: body.previousVersion,
      environment: body.environment,
      status: 'MONITORING',
      risk: linkedChange
        ? { score: linkedChange.risk.score, level: linkedChange.risk.level }
        : { score: 0, level: 'LOW' },
      strategy: linkedChange?.policyRecommendation?.strategy || 'CANARY',
      currentTrafficPercentage: initialTraffic,
      targetTrafficPercentage: initialTraffic,
      stages,
      currentStageIndex: 0,
      health: 'HEALTHY',
      changeId: body.changeId,
      changeTitle: body.changeTitle,
      changeAuthor: body.changeAuthor,
      repository: body.repository,
      commitHash: body.commitHash,
      currentTelemetry: {
        errorRate: 0,
        p95Latency: 0,
        requestsPerMinute: 0,
        cpuUtilization: 0,
        memoryUtilization: 0,
      },
      signals: (linkedChange?.policyRecommendation?.requiredSignals || []).map((sig, idx) => ({
        id: `sig-${idx + 1}`,
        name: sig.name,
        description: `Configured threshold (${sig.operator} ${sig.threshold})`,
        metricKey: sig.metric,
        operator: sig.operator,
        threshold: Number.parseFloat(String(sig.threshold)) || 1,
        currentValue: 0,
        unit: sig.metric.includes('latency') ? 'ms' : sig.metric.includes('pct') ? '%' : '',
        status: 'WARNING' as const,
        evaluatedAt: new Date().toISOString(),
      })),
    });

    await argoClient.setTrafficPercentage(body.serviceName, initialTraffic, {
      executionMode: body.dryRun ? 'DRY_RUN' : liveClusterConfigured ? 'LIVE_ARGO' : 'SIMULATED',
    });

    await AuditWriter.record({
      organizationId: user.organizationId,
      actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
      action: 'DEPLOYMENT_STARTED',
      actionTitle: body.dryRun
        ? `Dry-Run Canary Rollout Started (${initialTraffic}%)`
        : `Canary Rollout Started (${initialTraffic}%)`,
      resource: { type: 'DEPLOYMENT', id: created.id, name: `${body.serviceName} (${body.version})` },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `Initiated ${body.dryRun ? 'DRY_RUN ' : ''}${initialTraffic}% canary rollout for ${body.serviceName} version ${body.version} in ${body.environment}.`,
      metadata: {
        environment: body.environment,
        dryRun: Boolean(body.dryRun),
        liveClusterConfigured,
        changeId: body.changeId,
      },
    });

    return created;
  }

  public static async promoteDeployment(
    id: string,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<DeploymentRecord> {
    const deployment = await this.getDeploymentById(id, user.organizationId);

    // Run telemetry & verification pre-check
    const evalResult = await VerificationEngine.evaluateDeployment(id, 60000, user.organizationId);
    if (
      evalResult.telemetryStatus === 'UNAVAILABLE_UNCONFIGURED' ||
      evalResult.telemetryStatus === 'UNAVAILABLE_ERROR'
    ) {
      await AuditWriter.record({
        organizationId: deployment.organizationId,
        actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
        action: 'DEPLOYMENT_PAUSED',
        actionTitle: `Promotion Blocked: Telemetry Unavailable (${deployment.serviceName})`,
        resource: {
          type: 'DEPLOYMENT',
          id: deployment.id,
          name: `${deployment.serviceName} (${deployment.version})`,
        },
        result: 'FAILED',
        source: 'POLICY_ENGINE',
        details: evalResult.breachReason || 'Telemetry verification provider is not configured.',
      });
      throw AppError.conflict(
        `Cannot promote deployment: telemetry verification unavailable (${evalResult.breachReason || 'Prometheus provider not configured'}).`
      );
    }

    const hasFailedSignal = evalResult.signals.some((s) => s.status === 'FAILED');
    if (
      evalResult.overallHealth === 'CRITICAL' ||
      evalResult.overallHealth === 'DEGRADED' ||
      hasFailedSignal ||
      evalResult.actionRequired !== 'NONE'
    ) {
      throw AppError.conflict(
        `Cannot promote deployment: ${evalResult.breachReason || 'Canary verification signal failed (' + evalResult.overallHealth + ')'}`
      );
    }

    const nextStageIndex = deployment.currentStageIndex + 1;
    const stages = deployment.stages || [5, 25, 50, 100];

    if (nextStageIndex >= stages.length) {
      // 100% Full Promotion
      await argoClient.setTrafficPercentage(deployment.serviceName, 100);
      const promoted = await DeploymentsRepository.updateState(
        id,
        'PROMOTED',
        {
          currentTrafficPercentage: 100,
          targetTrafficPercentage: 100,
          currentStageIndex: stages.length - 1,
          health: 'HEALTHY',
          completedAt: new Date().toISOString(),
        },
        user.organizationId
      );

      await AuditWriter.record({
        organizationId: deployment.organizationId,
        actor: { name: user.name, type: 'USER', email: user.email },
        action: 'DEPLOYMENT_PROMOTED',
        actionTitle: 'Promoted to 100% Production Traffic',
        resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
        result: 'SUCCESS',
        source: 'WEB_CONSOLE',
        details: 'Canary verified healthy through all stages. Full promotion complete.',
      });

      return promoted;
    }

    const nextTrafficPct = stages[nextStageIndex];
    await argoClient.setTrafficPercentage(deployment.serviceName, nextTrafficPct);

    const updated = await DeploymentsRepository.updateState(
      id,
      'MONITORING',
      {
        currentTrafficPercentage: nextTrafficPct,
        targetTrafficPercentage: nextTrafficPct,
        currentStageIndex: nextStageIndex,
        health: 'HEALTHY',
      },
      user.organizationId
    );

    await AuditWriter.record({
      organizationId: deployment.organizationId,
      actor: { name: user.name, type: 'USER', email: user.email },
      action: 'DEPLOYMENT_PROMOTED',
      actionTitle: `Advanced Canary to ${nextTrafficPct}% Traffic`,
      resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `Advanced stage ${nextStageIndex + 1} of ${stages.length}. Traffic routed: ${nextTrafficPct}%.`,
    });

    return updated;
  }

  public static async pauseDeployment(
    id: string,
    body: PauseDeploymentBody,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<DeploymentRecord> {
    const deployment = await this.getDeploymentById(id, user.organizationId);
    const reason = body.reason || 'Paused by operator via console';

    await argoClient.pauseRollout(deployment.serviceName, reason);

    const updated = await DeploymentsRepository.updateState(
      id,
      'PAUSED',
      {
        pausedReason: reason,
        health: 'WARNING',
      },
      user.organizationId
    );

    await AuditWriter.record({
      organizationId: deployment.organizationId,
      actor: { name: user.name, type: 'USER', email: user.email },
      action: 'DEPLOYMENT_PAUSED',
      actionTitle: 'Canary Rollout Paused',
      resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
      result: 'WARNING',
      source: 'WEB_CONSOLE',
      details: reason,
    });

    return updated;
  }

  public static async rollbackDeployment(
    id: string,
    body: RollbackDeploymentBody,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<DeploymentRecord> {
    const deployment = await this.getDeploymentById(id, user.organizationId);
    const targetVersion = body.targetVersion || deployment.previousVersion;
    const reason = body.reason || 'Manual rollback initiated via console';

    const rollbackOutcome = await argoClient.rollbackRollout(deployment.serviceName, targetVersion);
    if (!rollbackOutcome.succeeded) {
      await AuditWriter.record({
        organizationId: deployment.organizationId,
        actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
        action: 'ROLLBACK_EXECUTED',
        actionTitle: `Rollback Failed for ${deployment.serviceName}`,
        resource: {
          type: 'DEPLOYMENT',
          id: deployment.id,
          name: `${deployment.serviceName} (${deployment.version})`,
        },
        result: 'FAILED',
        source: 'ARGO_CONTROLLER',
        details: `Failed to roll back ${deployment.serviceName} to ${targetVersion}.`,
      });
      throw new AppError(502, 'ROLLBACK_FAILED', 'Rollback execution failed on delivery controller');
    }

    const updated = await DeploymentsRepository.updateState(
      id,
      'ROLLED_BACK',
      {
        expectedStatus: body.expectedStatus,
        rollbackReason: reason,
        currentTrafficPercentage: 0,
        targetTrafficPercentage: 0,
        health: 'HEALTHY',
        completedAt: new Date().toISOString(),
      },
      user.organizationId
    );

    // Create Incident record
    await db.createIncident({
      organization_id: deployment.organizationId,
      code: `INC-${Math.floor(100 + Math.random() * 900)}`,
      title: `Rollback: ${deployment.serviceName} rolled back to ${targetVersion}`,
      severity: 'SEV-2',
      status: 'CONTAINED',
      related_deployment_id: deployment.id,
      related_change_id: deployment.changeId,
      rca_summary: reason,
      rca_trigger: reason,
      rca_contained_by: 'Automated Canary Rollback (Traffic diverted to stable revision)',
      rca_recommendation: 'Check recent commits for regressions before re-attempting rollout.',
      peak_error_rate: `${deployment.currentTelemetry.errorRate}%`,
      peak_p95_latency: `${deployment.currentTelemetry.p95Latency}ms`,
      impacted_requests: 0,
      impacted_users: 0,
    });

    await AuditWriter.record({
      organizationId: deployment.organizationId,
      actor: { name: user.name, type: 'USER', email: user.email },
      action: 'ROLLBACK_EXECUTED',
      actionTitle: `Automated Rollback to ${targetVersion}`,
      resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: reason,
    });

    return updated;
  }

  public static async abortDeployment(id: string, orgId?: string): Promise<DeploymentRecord> {
    const deployment = await this.getDeploymentById(id, orgId);

    await argoClient.abortRollout(deployment.serviceName);

    return DeploymentsRepository.updateState(
      id,
      'ABORTED',
      {
        currentTrafficPercentage: 0,
        targetTrafficPercentage: 0,
        health: 'CRITICAL',
        completedAt: new Date().toISOString(),
      },
      orgId
    );
  }

  public static async getVerification(id: string, orgId?: string) {
    await this.getDeploymentById(id, orgId);
    return VerificationEngine.evaluateDeployment(id, 60000, orgId);
  }

  public static async simulateFailure(
    id: string,
    body: SimulateFailureBody,
    user: { id: string; name: string; email: string; organizationId: string }
  ) {
    const deployment = await this.getDeploymentById(id, user.organizationId);
    const errorRate = body.errorRate ?? 3.8;
    const p95Latency = body.p95Latency ?? 420;

    prometheusClient.simulateMetricBreach(id, errorRate, p95Latency);

    const evaluation = await VerificationEngine.evaluateDeployment(id, 0);

    if (evaluation.actionRequired !== 'NONE') {
      await VerificationEngine.executeAutonomousAction(id, evaluation.actionRequired, evaluation.breachReason!);
    }

    const updated = await DeploymentsRepository.findById(id, user.organizationId);

    await AuditWriter.record({
      organizationId: deployment.organizationId,
      actor: { name: user.name, type: 'USER', email: user.email },
      action: 'SIMULATION_TRIGGERED',
      actionTitle: 'Circuit Breaker Failure Simulated',
      resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
      result: 'WARNING',
      source: 'SIMULATION_CONTROLLER',
      details: `Simulated error rate spike to ${errorRate}%, tripping verification safety threshold.`,
    });

    return {
      deployment: updated,
      evaluation,
    };
  }

  public static async simulateRecovery(id: string, orgId?: string) {
    await this.getDeploymentById(id, orgId);
    prometheusClient.simulateRecovery(id);
    return VerificationEngine.evaluateDeployment(id);
  }

  public static async simulateStale(id: string, orgId?: string) {
    await this.getDeploymentById(id, orgId);
    prometheusClient.simulateStaleData(id);
    return VerificationEngine.evaluateDeployment(id);
  }
}
