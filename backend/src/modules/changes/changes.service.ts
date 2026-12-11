import { db } from '../../db/index.js';
import { AppError } from '../../errors/AppError.js';
import { AuditWriter } from '../../services/auditWriter.js';
import { PolicyEngine } from '../../services/policyEngine.js';
import { RiskScoringEngine } from '../../services/riskScorer.js';
import { ChangesRepository } from './changes.repository.js';
import { githubAppClient } from '../../services/githubAppClient.js';
import { AnalyzeChangeBody, ChangeRecord, ListChangesQuery } from './changes.types.js';

export class ChangesService {
  public static async listChanges(orgId: string, query: ListChangesQuery) {
    const pageNum = query.page ? parseInt(query.page, 10) : 1;
    const limitNum = query.limit ? parseInt(query.limit, 10) : 20;

    const result = await ChangesRepository.list(orgId, {
      status: query.status,
      riskLevel: query.riskLevel,
      repository: query.repository,
      environment: query.environment,
      q: query.q,
      page: pageNum,
      limit: limitNum,
    });

    return {
      data: result.data,
      meta: {
        page: pageNum,
        limit: limitNum,
        total: result.total,
        totalPages: Math.ceil(result.total / limitNum) || 1,
      },
    };
  }

  public static async getChangeById(id: string, orgId: string): Promise<ChangeRecord> {
    const change = await ChangesRepository.findById(id, orgId);
    if (!change) {
      throw AppError.notFound(`Change with ID ${id}`);
    }
    return change;
  }

