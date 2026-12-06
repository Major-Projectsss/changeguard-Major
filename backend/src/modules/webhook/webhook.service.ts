import crypto from 'node:crypto';
import { db } from '../../db/index.js';
import {
  getServicesCollection,
  isMongoConnected,
} from '../../db/mongo.js';
import { AppError } from '../../errors/AppError.js';
import { RiskScoringEngine } from '../../services/riskScorer.js';
import { WebhookResponse } from './webhook.types.js';

const seenDeliveryIds = new Set<string>();

interface ValidatedPrFile {
  filename: string;
  additions: number;
  deletions: number;
  patch?: string;
}

export class WebhookService {
  public static verifySignature(rawPayload: string, signature: string, secret: string) {
    if (!signature) return;
    const hmac = crypto.createHmac('sha256', secret);
    const digest = `sha256=${hmac.update(rawPayload).digest('hex')}`;

    const sigBuffer = Buffer.from(signature);
    const digestBuffer = Buffer.from(digest);
    if (sigBuffer.length !== digestBuffer.length || !crypto.timingSafeEqual(sigBuffer, digestBuffer)) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'HMAC-SHA256 signature verification failed');
    }
  }

  public static isDuplicateDelivery(deliveryId?: string): boolean {
    if (!deliveryId) return false;
    if (seenDeliveryIds.has(deliveryId)) return true;
    seenDeliveryIds.add(deliveryId);
    return false;
  }

  private static validateFiles(rawFiles: unknown): ValidatedPrFile[] {
    if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
      throw AppError.badRequest(
        'Changed files array is required in pull request payload; GitHub changed-file retrieval is not configured without explicit file metadata'
      );
    }

    return rawFiles.map((file, index) => {
      if (!file || typeof file !== 'object') {
        throw AppError.badRequest(`Invalid file entry at index ${index}`);
      }
      const f = file as Record<string, unknown>;
      if (typeof f.filename !== 'string' || !f.filename.trim()) {
        throw AppError.badRequest(`Missing filename for changed file at index ${index}`);
      }
      if (typeof f.additions !== 'number' || !Number.isFinite(f.additions) || f.additions < 0) {
        throw AppError.badRequest(`Invalid additions count for file '${f.filename}'`);
      }
      if (typeof f.deletions !== 'number' || !Number.isFinite(f.deletions) || f.deletions < 0) {
        throw AppError.badRequest(`Invalid deletions count for file '${f.filename}'`);
      }

      return {
        filename: f.filename.trim(),
        additions: f.additions,
        deletions: f.deletions,
        ...(typeof f.patch === 'string' ? { patch: f.patch } : {}),
      };
    });
  }

  private static extractExplicitOrgId(record: unknown): string | null {
    if (!record || typeof record !== 'object') return null;
    const obj = record as Record<string, unknown>;
    const config = obj.config && typeof obj.config === 'object'
      ? (obj.config as Record<string, unknown>)
      : undefined;

    const candidate =
      obj.organization_id ??
      obj.organizationId ??
      config?.organization_id ??
      config?.organizationId;

    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
    return null;
  }

  private static async resolveOrganizationForRepository(repoName: string): Promise<string> {
    const normalizedRepo = repoName.trim().toLowerCase();
    const escapedRepo = normalizedRepo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 1. Check registered services (MongoDB first, then in-memory store) for an explicit repository -> organization_id mapping
    if (isMongoConnected()) {
      const servicesCol = getServicesCollection();
      if (servicesCol) {
        const matchedService = await servicesCol.findOne({
          repository: { $regex: `^${escapedRepo}$`, $options: 'i' },
        });
        const serviceOrgId = this.extractExplicitOrgId(matchedService);
        if (serviceOrgId) {
          return serviceOrgId;
        }
      }
    }

    const inMemoryService = db.fullServices.find(
      (s) => typeof s.repository === 'string' && s.repository.trim().toLowerCase() === normalizedRepo
    );
    const inMemoryServiceOrgId = this.extractExplicitOrgId(inMemoryService);
    if (inMemoryServiceOrgId) {
      return inMemoryServiceOrgId;
    }

    // 2. Check CONNECTED integrations for a matching repository AND an explicit organization ID
    const integrations = await db.listIntegrations('');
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
          return integrationOrgId;
        }
      }
    }

    throw AppError.badRequest(
      `No explicit organization mapping configured for repository '${repoName}'. Configure a registered service or connected integration with an explicit organization ID before sending webhooks.`
    );
  }

  public static async processGithubWebhook(
    event: string,
    payload: Record<string, any>
  ): Promise<WebhookResponse> {
    if (event !== 'pull_request') {
      return { status: 'unhandled_event', event };
    }

    if (!payload || typeof payload !== 'object') {
      throw AppError.badRequest('Webhook payload must be a valid JSON object');
    }

    const pr = payload.pull_request || payload;
    const action = payload.action || 'opened';

    if (['closed', 'locked'].includes(action)) {
      return { status: 'ignored', action };
    }

    // 1. Validate Repository Name
    const rawRepoName = payload.repository?.full_name ?? pr.head?.repo?.full_name ?? pr.base?.repo?.full_name;
    if (typeof rawRepoName !== 'string' || !rawRepoName.trim()) {
      throw AppError.badRequest('Repository full_name is required in pull request payload');
    }
    const repoName = rawRepoName.trim();

    // 2. Validate PR Number
    const prNumber = pr.number;
    if (typeof prNumber !== 'number' || !Number.isInteger(prNumber) || prNumber <= 0) {
      throw AppError.badRequest('Valid positive integer pull request number is required');
    }

    // 3. Validate PR Title
    if (typeof pr.title !== 'string' || !pr.title.trim()) {
      throw AppError.badRequest('Pull request title is required');
    }
    const title = pr.title.trim();

    // 4. Validate Author
    const authorLogin = pr.user?.login;
    if (typeof authorLogin !== 'string' || !authorLogin.trim()) {
      throw AppError.badRequest('Pull request author (user.login) is required');
    }
    const username = authorLogin.trim();
    const authorName =
      typeof pr.user?.name === 'string' && pr.user.name.trim() ? pr.user.name.trim() : username;

    // 5. Validate Source and Target Branches
    const sourceBranch = pr.head?.ref;
    const targetBranch = pr.base?.ref;
    if (typeof sourceBranch !== 'string' || !sourceBranch.trim()) {
      throw AppError.badRequest('Source branch (head.ref) is required');
    }
    if (typeof targetBranch !== 'string' || !targetBranch.trim()) {
      throw AppError.badRequest('Target branch (base.ref) is required');
    }

    // 6. Validate Commit SHA
    const rawSha = pr.head?.sha;
    if (typeof rawSha !== 'string' || !rawSha.trim()) {
      throw AppError.badRequest('Head commit SHA (head.sha) is required');
    }
    const commitHash = rawSha.trim().slice(0, 10);

    // 7. Validate Changed Files (never fabricate files)
    const files = this.validateFiles(payload.files ?? pr.files);

    // 8. Resolve Organization explicitly from registered service or connected integration (never infer/guess)
    const orgId = await this.resolveOrganizationForRepository(repoName);

    const analysisOutput = RiskScoringEngine.analyze(
      {
        title,
        repository: repoName,
        author: {
          name: authorName,
          username,
          isAiAgent: false,
        },
        files,
        sqlContent: payload.sqlContent,
      },
      db.getServices(),
      db.getDependencies(),
      db.getHistory()
    );

    const createdChange = await db.createChange({
      organization_id: orgId,
      number: prNumber,
      external_id: String(prNumber),
      title,
      type: 'PULL_REQUEST',
      author: {
        name: authorName,
        username,
        avatar: typeof pr.user?.avatar_url === 'string' ? pr.user.avatar_url : '',
        isAiAgent: false,
      },
      repository: repoName,
      branch: {
        source: sourceBranch.trim(),
        target: targetBranch.trim(),
      },
      commitHash,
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
      policyRecommendation: analysisOutput.policyRecommendation,
      filesChangedCount: files.length,
      additions: files.reduce((s, f) => s + f.additions, 0),
      deletions: files.reduce((s, f) => s + f.deletions, 0),
      status: analysisOutput.score >= 70 ? 'AWAITING_REVIEW' : 'CANARY_RECOMMENDED',
      environment: 'PRODUCTION',
    });

    return {
      status: 'processed',
      changeId: createdChange.id,
      number: createdChange.number,
      riskScore: createdChange.risk.score,
      riskLevel: createdChange.risk.level,
      statusCheckUrl: `https://github.com/${repoName}/pull/${prNumber}/checks`,
    };
  }
}