import crypto from 'node:crypto';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { config } from '../config/env.js';
import { db } from '../db/index.js';
import {
  connectMongo,
  closeMongo,
  isMongoConnected,
  getAuditCollection,
  getChangesCollection,
  getDeploymentsCollection,
  getGitHubRepositoriesCollection,
  getIncidentsCollection,
  getPoliciesCollection,
  getPolicyEvaluationsCollection,
  getPolicyVersionsCollection,
  getServicesCollection,
  getUsersCollection,
  getWebhookDeliveriesCollection,
} from '../db/mongo.js';
import {
  GitHubAppClient,
  parseGitHubPatchToDiffFile,
} from '../services/githubAppClient.js';
import { PolicyEngine } from '../services/policyEngine.js';
import {
  RiskScoringEngine,
  isSecuritySensitiveChange,
} from '../services/riskScorer.js';
import { prometheusClient } from '../services/prometheusClient.js';

describe('GitHub PR file security annotation regression', () => {
  it('does not flag a deleted private key as an active security modification', () => {
    const result = parseGitHubPatchToDiffFile({
      filename: 'backend/secrets/github-app-private-key.pem',
      status: 'removed',
      additions: 0,
      deletions: 27,
      changes: 27,
    });

    assert.equal(result.status, 'DELETED');
    assert.equal(
      result.riskHighlights.includes('Security/Auth sensitive path modified'),
      false
    );
  });

  it('still flags an actively modified authentication file', () => {
    const result = parseGitHubPatchToDiffFile({
      filename: 'backend/src/auth/auth.service.ts',
      status: 'modified',
      additions: 5,
      deletions: 2,
      changes: 7,
    });

    assert.equal(result.status, 'MODIFIED');
    assert.equal(
      result.riskHighlights.includes('Security/Auth sensitive path modified'),
      true
    );
  });
});

