import { db } from '../../db/index.js';
import { AppError } from '../../errors/AppError.js';
import { argoClient } from '../../services/argoClient.js';
import { prometheusClient } from '../../services/prometheusClient.js';
import { VerificationEngine } from '../../services/verificationEngine.js';
import { AuditWriter } from '../../services/auditWriter.js';
import { DeploymentsRepository } from './deployments.repository.js';
import { config } from '../../config/env.js';
import {
  CreateDeploymentBody,
  DeploymentRecord,
  PauseDeploymentBody,
  RollbackDeploymentBody,
  SimulateFailureBody,
} from './deployments.types.js';

export class DeploymentsService {
  private static async rolloutNameFor(deployment: DeploymentRecord): Promise<string> {
    if (deployment.rolloutName) return deployment.rolloutName;
    if (!config.isTestRuntime) throw AppError.conflict('This deployment is not linked to a live Argo Rollout.');
    const name = deployment.serviceName;
    if (!(await argoClient.getRollout(name, config.argoRolloutsNamespace))) {
      await argoClient.createOrUpdateRollout({ name, namespace: config.argoRolloutsNamespace,
        changeId: deployment.changeId, organizationId: deployment.organizationId, serviceId: deployment.serviceId,
        repository: deployment.repository, commitHash: deployment.commitHash, image: 'test-only',
        stableServiceName: 'test-only', replicas: 2, stages: deployment.stages });
    }
    return name;
  }

  private static async refreshRolloutState(deployment: DeploymentRecord): Promise<DeploymentRecord> {
    if (!deployment.rolloutName) return deployment;
    try {
      const rollout = await argoClient.getRollout(deployment.rolloutName, deployment.rolloutNamespace);
      if (!rollout) return DeploymentsRepository.updateState(deployment.id, deployment.status, { providerStatus: 'UNAVAILABLE_ERROR' }, deployment.organizationId);
      const nextStatus = rollout.phase === 'Aborted'
        ? 'ABORTED'
        : deployment.status === 'ABORTING'
          ? 'ABORTING'
          : deployment.status === 'ROLLING_BACK' && rollout.phase === 'Healthy' && rollout.stableRevision === rollout.canaryRevision
            ? 'ROLLED_BACK'
            : deployment.status;
      return DeploymentsRepository.updateState(deployment.id, nextStatus, {
        rolloutPhase: rollout.phase,
        stableRevision: rollout.stableRevision,
        canaryRevision: rollout.canaryRevision,
        progressionMode: rollout.progressionMode,
        replicas: rollout.replicas,
        currentTrafficPercentage: rollout.currentTrafficPct,
        providerStatus: 'LIVE_VERIFIED',
      }, deployment.organizationId);
    } catch {
      return DeploymentsRepository.updateState(deployment.id, deployment.status, { providerStatus: 'UNAVAILABLE_ERROR' }, deployment.organizationId);
    }
  }

  public static async getProviderStatus() {
    return argoClient.verifyConnection();
  }
  public static async listDeployments(
    orgId: string,
    filters?: { environment?: string; status?: string; serviceId?: string; changeId?: string }
  ): Promise<DeploymentRecord[]> {
    const deployments = await DeploymentsRepository.list(orgId, filters);
    return Promise.all(deployments.map((deployment) => this.refreshRolloutState(deployment)));
  }

  public static async getDeploymentById(id: string, orgId?: string): Promise<DeploymentRecord> {
    const deployment = await DeploymentsRepository.findById(id, orgId);
    if (!deployment) {
      throw AppError.notFound(`Deployment ${id}`);
    }
    return this.refreshRolloutState(deployment);
  }

