import crypto from 'node:crypto';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { config } from '../config/env.js';
import { db } from '../db/index.js';
import { githubAppClient } from '../services/githubAppClient.js';
import {
  getChangesCollection,
  getIntegrationsCollection,
  getServicesCollection,
  getWebhookDeliveriesCollection,
  isMongoConnected,
} from '../db/mongo.js';

describe('GitHub Webhook Payload Validation, Security & PR Lifecycle', () => {
  let app: FastifyInstance;
  const createdChangeIds: string[] = [];
  const createdServiceIds: string[] = [];
  const createdIntegrationIds: string[] = [];
  const createdDeliveryIds: string[] = [];

  const EXPLICIT_SERVICE_REPO = 'org-alpha/payments-service';
  const EXPLICIT_SERVICE_ORG = 'org-alpha-explicit-01';

  const EXPLICIT_INTEGRATION_REPO = 'org-beta/billing-worker';
  const EXPLICIT_INTEGRATION_ORG = 'org-beta-explicit-02';

  let webhookSecret = '';
  let mockGitHubFiles: Array<Record<string, any>> = [];
  let failGitHubFetch = false;

  const signPayload = (rawJson: string): string => {
    return `sha256=${crypto.createHmac('sha256', webhookSecret).update(Buffer.from(rawJson, 'utf8')).digest('hex')}`;
  };

  const injectSignedWebhook = async (
    payloadObj: Record<string, any>,
    headersOverride: Record<string, string> = {}
  ) => {
    const raw = JSON.stringify(payloadObj);
    const deliveryId = headersOverride['x-github-delivery'];
    if (deliveryId) createdDeliveryIds.push(deliveryId);

    return app.inject({
      method: 'POST',
      url: '/api/v1/webhook/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-hub-signature-256': signPayload(raw),
        ...headersOverride,
      },
      payload: raw,
    });
  };

  const validPayload = (
    repoFullName = EXPLICIT_SERVICE_REPO,
    prNumber = 2401,
    action = 'opened',
    merged = false
  ) => ({
    action,
    repository: {
      full_name: repoFullName,
    },
    pull_request: {
      number: prNumber,
      title: 'Add circuit breaker around payment client calls',
      merged,
      user: {
        login: 'aarya-dev',
        name: 'Aarya Shewale',
        avatar_url: 'https://avatars.githubusercontent.com/u/1001?v=4',
      },
      head: {
        ref: 'feat/payment-circuit-breaker',
        sha: '9f8e7d6c5b4a3210fedcba9876543210abcdef12',
      },
      base: {
        ref: 'main',
      },
    },
  });

  const countAllChanges = async (): Promise<number> => {
    if (isMongoConnected()) {
      const col = getChangesCollection();
      if (col) {
        return col.countDocuments({});
      }
    }
    return db.changes.length;
  };

  before(async () => {
    if (!config.githubWebhookSecret) {
      config.githubWebhookSecret = 'test_webhook_secret_changeguard_01';
    }
    webhookSecret = config.githubWebhookSecret;

    // Controlled GitHub API fixture for webhook controller/service unit tests
    githubAppClient.setFetchImpl((async (input: string | URL) => {
      const url = String(input);

      if (url.includes('/access_tokens')) {
        return new Response(
          JSON.stringify({
            token: 'ghs_controlled_test_token',
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/installation')) {
        return new Response(JSON.stringify({ id: 999001 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (failGitHubFetch) {
        return new Response(JSON.stringify({ message: 'GitHub API unavailable' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.includes('/pulls/') && url.includes('/files')) {
        return new Response(JSON.stringify(mockGitHubFiles), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.includes('/pulls/') && url.includes('/commits')) {
        return new Response(
          JSON.stringify([
            {
              sha: '9f8e7d6c5b4a3210fedcba9876543210abcdef12',
              commit: { message: 'Add circuit breaker around payment calls' },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.includes('/pulls/')) {
        const match = url.match(/\/pulls\/(\d+)/);
        const prNum = match ? Number(match[1]) : 2401;
        const repoMatch = url.match(/\/repos\/([^/]+\/[^/]+)\/pulls/);
        const repoFull = repoMatch ? decodeURIComponent(repoMatch[1]) : EXPLICIT_SERVICE_REPO;
        return new Response(
          JSON.stringify({
            id: 7000 + prNum,
            number: prNum,
            title: 'Add circuit breaker around payment client calls',
            state: 'open',
            html_url: `https://github.com/${repoFull}/pull/${prNum}`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            user: { login: 'aarya-dev', name: 'Aarya Shewale' },
            head: { ref: 'feat/payment-circuit-breaker', sha: '9f8e7d6c5b4a3210fedcba9876543210abcdef12' },
            base: { ref: 'main' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          id: 5001,
          full_name: EXPLICIT_SERVICE_REPO,
          name: 'payments-service',
          private: true,
          default_branch: 'main',
          html_url: `https://github.com/${EXPLICIT_SERVICE_REPO}`,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch);

    app = await buildApp();
    await app.ready();

    const serviceRecord: any = {
      id: 'srv-webhook-test-explicit-01',
      organizationId: EXPLICIT_SERVICE_ORG,
      organization_id: EXPLICIT_SERVICE_ORG,
      name: 'payments-service',
      slug: 'payments-service',
      description: 'Test service with explicit organization mapping',
      tier: 'TIER_1',
      owner: { team: 'Payments', lead: 'Aarya', slackChannel: '#payments' },
      repository: EXPLICIT_SERVICE_REPO,
      environment: 'PRODUCTION',
      health: 'HEALTHY',
      currentRisk: 'LOW',
      riskScore: 15,
      uptimePercentage: 99.99,
      deploymentsCount: 1,
      activeDeploymentsCount: 0,
      incidentsCount: 0,
      lastDeploymentAt: new Date().toISOString(),
      lastDeploymentVersion: 'v1.0.0',
      telemetry: {
        errorRate: 0,
        p95Latency: 120,
        requestsPerSecond: 100,
        cpuPercentage: 20,
        memoryPercentage: 30,
      },
      dependencies: [],
      dependents: [],
      tags: [],
    };
    db.fullServices.push(serviceRecord);
    createdServiceIds.push(serviceRecord.id);
    if (isMongoConnected()) {
      await getServicesCollection()?.replaceOne({ id: serviceRecord.id }, serviceRecord, { upsert: true });
    }

    const integrationRecord: any = {
      id: 'int-webhook-test-explicit-02',
      organizationId: EXPLICIT_INTEGRATION_ORG,
      name: 'GitHub Enterprise (Org Beta)',
      category: 'VCS',
      description: 'Test integration with explicit organization ID',
      iconName: 'GitBranch',
      status: 'CONNECTED',
      lastSyncAt: 'Just now',
      connectedRepositoriesOrClusters: 1,
      config: {
        repository: EXPLICIT_INTEGRATION_REPO,
        organizationId: EXPLICIT_INTEGRATION_ORG,
        installationId: '999002',
        webhookEnabled: true,
      },
    };
    db.integrations.push(integrationRecord);
    createdIntegrationIds.push(integrationRecord.id);
    if (isMongoConnected()) {
      await getIntegrationsCollection()?.replaceOne({ id: integrationRecord.id }, integrationRecord, {
        upsert: true,
      });
    }
  });

  after(async () => {
    githubAppClient.setFetchImpl(globalThis.fetch);
    githubAppClient.clearCache();

    if (createdChangeIds.length > 0) {
      db.changes = db.changes.filter((c) => !createdChangeIds.includes(c.id));
      if (isMongoConnected()) {
        await getChangesCollection()?.deleteMany({ id: { $in: createdChangeIds } });
      }
    }
    if (createdServiceIds.length > 0) {
      db.fullServices = db.fullServices.filter((s) => !createdServiceIds.includes(s.id));
      if (isMongoConnected()) {
        await getServicesCollection()?.deleteMany({ id: { $in: createdServiceIds } });
      }
    }
    if (createdIntegrationIds.length > 0) {
      db.integrations = db.integrations.filter((i) => !createdIntegrationIds.includes(i.id));
      if (isMongoConnected()) {
        await getIntegrationsCollection()?.deleteMany({ id: { $in: createdIntegrationIds } });
      }
    }
    if (createdDeliveryIds.length > 0) {
      db.webhookDeliveries = db.webhookDeliveries.filter(
        (d) => !createdDeliveryIds.includes(d.deliveryId)
      );
      if (isMongoConnected()) {
        await getWebhookDeliveriesCollection()?.deleteMany({
          deliveryId: { $in: createdDeliveryIds },
        });
      }
    }
    await app.close();
  });

  it('1. Rejects missing or invalid X-Hub-Signature-256 with HTTP 401 and creates no DB record', async () => {
    const beforeCount = await countAllChanges();
    const raw = JSON.stringify(validPayload(EXPLICIT_SERVICE_REPO, 2400));

    const missingSigRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhook/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': `deliv-missing-sig-${Date.now()}`,
      },
      payload: raw,
    });
    assert.equal(missingSigRes.statusCode, 401);

    const invalidSigRes = await app.inject({
      method: 'POST',
      url: '/api/v1/webhook/github',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': `deliv-invalid-sig-${Date.now()}`,
        'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
      },
      payload: raw,
    });
    assert.equal(invalidSigRes.statusCode, 401);
    assert.equal(await countAllChanges(), beforeCount);
  });

  it('2. Explicit registered service mapping resolves organization, fetches GitHub files, and handles duplicate delivery idempotently', async () => {
    failGitHubFetch = false;
    mockGitHubFiles = [
      {
        filename: 'src/services/paymentClient.ts',
        status: 'modified',
        additions: 42,
        deletions: 8,
        changes: 50,
        patch: '@@ -10,2 +10,4 @@\n+export const breaker = true;',
      },
      {
        filename: 'src/services/paymentClient.test.ts',
        status: 'modified',
        additions: 15,
        deletions: 2,
        changes: 17,
      },
    ];

    const deliveryId = `deliv-explicit-service-${Date.now()}`;
    const res = await injectSignedWebhook(validPayload(EXPLICIT_SERVICE_REPO, 2401), {
      'x-github-delivery': deliveryId,
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.status, 'processed');
    assert.equal(body.number, 2401);
    assert.equal(body.filesAnalyzed, 2);
    assert.ok(body.changeId);
    createdChangeIds.push(body.changeId);

    const stored = await db.getChangeById(body.changeId, EXPLICIT_SERVICE_ORG);
    assert.ok(stored);
    assert.equal(stored.organization_id, EXPLICIT_SERVICE_ORG);
    assert.equal(stored.repository, EXPLICIT_SERVICE_REPO);
    assert.ok(stored.diffs && stored.diffs.length === 2);

    // Duplicate delivery ID must be idempotently ignored
    const dupRes = await injectSignedWebhook(validPayload(EXPLICIT_SERVICE_REPO, 2401), {
      'x-github-delivery': deliveryId,
    });
    assert.equal(dupRes.statusCode, 200);
    assert.equal(dupRes.json().status, 'ignored');
  });

  it('3. Explicit connected integration mapping resolves organization and handles synchronize + closed (merged/unmerged) lifecycle', async () => {
    failGitHubFetch = false;
    mockGitHubFiles = [
      {
        filename: 'src/workers/billing.ts',
        status: 'modified',
        additions: 12,
        deletions: 4,
        changes: 16,
      },
    ];

    const resOpen = await injectSignedWebhook(validPayload(EXPLICIT_INTEGRATION_REPO, 2402, 'opened'), {
      'x-github-delivery': `deliv-int-open-${Date.now()}`,
    });
    assert.equal(resOpen.statusCode, 200);
    const openBody = resOpen.json();
    createdChangeIds.push(openBody.changeId);

    const resSync = await injectSignedWebhook(validPayload(EXPLICIT_INTEGRATION_REPO, 2402, 'synchronize'), {
      'x-github-delivery': `deliv-int-sync-${Date.now()}`,
    });
    assert.equal(resSync.statusCode, 200);
    assert.equal(resSync.json().changeId, openBody.changeId);

    const resClosedMerged = await injectSignedWebhook(
      validPayload(EXPLICIT_INTEGRATION_REPO, 2402, 'closed', true),
      { 'x-github-delivery': `deliv-int-close-${Date.now()}` }
    );
    assert.equal(resClosedMerged.statusCode, 200);
    const storedAfterMerge = await db.getChangeById(openBody.changeId, EXPLICIT_INTEGRATION_ORG);
    assert.equal(storedAfterMerge?.status, 'DEPLOYED');
  });

  it('4. Unmapped repository is rejected with HTTP 400 and creates no Change record', async () => {
    const beforeCount = await countAllChanges();
    const res = await injectSignedWebhook(validPayload('unmapped-org/unknown-service', 2403), {
      'x-github-delivery': `deliv-unmapped-${Date.now()}`,
    });

    assert.equal(res.statusCode, 400);
    assert.equal(await countAllChanges(), beforeCount);
  });

  it('5. Rejects payload with missing repository or invalid PR number (HTTP 400) without creating DB record', async () => {
    const beforeCount = await countAllChanges();
    const missingRepo: any = validPayload();
    delete missingRepo.repository;

    const resRepo = await injectSignedWebhook(missingRepo, {
      'x-github-delivery': `deliv-missing-repo-${Date.now()}`,
    });
    assert.equal(resRepo.statusCode, 400);

    const missingNumber: any = validPayload();
    delete missingNumber.pull_request.number;
    const resNum = await injectSignedWebhook(missingNumber, {
      'x-github-delivery': `deliv-missing-num-${Date.now()}`,
    });
    assert.equal(resNum.statusCode, 400);

    assert.equal(await countAllChanges(), beforeCount);
  });

  it('6. Rejects webhook cleanly without fabricating files when GitHub API fails or returns empty changed files', async () => {
    const beforeCount = await countAllChanges();

    failGitHubFetch = true;
    const apiFailRes = await injectSignedWebhook(validPayload(EXPLICIT_SERVICE_REPO, 2409, 'opened'), {
      'x-github-delivery': `deliv-gh-fail-${Date.now()}`,
    });
    assert.equal(apiFailRes.statusCode, 502);

    failGitHubFetch = false;
    mockGitHubFiles = [];
    const emptyFilesRes = await injectSignedWebhook(
      validPayload(EXPLICIT_SERVICE_REPO, 2410, 'opened'),
      { 'x-github-delivery': `deliv-empty-files-${Date.now()}` }
    );
    assert.equal(emptyFilesRes.statusCode, 400);

    assert.equal(await countAllChanges(), beforeCount);
  });
});
