import crypto from 'node:crypto';
import { db, DbChange } from '../../db/index.js';
import {
  getServicesCollection,
  isMongoConnected,
} from '../../db/mongo.js';
import { AppError } from '../../errors/AppError.js';
import { AuditWriter } from '../../services/auditWriter.js';
import {
  GitHubAppClient,
  GitHubChangedFile,
  GitHubPullRequestContext,
  githubAppClient,
  parseGitHubPatchToDiffFile,
} from '../../services/githubAppClient.js';
import { PolicyEngine } from '../../services/policyEngine.js';
import { RiskScoringEngine } from '../../services/riskScorer.js';
import { RegisterGitHubRepoBody, WebhookResponse } from './webhook.types.js';

export interface ResolvedRepoMapping {
  organizationId: string;
  installationId?: string;
  serviceId?: string;
  environment?: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';
}

export class WebhookService {
  public static verifySignature(
    rawPayload: Buffer | string,
    signature: string,
    secret: string
  ): void {
    if (!secret) {
      throw new AppError(
        500,
        'WEBHOOK_SECRET_NOT_CONFIGURED',
        'GITHUB_WEBHOOK_SECRET is not configured'
      );
    }

    if (!signature || !signature.trim()) {
      throw new AppError(
        401,
        'MISSING_WEBHOOK_SIGNATURE',
        'Missing X-Hub-Signature-256 webhook signature header'
      );
    }

    const payloadBuffer = Buffer.isBuffer(rawPayload)
      ? rawPayload
      : Buffer.from(rawPayload, 'utf8');

    const hmac = crypto.createHmac('sha256', secret);
    const expectedDigest = `sha256=${hmac.update(payloadBuffer).digest('hex')}`;

    const sigBuffer = Buffer.from(signature.trim(), 'utf8');
    const expectedBuffer = Buffer.from(expectedDigest, 'utf8');

    if (
      sigBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(sigBuffer, expectedBuffer)
    ) {
      throw new AppError(
        401,
        'INVALID_WEBHOOK_SIGNATURE',
        'HMAC-SHA256 signature verification failed'
      );
    }
  }

  public static async acquireDelivery(params: {
    deliveryId: string;
    event: string;
    action: string;
    repository: string;
    prNumber?: number;
  }): Promise<boolean> {
    if (!params.deliveryId) return true;

    const result = await db.tryAcquireWebhookDelivery({
      deliveryId: params.deliveryId,
      event: params.event,
      action: params.action,
      repository: params.repository,
      prNumber: params.prNumber,
      status: 'RECEIVED',
      receivedAt: new Date().toISOString(),
    });

    return result.acquired;
  }

  private static extractExplicitOrgId(record: unknown): string | null {
    if (!record || typeof record !== 'object') return null;
    const obj = record as Record<string, any>;
    const candidate =
      obj.organization_id ??
      obj.organizationId ??
      obj.config?.organization_id ??
      obj.config?.organizationId;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
    return null;
  }