  public static async analyzeChange(
    body: AnalyzeChangeBody,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<ChangeRecord> {
    const repository = body.repository.trim();
    const [owner, repo] = repository.split('/');
    const repoMapping = (await db.listGitHubRepositoryMappings(user.organizationId)).find(
      (mapping) => mapping.fullName.toLowerCase() === repository.toLowerCase()
    );
    if (!repoMapping) {
      throw AppError.forbidden(`Repository ${repository} is not registered for this organization.`);
    }
    const context = await githubAppClient.fetchPullRequestContext(
      owner,
      repo,
      body.pullRequestNumber,
      repoMapping.installationId
    );
    const { pullRequest } = context;
    const files = context.files.map((file) => ({
      filename: file.filename,
      additions: file.additions,
      deletions: file.deletions,
      patch: file.patch,
    }));
    if (!files.length) {
      throw AppError.conflict(`GitHub returned no changed files for ${repository} pull request #${pullRequest.number}.`);
    }
    const sqlContent = files.filter((file) => file.filename.endsWith('.sql')).map((file) => file.patch || '').join('\n');
    const title = pullRequest.title;
    const authorName = pullRequest.user.name || pullRequest.user.login;
    const blastInputs = await db.buildBlastRadiusInputs(user.organizationId, repository);

    const analysis = RiskScoringEngine.analyze(
      {
        title,
        repository,
        author: {
          name: authorName || user.name,
          username: pullRequest.user.login,
        },
        files,
        sqlContent,
        serviceId: blastInputs.rootServiceId,
        hasDependencyData: blastInputs.hasDependencyData,
      },
      blastInputs.services,
      blastInputs.dependencies,
      blastInputs.history
    );

    const [orgPolicies, orgSettings] = await Promise.all([
      db.listPolicies(user.organizationId),
      db.getSettings(user.organizationId),
    ]);
    const defaultEnvironment = (['PRODUCTION', 'STAGING', 'DEVELOPMENT'] as const).find(
      (environment) => environment === orgSettings.general.defaultEnvironment
    ) || 'PRODUCTION';

    const prNumber = pullRequest.number;
    const isSecuritySensitive = files.some((f) =>
      /\b(auth|secrets|cert|ssl|crypto|token|jwt|rbac|credentials)\b/i.test(f.filename)
    );
    const hasDbMigration =
      files.some((f) => /\.sql$|\/migrations\//i.test(f.filename)) || Boolean(sqlContent);
    const totalLineChurn = files.reduce((s, f) => s + f.additions + f.deletions, 0);

    const policyEvalSummary = PolicyEngine.evaluatePoliciesForChange({
      organizationId: user.organizationId,
      policies: orgPolicies,
      context: {
        risk_score: analysis.score,
        risk_level: analysis.level,
        has_db_migration: hasDbMigration,
        is_security_sensitive: isSecuritySensitive,
        critical_service_impact: analysis.impact.affectedServices.some((s) => s.tier === 'TIER_1'),
        blast_radius_score: analysis.impact.overallScore,
        change_size_lines: totalLineChurn,
        environment: orgSettings.general.defaultEnvironment || 'PRODUCTION',
      },
      riskScoreThreshold: orgSettings.general.riskScoreThreshold || 75,
      repository,
      prNumber,
    });

    let status: ChangeRecord['status'] = 'CANARY_RECOMMENDED';
    if (policyEvalSummary.decision === 'BLOCK') {
      status = 'POLICY_BLOCKED';
    } else if (policyEvalSummary.decision === 'PAUSE' || policyEvalSummary.requiredApprovals > 0) {
      status = 'AWAITING_REVIEW';
    }

    const { change: created } = await db.upsertChangeByRepoAndNumber(
      user.organizationId,
      repository,
      prNumber,
      {
      organization_id: user.organizationId,
      number: prNumber,
      external_id: String(pullRequest.id),
      title,
      type: 'PULL_REQUEST',
      author: {
        name: authorName || user.name,
        username: pullRequest.user.login,
      },
      repository,
      branch: {
        source: pullRequest.head.ref,
        target: pullRequest.base.ref,
      },
      commitHash: pullRequest.head.sha,
      risk: {
        score: analysis.score,
        level: analysis.level,
        confidence: analysis.confidence,
        summary: analysis.summary,
        reasons: analysis.reasons,
        factors: analysis.factors,
      },
      analysis: analysis.analysis,
      impact: analysis.impact,
      historicalSimilarity: analysis.historicalSimilarity,
      policyRecommendation: analysis.policyRecommendation,
      filesChangedCount: files.length,
      additions: files.reduce((s, f) => s + f.additions, 0),
      deletions: files.reduce((s, f) => s + f.deletions, 0),
      status,
      environment: defaultEnvironment,
      diffs: context.diffs,
      externalUrl: pullRequest.html_url,
      github: {
        body: pullRequest.body,
        state: pullRequest.state,
        merged: Boolean(pullRequest.merged || pullRequest.merged_at),
        draft: Boolean(pullRequest.draft),
        createdAt: pullRequest.created_at,
        updatedAt: pullRequest.updated_at,
        closedAt: pullRequest.closed_at,
        mergedAt: pullRequest.merged_at,
        baseSha: pullRequest.base.sha,
        headSha: pullRequest.head.sha,
      },
      commits: context.commits.map((commit) => ({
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

    for (const evalRec of policyEvalSummary.evaluations) {
      evalRec.changeId = created.id;
      await db.savePolicyEvaluation(evalRec);
    }

    await AuditWriter.record({
      organizationId: user.organizationId,
      actor: { id: user.id, name: user.name, email: user.email, type: 'USER' },
      action: 'PR_FETCHED',
      actionTitle: `Fetched PR #${created.number} from GitHub`,
      resource: { type: 'CHANGE', id: created.id, name: created.title },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `Retrieved ${files.length} changed file(s) and ${context.commits.length} commit(s) from ${repository}.`,
      metadata: { repository, prNumber: created.number, filesCount: files.length, commitsCount: context.commits.length, headSha: pullRequest.head.sha },
    });

    await AuditWriter.record({
      organizationId: user.organizationId,
      actor: { id: user.id, name: user.name, email: user.email, type: 'USER' },
      action: 'PR_ANALYZED',
      actionTitle: `Analyzed Change PR #${created.number}: ${created.risk.score}/100 (${created.risk.level})`,
      resource: { type: 'CHANGE', id: created.id, name: created.title },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: created.risk.summary,
    });

    return created;
  }

  public static async approveChange(id: string, userId: string, orgId: string) {
    const result = await ChangesRepository.approve(id, userId, orgId);
    if (!result) {
      throw AppError.notFound(`Change with ID ${id}`);
    }
    return result;
  }

  public static async rejectChange(
    id: string,
    orgId: string,
    user?: { id: string; name: string; email: string }
  ): Promise<ChangeRecord> {
    const rejected = await ChangesRepository.updateStatus(id, 'REJECTED', orgId);
    if (!rejected) {
      throw AppError.notFound(`Change with ID ${id}`);
    }

    await AuditWriter.record({
      organizationId: orgId,
      actor: user
        ? { id: user.id, name: user.name, email: user.email, type: 'USER' }
        : { name: 'Operator', type: 'USER' },
      action: 'CHANGE_BLOCKED',
      actionTitle: `Blocked / Rejected Change PR #${rejected.number}`,
      resource: { type: 'CHANGE', id: rejected.id, name: rejected.title },
      result: 'WARNING',
      source: 'WEB_CONSOLE',
      details: `Change PR #${rejected.number} (${rejected.title}) was rejected and blocked from deployment.`,
    });

    return rejected;
  }

  public static async getEvaluationsForChange(id: string, orgId: string) {
    const change = await this.getChangeById(id, orgId);
    return db.listPolicyEvaluations(orgId, { changeId: change.id });
  }
}
