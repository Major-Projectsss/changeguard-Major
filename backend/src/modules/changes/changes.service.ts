import crypto from 'node:crypto';
import { db } from '../../db/index.js';
import { AppError } from '../../errors/AppError.js';
import { AuditWriter } from '../../services/auditWriter.js';
import { PolicyEngine } from '../../services/policyEngine.js';
import { RiskScoringEngine } from '../../services/riskScorer.js';
import { ChangesRepository } from './changes.repository.js';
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
    const { title, repository, authorName, files, sqlContent } = body;
    const blastInputs = await db.buildBlastRadiusInputs(user.organizationId, repository);

    const analysis = RiskScoringEngine.analyze(
      {
        title,
        repository,
        author: {
          name: authorName || user.name,
          username: user.email.split('@')[0],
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

    const prNumber = Math.floor(2000 + Math.random() * 8000);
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

    const created = await ChangesRepository.create({
      organization_id: user.organizationId,
      number: prNumber,
      external_id: String(prNumber),
      title,
      type: 'PULL_REQUEST',
      author: {
        name: authorName || user.name,
        username: user.email.split('@')[0],
      },
      repository,
      branch: {
        source: 'feature-branch',
        target: 'main',
      },
      commitHash: crypto.randomUUID().replace(/-/g, '').slice(0, 10),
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
      environment: 'PRODUCTION',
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
    });

    for (const evalRec of policyEvalSummary.evaluations) {
      evalRec.changeId = created.id;
      await db.savePolicyEvaluation(evalRec);
    }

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