  public static async tryResolveOrganizationForRepository(
    repoName: string
  ): Promise<ResolvedRepoMapping | null> {
    if (!repoName || !repoName.trim()) return null;
    const normalizedRepo = repoName.trim().toLowerCase();
    const escapedRepo = normalizedRepo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 1. Check dedicated github_repositories mappings in MongoDB / memory
    const repoMapping = await db.findGitHubRepositoryMapping(normalizedRepo);
    if (repoMapping && repoMapping.organizationId) {
      return {
        organizationId: repoMapping.organizationId,
        installationId: repoMapping.installationId,
        serviceId: repoMapping.serviceId,
        environment: repoMapping.environment,
      };
    }

    // 2. Check registered services (MongoDB first, then in-memory store)
    if (isMongoConnected()) {
      const servicesCol = getServicesCollection();
      if (servicesCol) {
        const matchedService = await servicesCol.findOne({
          repository: { $regex: `^${escapedRepo}$`, $options: 'i' },
        });
        const serviceOrgId = this.extractExplicitOrgId(matchedService);
        if (serviceOrgId) {
          return {
            organizationId: serviceOrgId,
            serviceId: (matchedService as any).id,
            environment: (matchedService as any).environment,
          };
        }
      }
    }

    const inMemoryService = db.fullServices.find(
      (s) => typeof s.repository === 'string' && s.repository.trim().toLowerCase() === normalizedRepo
    );
    const inMemoryServiceOrgId = this.extractExplicitOrgId(inMemoryService);
    if (inMemoryServiceOrgId) {
      return {
        organizationId: inMemoryServiceOrgId,
        serviceId: inMemoryService?.id,
        environment: inMemoryService?.environment,
      };
    }

    // 3. Check CONNECTED integrations for an explicit repository & organization mapping
    const integrations = await db.listConnectedIntegrationsAllOrgs();
    for (const integration of integrations) {
      if (integration.status !== 'CONNECTED') continue;
      const cfgRepo = integration.config?.repository;
      const cfgRepos = integration.config?.repositories;
      const matchesSingleRepo =
        typeof cfgRepo === 'string' && cfgRepo.trim().toLowerCase() === normalizedRepo;
      const matchesRepoList =
        Array.isArray(cfgRepos) &&
        cfgRepos.some(
          (r: unknown) => typeof r === 'string' && r.trim().toLowerCase() === normalizedRepo
        );

      if (matchesSingleRepo || matchesRepoList) {
        const integrationOrgId = this.extractExplicitOrgId(integration);
        if (integrationOrgId) {
          return {
            organizationId: integrationOrgId,
            installationId: integration.config?.installationId
              ? String(integration.config.installationId)
              : undefined,
          };
        }
      }
    }

    return null;
  }

  public static async resolveOrganizationForRepository(
    repoName: string
  ): Promise<ResolvedRepoMapping> {
    const resolved = await this.tryResolveOrganizationForRepository(repoName);
    if (!resolved) {
      throw AppError.badRequest(
        `No explicit organization mapping configured for repository '${repoName}'. Map the repository under GitHub Repositories or Connected Integrations before sending webhooks.`
      );
    }
    return resolved;
  }

  public static async recordRejectedWebhookAudit(params: {
    deliveryId?: string;
    event: string;
    repoName: string;
    reason: string;
  }): Promise<void> {
    try {
      const resolved = params.repoName
        ? await this.tryResolveOrganizationForRepository(params.repoName)
        : null;
      if (!resolved?.organizationId) {
        return;
      }

      if (params.deliveryId) {
        await db.updateWebhookDelivery(params.deliveryId, {
          status: 'REJECTED',
          organizationId: resolved.organizationId,
          error: params.reason,
          processedAt: new Date().toISOString(),
        });
      }

      await AuditWriter.record({
        organizationId: resolved.organizationId,
        correlationId: params.deliveryId,
        actor: { name: 'GitHub Webhook Gateway', type: 'SYSTEM' },
        action: 'WEBHOOK_REJECTED',
        actionTitle: `Rejected GitHub ${params.event} webhook`,
        resource: {
          type: 'WEBHOOK',
          id: params.deliveryId || 'unsigned-webhook',
          name: params.repoName || 'unknown-repository',
        },
        result: 'FAILED',
        source: 'GITHUB_WEBHOOK',
        details: params.reason,
      });
    } catch {
      // Never mask original 401 error if audit write fails
    }
  }