describe('End-to-End GitHub App, MongoDB Persistence, Risk, Policy, Deployment & Telemetry Verification', () => {
  let app: FastifyInstance;
  const ORG_A = `org-e2e-gh-a-${Date.now()}`;
  const ORG_B = `org-e2e-gh-b-${Date.now()}`;
  const REPO_A = `aaryashewale07/e2e-checkout-${Date.now()}`;
  const REPO_NO_DEPS = `aaryashewale07/e2e-unmapped-deps-${Date.now()}`;
  const REPO_B = `org-b/isolated-service-${Date.now()}`;

  let tokenAdminA = '';
  let tokenApproverA = '';
  let tokenAdminB = '';
  let webhookSecret = '';

  const sign = (raw: string) =>
    `sha256=${crypto.createHmac('sha256', webhookSecret).update(Buffer.from(raw, 'utf8')).digest('hex')}`;

  before(async () => {
    const mongoDb = await connectMongo();
    assert.ok(
      mongoDb && isMongoConnected(),
      `MongoDB test database (${config.mongodbDbName}) MUST be connected for integration persistence tests`
    );

    if (!config.githubWebhookSecret) {
      config.githubWebhookSecret = 'e2e_test_webhook_secret_key';
    }
    webhookSecret = config.githubWebhookSecret;

    app = await buildApp();
    await app.ready();

    const pwHash = await bcrypt.hash('E2ePass#2026', 10);
    const adminA = await db.createUser({
      organization_id: ORG_A,
      name: 'Org A Admin',
      email: `admin-a-${Date.now()}@e2e.test`,
      password_hash: pwHash,
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });
    const approverA = await db.createUser({
      organization_id: ORG_A,
      name: 'Org A Approver',
      email: `approver-a-${Date.now()}@e2e.test`,
      password_hash: pwHash,
      role: 'APPROVER',
      is_active: true,
      sso_subject: null,
    });
    const adminB = await db.createUser({
      organization_id: ORG_B,
      name: 'Org B Admin',
      email: `admin-b-${Date.now()}@e2e.test`,
      password_hash: pwHash,
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });

    const [l1, l2, l3] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: adminA.email, password: 'E2ePass#2026' } }),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: approverA.email, password: 'E2ePass#2026' } }),
      app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: adminB.email, password: 'E2ePass#2026' } }),
    ]);
    tokenAdminA = l1.json().token;
    tokenApproverA = l2.json().token;
    tokenAdminB = l3.json().token;

    // Seed real services + dependencies in MongoDB for ORG_A (REPO_A)
    await db.upsertService({
      id: `srv-e2e-checkout-${ORG_A}`,
      organizationId: ORG_A,
      name: 'e2e-checkout-service',
      slug: `e2e-checkout-${ORG_A}`,
      description: 'Core checkout service with downstream DB',
      tier: 'TIER_1',
      owner: { team: 'Checkout', lead: 'Org A Admin', slackChannel: '#checkout' },
      repository: REPO_A,
      environment: 'PRODUCTION',
      health: 'HEALTHY',
      currentRisk: 'LOW',
      riskScore: 18,
      uptimePercentage: 99.99,
      deploymentsCount: 1,
      activeDeploymentsCount: 0,
      incidentsCount: 0,
      lastDeploymentAt: new Date().toISOString(),
      lastDeploymentVersion: 'v1.0.0',
      telemetry: {
        errorRate: 0.05,
        p95Latency: 120,
        requestsPerSecond: 200,
        cpuPercentage: 25,
        memoryPercentage: 40,
      },
      dependencies: [
        {
          id: `db-e2e-orders-${ORG_A}`,
          name: 'orders-postgres',
          type: 'DATABASE',
          direction: 'DOWNSTREAM',
          health: 'HEALTHY',
          protocol: 'PostgreSQL',
        },
      ],
      dependents: [],
      tags: ['checkout'],
    });

    // Map REPO_A and REPO_NO_DEPS to ORG_A, and REPO_B to ORG_B
    await db.upsertGitHubRepositoryMapping({
      organizationId: ORG_A,
      fullName: REPO_A,
      owner: REPO_A.split('/')[0],
      name: REPO_A.split('/')[1],
      installationId: '189798411',
      defaultBranch: 'main',
      environment: 'PRODUCTION',
      serviceId: `srv-e2e-checkout-${ORG_A}`,
      serviceName: 'e2e-checkout-service',
      webhookActive: true,
    });
    await db.upsertGitHubRepositoryMapping({
      organizationId: ORG_A,
      fullName: REPO_NO_DEPS,
      owner: REPO_NO_DEPS.split('/')[0],
      name: REPO_NO_DEPS.split('/')[1],
      installationId: '189798411',
      defaultBranch: 'main',
      environment: 'PRODUCTION',
      webhookActive: true,
    });
    await db.upsertGitHubRepositoryMapping({
      organizationId: ORG_B,
      fullName: REPO_B,
      owner: REPO_B.split('/')[0],
      name: REPO_B.split('/')[1],
      installationId: '999888',
      defaultBranch: 'main',
      environment: 'PRODUCTION',
      webhookActive: true,
    });
  });

  after(async () => {
    prometheusClient.clearSimulation();
    const orgFilter = { organizationId: { $in: [ORG_A, ORG_B] } } as any;
    const orgSnakeFilter = { organization_id: { $in: [ORG_A, ORG_B] } } as any;
    if (isMongoConnected()) {
      await Promise.all([
        getAuditCollection()?.deleteMany(orgFilter),
        getChangesCollection()?.deleteMany(orgSnakeFilter),
        getDeploymentsCollection()?.deleteMany(orgFilter),
        getGitHubRepositoriesCollection()?.deleteMany(orgFilter),
        getIncidentsCollection()?.deleteMany(orgFilter),
        getPoliciesCollection()?.deleteMany(orgFilter),
        getPolicyEvaluationsCollection()?.deleteMany(orgFilter),
        getPolicyVersionsCollection()?.deleteMany(orgFilter),
        getServicesCollection()?.deleteMany(orgFilter),
        getUsersCollection()?.deleteMany(orgSnakeFilter),
        getWebhookDeliveriesCollection()?.deleteMany(orgFilter),
      ]);
    }
    await app.close();
    await closeMongo();
  });

  it('1. GitHub App JWT generation, token caching, 401 refresh, pagination, rate-limit & error handling', async () => {
    let tokenCalls = 0;
    let firstAuthFailedOnce = false;

    const controlledClient = new GitHubAppClient((async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const authHeader = String((init?.headers as Record<string, string>)?.Authorization || '');

      if (url.includes('/app/installations/189798411/access_tokens')) {
        tokenCalls++;
        return new Response(
          JSON.stringify({
            token: `ghs_token_${tokenCalls}`,
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 201, headers: { 'content-type': 'application/json' } }
        );
      }

      if (url.endsWith('/repos/org/rate-limited')) {
        return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60),
          },
        });
      }

      if (url.endsWith('/repos/org/no-perms')) {
        return new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), {
          status: 403,
          headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4000' },
        });
      }

      if (url.includes('/pulls/77/files')) {
        if (url.includes('page=2')) {
          return new Response(
            JSON.stringify([
              { filename: 'src/page2.ts', status: 'added', additions: 10, deletions: 0, changes: 10, patch: '@@ -0,0 +1,1 @@\n+export const x = 1;' },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (!firstAuthFailedOnce && authHeader === 'Bearer ghs_token_1') {
          firstAuthFailedOnce = true;
          return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 });
        }
        return new Response(
          JSON.stringify([
            { filename: 'src/page1.ts', status: 'modified', additions: 5, deletions: 2, changes: 7 },
          ]),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              link: '<https://api.github.com/repos/org/demo/pulls/77/files?per_page=100&page=2>; rel="next"',
            },
          }
        );
      }

      if (url.includes('/pulls/77/commits')) {
        return new Response(JSON.stringify([{ sha: 'abc123', commit: { message: 'Paginated PR' } }]), {
          status: 200,
        });
      }

      if (url.includes('/pulls/77')) {
        return new Response(
          JSON.stringify({
            id: 77,
            number: 77,
            title: 'Paginated PR',
            state: 'open',
            html_url: 'https://github.com/org/demo/pull/77',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            user: { login: 'dev' },
            head: { ref: 'feat/x', sha: 'abc1234567' },
            base: { ref: 'main' },
          }),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify({ id: 1, full_name: 'org/demo', name: 'demo', private: true, default_branch: 'main', html_url: 'https://github.com/org/demo' }),
        { status: 200 }
      );
    }) as typeof fetch);

    // 1a. JWT must contain 3 RS256 segments if key is configured
    if (controlledClient.isConfigured('189798411')) {
      const jwt = controlledClient.generateAppJwt();
      assert.equal(jwt.split('.').length, 3);
    }

    // 1b. Token cache + 401 refresh + pagination across 2 pages
    const prCtx = await controlledClient.fetchPullRequestContext('org', 'demo', 77, '189798411');
    assert.equal(prCtx.files.length, 2);
    assert.equal(prCtx.diffs.length, 2);
    assert.equal(tokenCalls, 2, 'Should refresh cached token once on 401 and reuse refreshed token');

    // 1c. Rate limit & permission error handling
    await assert.rejects(
      () => controlledClient.getRepository('org', 'rate-limited', '189798411'),
      { code: 'GITHUB_RATE_LIMITED', statusCode: 429 }
    );
    await assert.rejects(
      () => controlledClient.getRepository('org', 'no-perms', '189798411'),
      { code: 'GITHUB_FORBIDDEN', statusCode: 403 }
    );
  });

  it('2. Risk Engine & Policy Engine evaluate Low, Medium, High, Security, SQL DDL, DRY_RUN, ENFORCING & incomplete dependencies', async () => {
    const blast = await db.buildBlastRadiusInputs(ORG_A, REPO_A);
    assert.equal(blast.hasDependencyData, true);
    assert.ok(blast.dependencies.length >= 1);

    // Incomplete dependency data report
    const missingBlast = await db.buildBlastRadiusInputs(ORG_A, REPO_NO_DEPS);
    assert.equal(missingBlast.hasDependencyData, false);
    const incompleteRisk = RiskScoringEngine.analyze(
      {
        title: 'Update helper util',
        repository: REPO_NO_DEPS,
        author: { name: 'Dev', username: 'dev' },
        files: [{ filename: 'src/utils/format.ts', additions: 10, deletions: 2 }],
        serviceId: missingBlast.rootServiceId,
        hasDependencyData: missingBlast.hasDependencyData,
      },
      missingBlast.services,
      missingBlast.dependencies,
      missingBlast.history
    );
    assert.ok(
      incompleteRisk.reasons.some((r) => r.toLowerCase().includes('incomplete')),
      'Missing dependency data must report incomplete blast-radius analysis'
    );

    // SQL DDL DROP TABLE + security path
    const criticalRisk = RiskScoringEngine.analyze(
      {
        title: 'Drop legacy auth table',
        repository: REPO_A,
        author: { name: 'Dev', username: 'dev' },
        files: [
          { filename: 'migrations/001_drop.sql', additions: 3, deletions: 0, patch: 'DROP TABLE users;' },
          { filename: 'src/auth/jwt.ts', additions: 20, deletions: 5 },
        ],
        sqlContent: 'DROP TABLE users;',
        serviceId: blast.rootServiceId,
        hasDependencyData: true,
      },
      blast.services,
      blast.dependencies,
      blast.history
    );
    assert.ok(criticalRisk.score >= 90);
    assert.equal(criticalRisk.level, 'CRITICAL');

    // Security classification regression tests

    // 1. Removing an exposed private key should not automatically trigger
    // the high security-sensitive classification.
    assert.equal(
      isSecuritySensitiveChange([
        {
          filename: 'backend/secrets/github-app-private-key.pem',
          status: 'removed',
        },
      ]),
      false,
      'Removing secret material should not automatically trigger high security sensitivity'
    );

    // 2. Modifying authentication source code must remain sensitive.
    assert.equal(
      isSecuritySensitiveChange([
        {
          filename: 'backend/src/auth/auth.service.ts',
          status: 'modified',
        },
      ]),
      true,
      'Modifying authentication code must trigger security sensitivity'
    );

    // 3. Adding a private key must trigger security sensitivity.
    assert.equal(
      isSecuritySensitiveChange([
        {
          filename: 'backend/secrets/private-key.pem',
          status: 'added',
        },
      ]),
      true,
      'Adding private key material must trigger security sensitivity'
    );

    // 4. An ordinary text file must not trigger security sensitivity.
    assert.equal(
      isSecuritySensitiveChange([
        {
          filename: 'changeguard-webhook-test-4.txt',
          status: 'added',
        },
      ]),
      false,
      'Ordinary text files must not trigger security sensitivity'
    );

    // Policies: DRY_RUN block rule vs ENFORCING block rule
    const dryRunPolicy = await db.createPolicy(
      {
        organizationId: ORG_A,
        name: 'Dry Run Security Guard',
        description: 'Audits SQL hazards without blocking',
        environment: 'PRODUCTION',
        tierScope: 'ALL',
        status: 'ACTIVE',
        enforcementMode: 'DRY_RUN',
        owner: 'Platform',
        updatedBy: 'Org A Admin',
        rules: [
          {
            id: 'r-dry',
            conditionName: 'DB Migration Block DryRun',
            field: 'has_db_migration',
            operator: '==',
            thresholdValue: 'true',
            action: 'BLOCK_MERGE',
            actionDescription: 'Would block migration',
            enabled: true,
          },
        ],
      },
      'Org A Admin'
    );

    const dryEval = PolicyEngine.evaluatePoliciesForChange({
      organizationId: ORG_A,
      policies: [dryRunPolicy],
      context: { risk_score: 25, has_db_migration: true, environment: 'PRODUCTION' },
      riskScoreThreshold: 75,
      repository: REPO_A,
      prNumber: 101,
    });
    assert.equal(dryEval.decision, 'PROMOTE', 'DRY_RUN must not block or pause release');
    assert.equal(dryEval.evaluations[0].decision, 'BLOCK', 'DRY_RUN evaluation still records would-be decision');

    const enforcingPolicy = await db.createPolicy(
      {
        organizationId: ORG_A,
        name: 'Strict SQL & Security Gate',
        description: 'Blocks critical SQL & pauses high risk',
        environment: 'PRODUCTION',
        tierScope: 'ALL',
        status: 'ACTIVE',
        enforcementMode: 'ENFORCING',
        owner: 'Platform',
        updatedBy: 'Org A Admin',
        rules: [
          {
            id: 'r-sql-block',
            conditionName: 'Critical SQL Block',
            field: 'risk_score',
            operator: '>=',
            thresholdValue: 90,
            action: 'BLOCK_MERGE',
            actionDescription: 'Critical score >= 90 blocked',
            enabled: true,
          },
          {
            id: 'r-sec-pause',
            conditionName: 'Auth Change Approval',
            field: 'is_security_sensitive',
            operator: '==',
            thresholdValue: 'true',
            action: 'REQUIRE_HUMAN_APPROVAL',
            actionDescription: 'Security-sensitive changes require sign-off',
            enabled: true,
          },
        ],
      },
      'Org A Admin'
    );

    const blockEval = PolicyEngine.evaluatePoliciesForChange({
      organizationId: ORG_A,
      policies: [enforcingPolicy],
      context: { risk_score: 95, is_security_sensitive: true, environment: 'PRODUCTION' },
      riskScoreThreshold: 75,
    });
    assert.equal(blockEval.decision, 'BLOCK');

    const pauseEval = PolicyEngine.evaluatePoliciesForChange({
      organizationId: ORG_A,
      policies: [enforcingPolicy],
      context: { risk_score: 45, is_security_sensitive: true, environment: 'PRODUCTION' },
      riskScoreThreshold: 75,
    });
    assert.equal(pauseEval.decision, 'PAUSE');
    assert.equal(pauseEval.requiredApprovals, 1);

    const promoteEval = PolicyEngine.evaluatePoliciesForChange({
      organizationId: ORG_A,
      policies: [enforcingPolicy],
      context: { risk_score: 20, is_security_sensitive: false, environment: 'PRODUCTION' },
      riskScoreThreshold: 75,
    });
    assert.equal(promoteEval.decision, 'PROMOTE');

    // Verify policy versions persisted in MongoDB
    await db.updatePolicy(enforcingPolicy.id, { description: 'Updated v2' }, 'Org A Admin', ORG_A);
    const versionsInMongo = await getPolicyVersionsCollection()
      ?.find({ organizationId: ORG_A, policyId: enforcingPolicy.id })
      .toArray();
    assert.ok(versionsInMongo && versionsInMongo.length >= 2, 'Policy versions must persist in MongoDB');
  });

  it('3. Complete End-to-End PR -> Webhook -> MongoDB -> Risk -> Policy -> Approval -> Safe Dry-Run Deployment -> Telemetry Safeguard -> Rollback -> Audit', async () => {
    // 3a. Signed webhook for HIGH-RISK PR triggers PAUSE / AWAITING_REVIEW
    const { githubAppClient } = await import('../services/githubAppClient.js');
    githubAppClient.setFetchImpl((async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/access_tokens')) {
        return new Response(JSON.stringify({ token: 'ghs_e2e_token', expires_at: new Date(Date.now() + 3600_000).toISOString() }), { status: 201 });
      }
      if (url.includes('/pulls/8801/files')) {
        return new Response(
          JSON.stringify([
            {
              filename: 'src/auth/sessionValidator.ts',
              status: 'modified',
              additions: 48,
              deletions: 12,
              changes: 60,
              patch: '@@ -1,2 +1,4 @@\n+export function validateSession() { return true; }',
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes('/pulls/8801/commits')) {
        return new Response(JSON.stringify([{ sha: 'fedcba9876', commit: { message: 'Harden session' } }]), { status: 200 });
      }
      if (url.includes('/pulls/8801')) {
        return new Response(
          JSON.stringify({
            id: 8801,
            number: 8801,
            title: 'Harden session token checks',
            state: 'open',
            html_url: `https://github.com/${REPO_A}/pull/8801`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            user: { login: 'aarya-dev', name: 'Aarya Shewale' },
            head: { ref: 'feat/session-guard', sha: 'fedcba9876543210' },
            base: { ref: 'main' },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ id: 91, full_name: REPO_A, name: 'e2e-checkout', private: true, default_branch: 'main', html_url: `https://github.com/${REPO_A}` }),
        { status: 200 }
      );
    }) as typeof fetch);

    try {
      const deliveryId = `e2e-deliv-${Date.now()}`;
      const whPayload = JSON.stringify({
        action: 'opened',
        repository: { full_name: REPO_A },
        pull_request: {
          number: 8801,
          title: 'Harden session token checks',
          user: { login: 'aarya-dev' },
          head: { ref: 'feat/session-guard', sha: 'fedcba9876543210' },
          base: { ref: 'main' },
        },
      });

      const whRes = await app.inject({
        method: 'POST',
        url: '/api/v1/webhook/github',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'pull_request',
          'x-github-delivery': deliveryId,
          'x-hub-signature-256': sign(whPayload),
        },
        payload: whPayload,
      });

      assert.equal(whRes.statusCode, 200);
      const whBody = whRes.json();
      assert.equal(whBody.status, 'processed');
      assert.equal(whBody.policyDecision, 'PAUSE');
      const changeId = whBody.changeId as string;

      // Verify MongoDB persistence across webhook_deliveries, changes, policy_evaluations, audit_logs
      const mongoChange = await getChangesCollection()?.findOne({ id: changeId, organization_id: ORG_A });
      assert.ok(mongoChange, 'Change record must persist in MongoDB');
      assert.equal(mongoChange.status, 'AWAITING_REVIEW');
      assert.ok(mongoChange.diffs && mongoChange.diffs.length === 1);

      const mongoDelivery = await getWebhookDeliveriesCollection()?.findOne({ deliveryId });
      assert.equal(mongoDelivery?.status, 'PROCESSED');
      assert.equal(mongoDelivery?.organizationId, ORG_A);

      const mongoEvals = await getPolicyEvaluationsCollection()?.find({ organizationId: ORG_A, changeId }).toArray();
      assert.ok(mongoEvals && mongoEvals.length >= 1, 'Policy evaluations must persist in MongoDB');

      // 3b. Attempting deployment while Change is PAUSED/AWAITING_REVIEW is blocked (409)
      const unapprovedDepRes = await app.inject({
        method: 'POST',
        url: '/api/v1/deployments',
        headers: { Authorization: `Bearer ${tokenAdminA}` },
        payload: {
          serviceId: `srv-e2e-checkout-${ORG_A}`,
          serviceName: 'e2e-checkout-service',
          serviceTier: 'TIER_1',
          version: 'v2.0.0',
          previousVersion: 'v1.0.0',
          environment: 'PRODUCTION',
          changeId,
          changeTitle: mongoChange.title,
          changeAuthor: 'Aarya Shewale',
          repository: REPO_A,
          commitHash: 'fedcba9876',
          dryRun: true,
        },
      });
      assert.equal(unapprovedDepRes.statusCode, 409);

      // 3c. Approve change via governance approval endpoint
      const approveRes = await app.inject({
        method: 'POST',
        url: `/api/v1/changes/${changeId}/governance-approve`,
        headers: { Authorization: `Bearer ${tokenApproverA}` },
      });
      assert.equal(approveRes.statusCode, 200);

      // 3d. Non-dry-run PRODUCTION deployment fails cleanly (503) because live K8s/Argo cluster is not configured
      const liveProdAttempt = await app.inject({
        method: 'POST',
        url: '/api/v1/deployments',
        headers: { Authorization: `Bearer ${tokenAdminA}` },
        payload: {
          serviceId: `srv-e2e-checkout-${ORG_A}`,
          serviceName: 'e2e-checkout-service',
          serviceTier: 'TIER_1',
          version: 'v2.0.0',
          previousVersion: 'v1.0.0',
          environment: 'PRODUCTION',
          changeId,
          changeTitle: mongoChange.title,
          changeAuthor: 'Aarya Shewale',
          repository: REPO_A,
          commitHash: 'fedcba9876',
        },
      });
      assert.equal(liveProdAttempt.statusCode, 503);
      assert.equal(liveProdAttempt.json().error.code, 'DEPLOYMENT_INTEGRATION_UNAVAILABLE');

      // 3e. Safe dryRun deployment succeeds and has ZERO fabricated telemetry
      const dryDepRes = await app.inject({
        method: 'POST',
        url: '/api/v1/deployments',
        headers: { Authorization: `Bearer ${tokenAdminA}` },
        payload: {
          serviceId: `srv-e2e-checkout-${ORG_A}`,
          serviceName: 'e2e-checkout-service',
          serviceTier: 'TIER_1',
          version: 'v2.0.0',
          previousVersion: 'v1.0.0',
          environment: 'PRODUCTION',
          changeId,
          changeTitle: mongoChange.title,
          changeAuthor: 'Aarya Shewale',
          repository: REPO_A,
          commitHash: 'fedcba9876',
          dryRun: true,
        },
      });
      assert.equal(dryDepRes.statusCode, 201);
      const depId = dryDepRes.json().data.id as string;
      assert.equal(dryDepRes.json().data.currentTelemetry.errorRate, 0);

      // 3f. Promotion without Prometheus telemetry configured MUST fail (409) instead of fabricating PASSED signals
      const unconfiguredPromote = await app.inject({
        method: 'POST',
        url: `/api/v1/deployments/${depId}/promote`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(unconfiguredPromote.statusCode, 409);

      const unconfiguredVerify = await app.inject({
        method: 'GET',
        url: `/api/v1/deployments/${depId}/verification`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(unconfiguredVerify.statusCode, 200);
      assert.equal(unconfiguredVerify.json().data.telemetryStatus, 'UNAVAILABLE_UNCONFIGURED');

      // 3g. Failed canary verification prevents promotion, then rollback succeeds and persists
      prometheusClient.simulateMetricBreach(depId, 4.2, 650);
      const breachedPromote = await app.inject({
        method: 'POST',
        url: `/api/v1/deployments/${depId}/promote`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(breachedPromote.statusCode, 409);

      const rollbackRes = await app.inject({
        method: 'POST',
        url: `/api/v1/deployments/${depId}/rollback`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
        payload: { reason: 'Canary breach during verification' },
      });
      assert.equal(rollbackRes.statusCode, 200);
      assert.equal(rollbackRes.json().data.status, 'ROLLED_BACK');

      // 3h. Organization B isolation: Org B cannot see Org A's change, deployment, webhook deliveries, or audit logs
      const [orgBChanges, orgBDeliveries, orgBAudit] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/v1/changes', headers: { Authorization: `Bearer ${tokenAdminB}` } }),
        app.inject({ method: 'GET', url: '/api/v1/webhook/deliveries', headers: { Authorization: `Bearer ${tokenAdminB}` } }),
        app.inject({ method: 'GET', url: '/api/v1/audit-log', headers: { Authorization: `Bearer ${tokenAdminB}` } }),
      ]);
      assert.equal(orgBChanges.json().data.length, 0);
      assert.equal(orgBDeliveries.json().data.length, 0);
      assert.equal(orgBAudit.json().data.length, 0);

      // Verify persistent MongoDB audit logs for ORG_A cover webhook, PR fetch, risk analysis, policy, approval, block, deployment & rollback
      const orgAAuditDocs = await getAuditCollection()?.find({ organizationId: ORG_A }).toArray();
      const orgActions = new Set((orgAAuditDocs || []).map((a) => a.action));
      for (const expectedAction of [
        'WEBHOOK_RECEIVED',
        'PR_FETCHED',
        'PR_ANALYZED',
        'POLICY_EVALUATED',
        'APPROVAL_GRANTED',
        'DEPLOYMENT_BLOCKED',
        'DEPLOYMENT_STARTED',
        'ROLLBACK_EXECUTED',
      ]) {
        assert.ok(orgActions.has(expectedAction as any), `Missing expected audit action '${expectedAction}' in MongoDB`);
      }
    } finally {
      githubAppClient.setFetchImpl(globalThis.fetch);
      githubAppClient.clearCache();
    }
  });
});