  public static async createDeployment(
    body: CreateDeploymentBody,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<DeploymentRecord> {
    if (body.dryRun && !config.isTestRuntime) {
      throw new AppError(400, 'DRY_RUN_UNSUPPORTED', 'Live Kubernetes dry-run is not configured; no rollout was created.');
    }
    if (!config.isTestRuntime && !(await db.isConnected())) {
      throw new AppError(503, 'DATABASE_UNAVAILABLE', 'A live deployment requires the ChangeGuard database to be available.');
    }
    const linkedChange = await db.getChangeById(body.changeId, user.organizationId);
    if (!linkedChange) {
      throw AppError.notFound(`Change ${body.changeId}`);
    }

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

    const provider = await argoClient.verifyConnection();
    if (!provider.connected) {
      await AuditWriter.record({
        organizationId: user.organizationId,
        actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
        action: 'DEPLOYMENT_BLOCKED',
        actionTitle: `Blocked Production Rollout: ${body.serviceName} (${body.version})`,
        resource: { type: 'SERVICE', id: body.serviceId, name: body.serviceName },
        result: 'FAILED',
        source: 'ARGO_CONTROLLER',
        details: provider.message,
      });
      throw new AppError(
        503,
        'DEPLOYMENT_INTEGRATION_UNAVAILABLE',
        `Live Kubernetes/Argo Rollouts integration is unavailable: ${provider.message}`
      );
    }

    const service = await db.getServiceById(body.serviceId, user.organizationId);
    if (!service) throw AppError.notFound(`Service ${body.serviceId}`);
    const normalizeRepo = (value: string) => value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').toLowerCase();
    if (normalizeRepo(service.repository) !== normalizeRepo(linkedChange.repository)) {
      throw AppError.conflict('The selected service is not registered to the repository associated with this pull request.');
    }

    const rolloutName = `cg-${service.id.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 50)}`;
    const rollout = await argoClient.createOrUpdateRollout({
      name: rolloutName,
      namespace: provider.namespace,
      changeId: linkedChange.id,
      organizationId: user.organizationId,
      serviceId: service.id,
      repository: linkedChange.repository,
      prNumber: linkedChange.number,
      commitHash: linkedChange.commitHash,
      image: body.image!,
      stableServiceName: body.stableServiceName!,
      replicas: body.replicas!,
      stages: linkedChange.policyRecommendation?.stages || [5, 25, 50, 100],
      containerName: body.containerName,
      port: body.port,
    });
    const telemetryResult = await prometheusClient.resolveTelemetry(
      user.organizationId,
      linkedChange.id,
      service.name
    );

    const stages = linkedChange?.policyRecommendation?.stages || [5, 25, 50, 100];
    const initialTraffic = rollout.currentTrafficPct;

    let created: DeploymentRecord;
    try {
      created = await DeploymentsRepository.create({
      organizationId: user.organizationId,
      serviceId: service.id,
      serviceName: service.name,
      serviceTier: service.tier,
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
      health: 'UNKNOWN',
      changeId: linkedChange.id,
      changeTitle: linkedChange.title,
      changeAuthor: linkedChange.author.name || linkedChange.author.username,
      repository: linkedChange.repository,
      commitHash: linkedChange.commitHash,
      rolloutName,
      rolloutNamespace: rollout.namespace,
      containerImage: body.image,
      previousImage: body.previousImage,
      stableServiceName: body.stableServiceName,
      rolloutPhase: rollout.phase,
      stableRevision: rollout.stableRevision,
      canaryRevision: rollout.canaryRevision,
      progressionMode: rollout.progressionMode,
      replicas: rollout.replicas,
      providerStatus: provider.mode,
      telemetryStatus: telemetryResult.source,
      currentTelemetry: {
        errorRate: telemetryResult.telemetry?.errorRate ?? null,
        p95Latency: telemetryResult.telemetry?.p95Latency ?? null,
        requestsPerMinute: telemetryResult.telemetry?.requestsPerMinute ?? null,
        cpuUtilization: telemetryResult.telemetry?.cpuUtilization ?? null,
        memoryUtilization: telemetryResult.telemetry?.memoryUtilization ?? null,
      },
      signals: (linkedChange?.policyRecommendation?.requiredSignals || []).map((sig, idx) => ({
        id: `sig-${idx + 1}`,
        name: sig.name,
        description: `Configured threshold (${sig.operator} ${sig.threshold})`,
        metricKey: sig.metric,
        operator: sig.operator,
        threshold: Number.parseFloat(String(sig.threshold)) || 1,
        currentValue: null,
        unit: sig.metric.includes('latency') ? 'ms' : sig.metric.includes('pct') ? '%' : '',
        status: 'WARNING' as const,
        evaluatedAt: new Date().toISOString(),
      })),
      });
    } catch (error) {
      // If persistence fails after the Kubernetes API accepted the new workload, ask Argo to
      // abort it so an untracked canary is not left running. Preserve the persistence error.
      try { await argoClient.abortRollout(rolloutName, rollout.namespace); } catch { /* report original persistence failure */ }
      throw error;
    }

    await AuditWriter.record({
      organizationId: user.organizationId,
      actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
      action: 'DEPLOYMENT_STARTED',
      actionTitle: `Canary Rollout Started (${initialTraffic == null ? 'replica-based' : `${initialTraffic}%`})`,
      resource: { type: 'DEPLOYMENT', id: created.id, name: `${body.serviceName} (${body.version})` },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `Created Argo Rollout ${rollout.name} in namespace ${rollout.namespace} for ${body.serviceName} version ${body.version}. Progression mode: ${rollout.progressionMode}.`,
      metadata: {
        environment: body.environment,
        providerStatus: provider.mode,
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
    const rolloutName = await this.rolloutNameFor(deployment);

    // Run telemetry & verification pre-check
    const evalResult = await VerificationEngine.evaluateDeployment(id, 60000, user.organizationId);
    if (evalResult.telemetryStatus !== 'LIVE_VERIFIED' && !config.isTestRuntime) {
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
      const liveRollout = await argoClient.promoteRollout(rolloutName, deployment.rolloutNamespace);
      const promotionConfirmed = liveRollout.phase === 'Healthy' && Boolean(liveRollout.stableRevision) && liveRollout.stableRevision === liveRollout.canaryRevision;
      const promoted = await DeploymentsRepository.updateState(
        id,
        promotionConfirmed ? 'PROMOTED' : 'PROMOTING',
        {
          currentTrafficPercentage: liveRollout.currentTrafficPct,
          targetTrafficPercentage: liveRollout.currentTrafficPct,
          currentStageIndex: promotionConfirmed ? stages.length - 1 : deployment.currentStageIndex,
          health: promotionConfirmed ? 'HEALTHY' : 'UNKNOWN',
          rolloutPhase: liveRollout.phase,
          stableRevision: liveRollout.stableRevision,
          canaryRevision: liveRollout.canaryRevision,
          replicas: liveRollout.replicas,
          ...(promotionConfirmed ? { completedAt: new Date().toISOString() } : {}),
        },
        user.organizationId
      );

      await AuditWriter.record({
        organizationId: deployment.organizationId,
        actor: { name: user.name, type: 'USER', email: user.email },
        action: 'DEPLOYMENT_PROMOTED',
        actionTitle: promotionConfirmed ? 'Argo Rollout Promotion Confirmed' : 'Full Promotion Requested',
        resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
        result: promotionConfirmed ? 'SUCCESS' : 'WARNING',
        source: 'ARGO_CONTROLLER',
        details: promotionConfirmed ? 'Argo Rollouts reports a healthy rollout with the canary revision stable.' : 'Promotion was accepted; waiting for Argo Rollouts to reconcile the stable revision.',
      });

      return promoted;
    }

    const nextTrafficPct = stages[nextStageIndex];
    const liveRollout = await argoClient.resumeRollout(rolloutName, deployment.rolloutNamespace);

    const updated = await DeploymentsRepository.updateState(
      id,
      'MONITORING',
      {
        currentTrafficPercentage: liveRollout.currentTrafficPct,
        targetTrafficPercentage: liveRollout.currentTrafficPct,
        currentStageIndex: nextStageIndex,
        health: deployment.telemetryStatus === 'LIVE_VERIFIED' ? 'HEALTHY' : 'WARNING',
        rolloutPhase: liveRollout.phase,
        stableRevision: liveRollout.stableRevision,
        canaryRevision: liveRollout.canaryRevision,
        replicas: liveRollout.replicas,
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
    const rolloutName = await this.rolloutNameFor(deployment);
    const reason = body.reason || 'Paused by operator via console';

    const liveRollout = await argoClient.pauseRollout(rolloutName, reason, deployment.rolloutNamespace);

    const updated = await DeploymentsRepository.updateState(
      id,
      'PAUSED',
      {
        pausedReason: reason,
        health: config.isTestRuntime ? 'WARNING' : 'UNKNOWN',
        rolloutPhase: liveRollout.phase,
        stableRevision: liveRollout.stableRevision,
        canaryRevision: liveRollout.canaryRevision,
        replicas: liveRollout.replicas,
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
    const rolloutName = await this.rolloutNameFor(deployment);
    const targetVersion = body.targetVersion || deployment.previousVersion;
    const reason = body.reason || 'Manual rollback initiated via console';

    if (!deployment.previousImage && !config.isTestRuntime) throw AppError.conflict('Rollback is unavailable because no previous stable image was recorded for this rollout.');
    const rollbackOutcome = await argoClient.rollbackRollout(
      rolloutName,
      deployment.previousImage || 'test-only',
      deployment.rolloutNamespace
    );

    const updated = await DeploymentsRepository.updateState(
      id,
      config.isTestRuntime ? 'ROLLED_BACK' : 'ROLLING_BACK',
      {
        expectedStatus: body.expectedStatus,
        rollbackReason: reason,
        currentTrafficPercentage: config.isTestRuntime ? 0 : null,
        targetTrafficPercentage: null,
        health: config.isTestRuntime ? 'HEALTHY' : 'UNKNOWN',
        containerImage: deployment.previousImage,
        rolloutPhase: rollbackOutcome.phase,
        stableRevision: rollbackOutcome.stableRevision,
        canaryRevision: rollbackOutcome.canaryRevision,
        replicas: rollbackOutcome.replicas,
        ...(config.isTestRuntime ? { completedAt: new Date().toISOString() } : {}),
      },
      user.organizationId
    );

    // Create Incident record
    await db.createIncident({
      organization_id: deployment.organizationId,
      code: `INC-${Math.floor(100 + Math.random() * 900)}`,
      title: `Rollback: ${deployment.serviceName} ${config.isTestRuntime ? 'rolled back' : 'rollback initiated'} to ${targetVersion}`,
      severity: 'SEV-2',
      status: config.isTestRuntime ? 'CONTAINED' : 'MITIGATING',
      related_deployment_id: deployment.id,
      related_change_id: deployment.changeId,
      rca_summary: reason,
      rca_trigger: reason,
      rca_contained_by: config.isTestRuntime ? 'Automated test rollback' : 'Previous image update issued to Argo Rollouts; stable state is pending.',
      rca_recommendation: 'Check recent commits for regressions before re-attempting rollout.',
      peak_error_rate: deployment.currentTelemetry.errorRate == null ? 'Unknown' : `${deployment.currentTelemetry.errorRate}%`,
      peak_p95_latency: deployment.currentTelemetry.p95Latency == null ? 'Unknown' : `${deployment.currentTelemetry.p95Latency}ms`,
      impacted_requests: 0,
      impacted_users: 0,
    });

    await AuditWriter.record({
      organizationId: deployment.organizationId,
      actor: { name: user.name, type: 'USER', email: user.email },
      action: 'ROLLBACK_EXECUTED',
      actionTitle: config.isTestRuntime ? `Automated Rollback to ${targetVersion}` : `Rollback to ${targetVersion} Initiated`,
      resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
      result: config.isTestRuntime ? 'SUCCESS' : 'WARNING',
      source: 'WEB_CONSOLE',
      details: config.isTestRuntime ? reason : `${reason} Kubernetes accepted the previous image update; rollback reconciliation is pending.`,
    });

    return updated;
  }

  public static async abortDeployment(
    id: string,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<DeploymentRecord> {
    const deployment = await this.getDeploymentById(id, user.organizationId);
    const rolloutName = await this.rolloutNameFor(deployment);

    const liveRollout = await argoClient.abortRollout(rolloutName, deployment.rolloutNamespace);

    const updated = await DeploymentsRepository.updateState(
      id,
      liveRollout.phase === 'Aborted' ? 'ABORTED' : 'ABORTING',
      {
        currentTrafficPercentage: liveRollout.currentTrafficPct,
        targetTrafficPercentage: liveRollout.currentTrafficPct,
        health: 'UNKNOWN',
        rolloutPhase: liveRollout.phase,
        stableRevision: liveRollout.stableRevision,
        canaryRevision: liveRollout.canaryRevision,
        replicas: liveRollout.replicas,
        ...(liveRollout.phase === 'Aborted' ? { completedAt: new Date().toISOString() } : {}),
      },
      user.organizationId
    );
    await AuditWriter.record({
      organizationId: deployment.organizationId,
      actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
      action: 'DEPLOYMENT_ABORTED',
      actionTitle: liveRollout.phase === 'Aborted' ? 'Argo Rollout Aborted' : 'Argo Rollout Abort Requested',
      resource: { type: 'DEPLOYMENT', id: deployment.id, name: `${deployment.serviceName} (${deployment.version})` },
      result: liveRollout.phase === 'Aborted' ? 'SUCCESS' : 'WARNING',
      source: 'ARGO_CONTROLLER',
      details: liveRollout.phase === 'Aborted' ? 'Argo Rollouts confirmed the update was aborted.' : 'Abort was accepted by Kubernetes; controller reconciliation is pending.',
    });
    return updated;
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