  public static async processGithubWebhook(
    event: string,
    payload: Record<string, any>,
    deliveryId?: string,
    clientOverride?: GitHubAppClient
  ): Promise<WebhookResponse> {
    const client = clientOverride || githubAppClient;

    if (event !== 'pull_request') {
      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'IGNORED',
          processedAt: new Date().toISOString(),
        });
      }
      return { status: 'unhandled_event', event, deliveryId };
    }

    if (!payload || typeof payload !== 'object') {
      throw AppError.badRequest('Webhook payload must be a valid JSON object');
    }

    const pr = payload.pull_request || payload;
    const action = String(payload.action || 'opened').trim();

    const rawRepoName =
      payload.repository?.full_name ?? pr.head?.repo?.full_name ?? pr.base?.repo?.full_name;
    if (typeof rawRepoName !== 'string' || !rawRepoName.trim()) {
      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'FAILED',
          error: 'Repository full_name is required in pull request payload',
          processedAt: new Date().toISOString(),
        });
      }
      throw AppError.badRequest('Repository full_name is required in pull request payload');
    }
    const repoName = rawRepoName.trim();

    const prNumber = pr.number;
    if (typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber <= 0) {
      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'FAILED',
          error: 'Valid positive integer pull request number is required',
          processedAt: new Date().toISOString(),
        });
      }
      throw AppError.badRequest('Valid positive integer pull request number is required');
    }

    let resolved: ResolvedRepoMapping;
    try {
      resolved = await this.resolveOrganizationForRepository(repoName);
    } catch (err) {
      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'FAILED',
          error: err instanceof Error ? err.message : 'Unmapped repository',
          processedAt: new Date().toISOString(),
        });
      }
      throw err;
    }

    const orgId = resolved.organizationId;
    if (deliveryId) {
      await db.updateWebhookDelivery(deliveryId, {
        status: 'PROCESSING',
        organizationId: orgId,
        prNumber,
      });
    }

    await AuditWriter.record({
      organizationId: orgId,
      correlationId: deliveryId,
      actor: {
        name: pr.user?.login || 'GitHub Webhook',
        type: 'SYSTEM',
      },
      action: 'WEBHOOK_RECEIVED',
      actionTitle: `Received GitHub pull_request.${action} for ${repoName} #${prNumber}`,
      resource: {
        type: 'WEBHOOK',
        id: deliveryId || `${repoName}#${prNumber}`,
        name: `${repoName} PR #${prNumber}`,
      },
      result: 'SUCCESS',
      source: 'GITHUB_WEBHOOK',
      details: `Processing pull_request (${action}) webhook event for ${repoName} #${prNumber}.`,
      metadata: { event, action, repository: repoName, prNumber, deliveryId },
    });

    const supportedActions = new Set(['opened', 'synchronize', 'reopened', 'closed']);
    if (!supportedActions.has(action)) {
      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'IGNORED',
          processedAt: new Date().toISOString(),
        });
      }
      return { status: 'ignored', action, deliveryId };
    }

    // Handle PR close / merge lifecycle
    if (action === 'closed') {
      const existing = await db.findChangeByRepoAndNumber(orgId, repoName, prNumber);
      const isMerged = Boolean(pr.merged || pr.merged_at);
      const nextStatus: DbChange['status'] = isMerged ? 'MERGED' : 'REJECTED';

      let updatedChangeId: string | undefined;
      if (existing) {
        const updated = await db.updateChangeStatus(existing.id, nextStatus, orgId, {
          body: typeof pr.body === 'string' ? pr.body : existing.github?.body,
          state: 'closed',
          merged: isMerged,
          closedAt: pr.closed_at || existing.github?.closedAt,
          mergedAt: pr.merged_at || existing.github?.mergedAt,
          updatedAt: pr.updated_at || new Date().toISOString(),
          headSha: pr.head?.sha || existing.github?.headSha || existing.commitHash,
        });
        updatedChangeId = updated?.id;
      }

      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'PROCESSED',
          changeId: updatedChangeId,
          processedAt: new Date().toISOString(),
        });
      }

      await AuditWriter.record({
        organizationId: orgId,
        correlationId: deliveryId,
        actor: {
          name: pr.merged_by?.login || pr.user?.login || 'GitHub',
          type: 'SYSTEM',
        },
        action: isMerged ? 'PR_ANALYZED' : 'CHANGE_BLOCKED',
        actionTitle: isMerged
          ? `PR #${prNumber} merged in ${repoName}`
          : `PR #${prNumber} closed without merge in ${repoName}`,
        resource: {
          type: 'CHANGE',
          id: updatedChangeId || `${repoName}#${prNumber}`,
          name: existing?.title || pr.title || `PR #${prNumber}`,
        },
        result: isMerged ? 'SUCCESS' : 'WARNING',
        source: 'GITHUB_WEBHOOK',
        details: isMerged
          ? `Pull request #${prNumber} merged; its merge state was recorded. Deployment status remains independent.`
          : `Pull request #${prNumber} closed without merge; Change status updated to REJECTED.`,
      });

      return {
        status: 'processed',
        action,
        number: prNumber,
        changeId: updatedChangeId,
        deliveryId,
      };
    }

    // opened / synchronize / reopened -> fetch real PR details, files & commits via GitHub API
    const [owner, repo] = repoName.split('/');
    if (!owner || !repo) {
      throw AppError.badRequest(`Invalid GitHub repository full_name '${repoName}'`);
    }

    const payloadInstallationId = payload.installation?.id
      ? String(payload.installation.id)
      : undefined;

    let prContext: GitHubPullRequestContext;
    try {
      const effectiveInstallationId = await client.resolveInstallationIdForRepository(
        owner,
        repo,
        resolved.installationId || payloadInstallationId
      );

      prContext = await client.fetchPullRequestContext(
        owner,
        repo,
        prNumber,
        effectiveInstallationId
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'GitHub API fetch failed';
      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'FAILED',
          error: message,
          processedAt: new Date().toISOString(),
        });
      }
      await AuditWriter.record({
        organizationId: orgId,
        correlationId: deliveryId,
        actor: { name: 'GitHub App Client', type: 'SYSTEM' },
        action: 'GITHUB_API_ERROR',
        actionTitle: `Failed to fetch PR #${prNumber} from GitHub (${repoName})`,
        resource: {
          type: 'WEBHOOK',
          id: deliveryId || `${repoName}#${prNumber}`,
          name: `${repoName} PR #${prNumber}`,
        },
        result: 'FAILED',
        source: 'GITHUB_WEBHOOK',
        details: message,
      });
      throw err;
    }

    const fetchedPr = prContext.pullRequest;
    const files: GitHubChangedFile[] = prContext.files;
    if (!Array.isArray(files) || files.length === 0) {
      const msg = `GitHub API returned zero changed files for ${repoName} PR #${prNumber}`;
      if (deliveryId) {
        await db.updateWebhookDelivery(deliveryId, {
          status: 'FAILED',
          error: msg,
          processedAt: new Date().toISOString(),
        });
      }
      await AuditWriter.record({
        organizationId: orgId,
        correlationId: deliveryId,
        actor: { name: 'GitHub App Client', type: 'SYSTEM' },
        action: 'PR_ANALYSIS_FAILED',
        actionTitle: `PR #${prNumber} contains no analyzable file changes`,
        resource: {
          type: 'CHANGE',
          id: `${repoName}#${prNumber}`,
          name: fetchedPr.title,
        },
        result: 'FAILED',
        source: 'GITHUB_WEBHOOK',
        details: msg,
      });
      throw AppError.badRequest(msg);
    }

    await AuditWriter.record({
      organizationId: orgId,
      correlationId: deliveryId,
      actor: { name: 'GitHub App Client', type: 'SYSTEM' },
      action: 'PR_FETCHED',
      actionTitle: `Fetched PR #${prNumber} (${files.length} changed file(s)) from GitHub`,
      resource: {
        type: 'CHANGE',
        id: `${repoName}#${prNumber}`,
        name: fetchedPr.title,
      },
      result: 'SUCCESS',
      source: 'GITHUB_WEBHOOK',
      details: `Fetched ${files.length} changed file(s) and ${prContext.commits.length} commit(s) for ${repoName} PR #${prNumber}.`,
      metadata: {
        filesCount: files.length,
        commitsCount: prContext.commits.length,
        headSha: fetchedPr.head.sha,
      },
    });

    const diffs =
      prContext.diffs.length > 0 ? prContext.diffs : files.map(parseGitHubPatchToDiffFile);

    const sqlContent = files
      .filter((f) => /\.sql$|\/migrations\//i.test(f.filename) && f.patch)
      .map((f) => f.patch!)
      .join('\n');

    // Load actual organization-scoped services, dependencies & history from MongoDB
    const blastInputs = await db.buildBlastRadiusInputs(orgId, repoName);
    const serviceId = resolved.serviceId || blastInputs.rootServiceId;

    const username = fetchedPr.user.login;
    const authorName = fetchedPr.user.name?.trim() || username;
    const targetEnvironment =
      resolved.environment ||
      (fetchedPr.base.ref === 'staging'
        ? 'STAGING'
        : fetchedPr.base.ref === 'develop' || fetchedPr.base.ref === 'dev'
          ? 'DEVELOPMENT'
          : 'PRODUCTION');

    const analysisOutput = RiskScoringEngine.analyze(
      {
        title: fetchedPr.title,
        repository: repoName,
        author: {
          name: authorName,
          username,
          isAiAgent: fetchedPr.user.type === 'Bot',
        },
        files: files.map((f) => ({
          filename: f.filename,
          additions: f.additions,
          deletions: f.deletions,
          patch: f.patch,
        })),
        sqlContent: sqlContent || undefined,
        serviceId,
        hasDependencyData: blastInputs.hasDependencyData,
      },
      blastInputs.services,
      blastInputs.dependencies,
      blastInputs.history
    );

    const isSecuritySensitive = files.some((f) =>
      /\b(auth|secrets|cert|ssl|crypto|token|jwt|rbac|credentials)\b/i.test(f.filename)
    );
    const hasDbMigration = files.some((f) => /\.sql$|\/migrations\//i.test(f.filename));
    const hasTestFiles = files.some((f) => /\b(test|spec|__tests__)\b/i.test(f.filename));
    const totalLineChurn = files.reduce((s, f) => s + f.additions + f.deletions, 0);

    const [orgPolicies, orgSettings] = await Promise.all([
      db.listPolicies(orgId),
      db.getSettings(orgId),
    ]);

    const policyEvalSummary = PolicyEngine.evaluatePoliciesForChange({
      organizationId: orgId,
      policies: orgPolicies,
      context: {
        risk_score: analysisOutput.score,
        risk_level: analysisOutput.level,
        has_db_migration: hasDbMigration,
        is_security_sensitive: isSecuritySensitive,
        critical_service_impact: analysisOutput.impact.affectedServices.some(
          (s) => s.tier === 'TIER_1'
        ),
        blast_radius_score: analysisOutput.impact.overallScore,
        change_size_lines: totalLineChurn,
        has_test_files: hasTestFiles,
        environment: targetEnvironment,
        service_tier: analysisOutput.impact.affectedServices[0]?.tier || 'TIER_2',
      },
      riskScoreThreshold: orgSettings.general.riskScoreThreshold || 75,
      repository: repoName,
      prNumber,
    });

    let derivedStatus: DbChange['status'] = 'CANARY_RECOMMENDED';
    if (policyEvalSummary.decision === 'BLOCK') {
      derivedStatus = 'POLICY_BLOCKED';
    } else if (
      policyEvalSummary.decision === 'PAUSE' ||
      policyEvalSummary.requiredApprovals > 0 ||
      analysisOutput.policyRecommendation.humanApprovalRequired
    ) {
      derivedStatus = 'AWAITING_REVIEW';
    }

    const totalAdditions = files.reduce((s, f) => s + f.additions, 0);
    const totalDeletions = files.reduce((s, f) => s + f.deletions, 0);

    const { change: savedChange } = await db.upsertChangeByRepoAndNumber(
      orgId,
      repoName,
      prNumber,
      {
        organization_id: orgId,
        number: prNumber,
        external_id: String(fetchedPr.id || prNumber),
        title: fetchedPr.title,
        type: fetchedPr.user.type === 'Bot' ? 'AI_GENERATED' : 'PULL_REQUEST',
        author: {
          name: authorName,
          username,
          avatar: fetchedPr.user.avatar_url || '',
          isAiAgent: fetchedPr.user.type === 'Bot',
        },
        repository: repoName,
        branch: {
          source: fetchedPr.head.ref,
          target: fetchedPr.base.ref,
        },
        commitHash: fetchedPr.head.sha,
        risk: {
          score: analysisOutput.score,
          level: analysisOutput.level,
          confidence: analysisOutput.confidence,
          summary: analysisOutput.summary,
          reasons: analysisOutput.reasons,
          factors: analysisOutput.factors,
        },
        analysis: analysisOutput.analysis,
        impact: analysisOutput.impact,
        historicalSimilarity: analysisOutput.historicalSimilarity,
        policyRecommendation: {
          ...analysisOutput.policyRecommendation,
          humanApprovalRequired:
            policyEvalSummary.requiredApprovals > 0 ||
            analysisOutput.policyRecommendation.humanApprovalRequired,
          suggestedAction:
            policyEvalSummary.decision === 'BLOCK'
              ? 'BLOCK'
              : policyEvalSummary.decision === 'PAUSE'
                ? 'APPROVE_POLICY'
                : analysisOutput.policyRecommendation.suggestedAction,
        },
        filesChangedCount: files.length,
        additions: totalAdditions,
        deletions: totalDeletions,
        status: derivedStatus,
        environment: targetEnvironment,
        diffs,
        externalUrl: fetchedPr.html_url,
        github: {
          body: fetchedPr.body,
          state: fetchedPr.state,
          merged: Boolean(fetchedPr.merged || fetchedPr.merged_at),
          draft: Boolean(fetchedPr.draft),
          createdAt: fetchedPr.created_at,
          updatedAt: fetchedPr.updated_at,
          closedAt: fetchedPr.closed_at,
          mergedAt: fetchedPr.merged_at,
          baseSha: fetchedPr.base.sha,
          headSha: fetchedPr.head.sha,
        },
        commits: prContext.commits.map((commit) => ({
          sha: commit.sha,
          message: commit.commit.message,
          authorName: commit.commit.author?.name,
          authorEmail: commit.commit.author?.email,
          authoredAt: commit.commit.author?.date,
          login: commit.author?.login,
          avatarUrl: commit.author?.avatar_url,
        })),
        policyEvaluation: {
          decision: policyEvalSummary.decision,
          reason: policyEvalSummary.reason,
          evaluatedAt: policyEvalSummary.evaluatedAt,
          requiredApprovals: policyEvalSummary.requiredApprovals,
          policyEvaluations: policyEvalSummary.evaluations.map((e) => ({
            policyId: e.policyId,
            policyName: e.policyName,
            policyVersion: e.policyVersion,
            enforcementMode: e.enforcementMode,
            decision: e.decision,
            reason: e.reason,
            triggeredRulesCount: e.triggeredRules.length,
          })),
        },
      }
    );

    // Persist individual PolicyEvaluationRecords linked to the final change ID
    for (const evalRec of policyEvalSummary.evaluations) {
      evalRec.changeId = savedChange.id;
      await db.savePolicyEvaluation(evalRec);
    }

    // Refresh repository sync timestamp if registered
    const existingRepoMap = await db.findGitHubRepositoryMapping(repoName);
    if (existingRepoMap && existingRepoMap.organizationId === orgId) {
      await db.upsertGitHubRepositoryMapping({
        organizationId: orgId,
        fullName: existingRepoMap.fullName,
        owner: existingRepoMap.owner,
        name: existingRepoMap.name,
        installationId: existingRepoMap.installationId || resolved.installationId,
        defaultBranch: prContext.repository.default_branch || existingRepoMap.defaultBranch,
        environment: existingRepoMap.environment,
        serviceId: existingRepoMap.serviceId,
        serviceName: existingRepoMap.serviceName,
        webhookActive: true,
        lastSyncAt: new Date().toISOString(),
        lastDeliveryId: deliveryId,
      });
    }

    await AuditWriter.record({
      organizationId: orgId,
      correlationId: deliveryId,
      actor: { name: 'ChangeGuard Risk Engine', type: 'AI_AGENT' },
      action: 'PR_ANALYZED',
      actionTitle: `Risk Assessment Generated for PR #${prNumber}: ${analysisOutput.score}/100 (${analysisOutput.level})`,
      resource: {
        type: 'CHANGE',
        id: savedChange.id,
        name: `PR #${prNumber}: ${fetchedPr.title}`,
      },
      result: analysisOutput.level === 'CRITICAL' ? 'WARNING' : 'SUCCESS',
      source: 'GITHUB_WEBHOOK',
      details: analysisOutput.summary,
      metadata: {
        repository: repoName,
        prNumber,
        riskScore: analysisOutput.score,
        riskLevel: analysisOutput.level,
        hasDependencyData: blastInputs.hasDependencyData,
        filesChanged: files.length,
      },
    });

    await AuditWriter.record({
      organizationId: orgId,
      correlationId: deliveryId,
      actor: { name: 'ChangeGuard Policy Engine', type: 'POLICY_ENGINE' },
      action: policyEvalSummary.decision === 'BLOCK' ? 'CHANGE_BLOCKED' : 'POLICY_EVALUATED',
      actionTitle: `Policy Decision for PR #${prNumber}: ${policyEvalSummary.decision}`,
      resource: {
        type: 'CHANGE',
        id: savedChange.id,
        name: `PR #${prNumber}: ${fetchedPr.title}`,
      },
      result:
        policyEvalSummary.decision === 'BLOCK'
          ? 'WARNING'
          : policyEvalSummary.decision === 'PAUSE'
            ? 'WARNING'
            : 'SUCCESS',
      source: 'POLICY_ENGINE',
      details: policyEvalSummary.reason,
      metadata: {
        decision: policyEvalSummary.decision,
        requiredApprovals: policyEvalSummary.requiredApprovals,
        evaluationsCount: policyEvalSummary.evaluations.length,
      },
    });

    if (deliveryId) {
      await db.updateWebhookDelivery(deliveryId, {
        status: 'PROCESSED',
        changeId: savedChange.id,
        processedAt: new Date().toISOString(),
      });
    }

    return {
      status: 'processed',
      action,
      changeId: savedChange.id,
      number: savedChange.number,
      riskScore: savedChange.risk.score,
      riskLevel: savedChange.risk.level,
      policyDecision: policyEvalSummary.decision,
      policyReason: policyEvalSummary.reason,
      filesAnalyzed: files.length,
      hasDependencyData: blastInputs.hasDependencyData,
      statusCheckUrl: fetchedPr.html_url || `https://github.com/${repoName}/pull/${prNumber}`,
      deliveryId,
    };
  }

  public static async listDeliveries(orgId: string) {
    return db.listWebhookDeliveries(orgId);
  }

  public static async listRepositories(orgId: string, includeInstallationRepos = false) {
    const mapped = await db.listGitHubRepositoryMappings(orgId);
    if (!includeInstallationRepos || !githubAppClient.isConfigured()) {
      return { mapped, availableFromGitHub: [] as any[], githubAppConfigured: githubAppClient.isConfigured() };
    }

    try {
      const repos = await githubAppClient.listInstallationRepositories();
      return {
        mapped,
        availableFromGitHub: repos.map((r) => ({
          id: r.id,
          fullName: r.full_name,
          name: r.name,
          private: r.private,
          defaultBranch: r.default_branch,
          htmlUrl: r.html_url,
        })),
        githubAppConfigured: true,
      };
    } catch (err) {
      return {
        mapped,
        availableFromGitHub: [],
        githubAppConfigured: true,
        githubError: err instanceof Error ? err.message : 'Unable to fetch GitHub installation repositories',
      };
    }
  }

  public static async registerRepository(
    orgId: string,
    body: RegisterGitHubRepoBody,
    user: { id: string; name: string; email: string }
  ) {
    const fullName = body?.fullName?.trim();
    if (!fullName || !fullName.includes('/')) {
      throw AppError.badRequest('Repository fullName must be in owner/repo format');
    }
    const [owner, name] = fullName.split('/');

    const mapping = await db.upsertGitHubRepositoryMapping({
      organizationId: orgId,
      fullName: fullName.toLowerCase(),
      owner: owner.trim(),
      name: name.trim(),
      installationId: body.installationId?.trim() || undefined,
      defaultBranch: body.defaultBranch?.trim() || 'main',
      environment: body.environment || 'PRODUCTION',
      serviceId: body.serviceId?.trim() || undefined,
      serviceName: body.serviceName?.trim() || undefined,
      webhookActive: body.webhookActive ?? true,
    });

    await AuditWriter.record({
      organizationId: orgId,
      actor: { id: user.id, name: user.name, email: user.email, type: 'USER' },
      action: 'INTEGRATION_CONFIGURED',
      actionTitle: `Mapped GitHub repository ${mapping.fullName}`,
      resource: { type: 'INTEGRATION', id: mapping.id, name: mapping.fullName },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `Mapped GitHub repository ${mapping.fullName} (branch ${mapping.defaultBranch}, env ${mapping.environment}) to organization.`,
    });

    return mapping;
  }
}
