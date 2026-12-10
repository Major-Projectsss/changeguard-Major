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
  getDependencyDiscoveriesCollection,
  getGitHubRepositoriesCollection,
  getServicesCollection,
  getUsersCollection,
} from '../db/mongo.js';
import { githubAppClient } from '../services/githubAppClient.js';

describe('Task 1: Service Registration, GitHub Repository Linking & Dependency Discovery', () => {
  let app: FastifyInstance;
  let mongoStartedHere = false;

  const suffix = Date.now();
  const ORG_A = `org-gh-disc-a-${suffix}`;
  const ORG_B = `org-gh-disc-b-${suffix}`;
  const REPO_SHARED = `acme-org/payments-api-${suffix}`;
  const REPO_PRE_MAPPED = `acme-org/orders-worker-${suffix}`;
  const REPO_BAD_FORMAT = 'not-a-valid-repo-slug';

  const SERVICE_A_ID = `srv-payments-${suffix}`;
  const SERVICE_A_NAME = 'Payments API';
  const SERVICE_PRE_MAPPED_ID = `srv-orders-${suffix}`;
  const SERVICE_BAD_REPO_ID = `srv-bad-repo-${suffix}`;
  const SERVICE_B_ID = `srv-isolated-b-${suffix}`;

  let tokenAdminA = '';
  let tokenDeveloperA = '';
  let tokenAdminB = '';

  const origAppId = config.githubAppId;
  const origInstallId = config.githubInstallationId;
  const origPrivateKey = config.githubAppPrivateKey;
  const origPrivateKeyPath = config.githubAppPrivateKeyPath;

  const { privateKey: testPrivateKeyPem } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  function restoreGitHubConfig() {
    config.githubAppId = origAppId;
    config.githubInstallationId = origInstallId;
    config.githubAppPrivateKey = origPrivateKey;
    config.githubAppPrivateKeyPath = origPrivateKeyPath;
    githubAppClient.setFetchImpl(globalThis.fetch);
    githubAppClient.clearCache();
  }

  before(async () => {
    const alreadyConnected = isMongoConnected();
    if (!alreadyConnected) {
      await connectMongo();
      mongoStartedHere = isMongoConnected();
    }

    app = await buildApp();
    await app.ready();

    const pwHash = await bcrypt.hash('DiscPass#2026', 10);

    const adminA = await db.createUser({
      organization_id: ORG_A,
      name: 'Discovery Admin A',
      email: `admin-a-${suffix}@disc.test`,
      password_hash: pwHash,
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });
    const developerA = await db.createUser({
      organization_id: ORG_A,
      name: 'Discovery Developer A',
      email: `dev-a-${suffix}@disc.test`,
      password_hash: pwHash,
      role: 'DEVELOPER',
      is_active: true,
      sso_subject: null,
    });
    const adminB = await db.createUser({
      organization_id: ORG_B,
      name: 'Discovery Admin B',
      email: `admin-b-${suffix}@disc.test`,
      password_hash: pwHash,
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });

    tokenAdminA = app.jwt.sign({
      userId: adminA.id,
      email: adminA.email,
      name: adminA.name,
      role: adminA.role,
      organizationId: ORG_A,
    });
    tokenDeveloperA = app.jwt.sign({
      userId: developerA.id,
      email: developerA.email,
      name: developerA.name,
      role: developerA.role,
      organizationId: ORG_A,
    });
    tokenAdminB = app.jwt.sign({
      userId: adminB.id,
      email: adminB.email,
      name: adminB.name,
      role: adminB.role,
      organizationId: ORG_B,
    });
  });

  after(async () => {
    restoreGitHubConfig();

    if (isMongoConnected()) {
      await getDependencyDiscoveriesCollection()?.deleteMany({
        organizationId: { $in: [ORG_A, ORG_B] },
      });
      await getGitHubRepositoriesCollection()?.deleteMany({
        organizationId: { $in: [ORG_A, ORG_B] },
      });
      await getServicesCollection()?.deleteMany({
        organizationId: { $in: [ORG_A, ORG_B] },
      });
      await getAuditCollection()?.deleteMany({
        organizationId: { $in: [ORG_A, ORG_B] },
      });
      await getUsersCollection()?.deleteMany({
        organization_id: { $in: [ORG_A, ORG_B] },
      });
    }

    await app.close();
    if (mongoStartedHere) {
      await closeMongo();
    }
  });

  it('1. Registers services and links GitHub repository mappings inside the organization scope', async () => {
    // Register Service A first (with repository), then register GitHub repo mapping without explicit serviceId
    const svcRes = await app.inject({
      method: 'POST',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: {
        id: SERVICE_A_ID,
        name: SERVICE_A_NAME,
        slug: `payments-api-${suffix}`,
        tier: 'TIER_1',
        team: 'Core Payments',
        health: 'HEALTHY',
        environment: 'PRODUCTION',
        repository: REPO_SHARED,
        dependencies: [],
        dependents: [],
      },
    });
    assert.equal(svcRes.statusCode, 201);

    // Register repo mapping without serviceId -> should auto-link to SERVICE_A_ID
    const repoMapRes = await app.inject({
      method: 'POST',
      url: '/api/v1/github/repositories',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: {
        fullName: REPO_SHARED.toUpperCase(),
        installationId: '991001',
        defaultBranch: 'main',
      },
    });
    assert.equal(repoMapRes.statusCode, 201);
    const mappingA = repoMapRes.json().data;
    assert.equal(mappingA.fullName, REPO_SHARED.toLowerCase());
    assert.equal(mappingA.serviceId, SERVICE_A_ID);
    assert.equal(mappingA.serviceName, SERVICE_A_NAME);

    // Reverse order: register repo mapping BEFORE registering service -> registering service links mapping
    const preMapRes = await app.inject({
      method: 'POST',
      url: '/api/v1/github/repositories',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: {
        fullName: REPO_PRE_MAPPED,
        installationId: '991002',
        defaultBranch: 'main',
      },
    });
    assert.equal(preMapRes.statusCode, 201);
    assert.equal(preMapRes.json().data.serviceId, undefined);

    const preSvcRes = await app.inject({
      method: 'POST',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: {
        id: SERVICE_PRE_MAPPED_ID,
        name: 'Orders Worker',
        slug: `orders-worker-${suffix}`,
        tier: 'TIER_2',
        team: 'Fulfillment',
        health: 'HEALTHY',
        environment: 'PRODUCTION',
        repository: REPO_PRE_MAPPED,
        dependencies: [],
        dependents: [],
      },
    });
    assert.equal(preSvcRes.statusCode, 201);

    const updatedPreMapping = await db.findGitHubRepositoryMapping(REPO_PRE_MAPPED, ORG_A);
    assert.ok(updatedPreMapping);
    assert.equal(updatedPreMapping.serviceId, SERVICE_PRE_MAPPED_ID);
    assert.equal(updatedPreMapping.serviceName, 'Orders Worker');

    // Register same repo under ORG_B mapped to ORG_B's own service (multi-tenant isolation)
    const svcBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${tokenAdminB}` },
      payload: {
        id: SERVICE_B_ID,
        name: 'Isolated B Service',
        slug: `isolated-b-${suffix}`,
        tier: 'TIER_2',
        team: 'Team B',
        health: 'HEALTHY',
        environment: 'PRODUCTION',
        repository: REPO_SHARED,
        dependencies: [],
        dependents: [],
      },
    });
    assert.equal(svcBRes.statusCode, 201);

    const repoMapBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/github/repositories',
      headers: { Authorization: `Bearer ${tokenAdminB}` },
      payload: {
        fullName: REPO_SHARED,
        installationId: '882002',
      },
    });
    assert.equal(repoMapBRes.statusCode, 201);
    assert.equal(repoMapBRes.json().data.serviceId, SERVICE_B_ID);

    // Cross-tenant serviceId reference must fail with 404
    const crossTenantLinkRes = await app.inject({
      method: 'POST',
      url: '/api/v1/github/repositories',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: {
        fullName: `acme-org/wrong-link-${suffix}`,
        serviceId: SERVICE_B_ID,
      },
    });
    assert.equal(crossTenantLinkRes.statusCode, 404);

    // Register a service with invalid repository format for negative testing
    const badSvcRes = await app.inject({
      method: 'POST',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: {
        id: SERVICE_BAD_REPO_ID,
        name: 'Broken Repo Service',
        slug: `broken-repo-${suffix}`,
        tier: 'TIER_3',
        team: 'Core',
        health: 'HEALTHY',
        environment: 'DEVELOPMENT',
        repository: REPO_BAD_FORMAT,
        dependencies: [],
        dependents: [],
      },
    });
    assert.equal(badSvcRes.statusCode, 201);
  });

  it('2. Enforces authentication, RBAC roles, tenant isolation, and repository validation', async () => {
    const unauthPost = await app.inject({
      method: 'POST',
      url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discover`,
    });
    assert.equal(unauthPost.statusCode, 401);

    const unauthGet = await app.inject({
      method: 'GET',
      url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discovered`,
    });
    assert.equal(unauthGet.statusCode, 401);

    // DEVELOPER cannot trigger discovery scan
    const devPost = await app.inject({
      method: 'POST',
      url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discover`,
      headers: { Authorization: `Bearer ${tokenDeveloperA}` },
    });
    assert.equal(devPost.statusCode, 403);

    // Cross-tenant POST and GET fail with 404
    const crossTenantPost = await app.inject({
      method: 'POST',
      url: `/api/v1/services/${SERVICE_B_ID}/dependencies/discover`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(crossTenantPost.statusCode, 404);

    const crossTenantGet = await app.inject({
      method: 'GET',
      url: `/api/v1/services/${SERVICE_B_ID}/dependencies/discovered`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(crossTenantGet.statusCode, 404);

    // Invalid repository format returns 400
    const badRepoPost = await app.inject({
      method: 'POST',
      url: `/api/v1/services/${SERVICE_BAD_REPO_ID}/dependencies/discover`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(badRepoPost.statusCode, 400);

    // Invalid reviewStatus filter on GET returns 400
    const badFilterGet = await app.inject({
      method: 'GET',
      url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discovered?reviewStatus=INVALID`,
      headers: { Authorization: `Bearer ${tokenDeveloperA}` },
    });
    assert.equal(badFilterGet.statusCode, 400);
  });

  it('3. Fails cleanly (503 GITHUB_NOT_CONFIGURED) when GitHub App credentials are missing — no simulation', async () => {
    config.githubAppId = '';
    config.githubInstallationId = '';
    config.githubAppPrivateKey = '';
    config.githubAppPrivateKeyPath = '';
    githubAppClient.clearCache();

    const prevAppId = process.env.GITHUB_APP_ID;
    const prevInstallId = process.env.GITHUB_INSTALLATION_ID;
    const prevKey = process.env.GITHUB_APP_PRIVATE_KEY;
    const prevKeyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH;

    delete process.env.GITHUB_APP_ID;
    delete process.env.GITHUB_INSTALLATION_ID;
    delete process.env.GITHUB_APP_PRIVATE_KEY;
    delete process.env.GITHUB_APP_PRIVATE_KEY_PATH;

    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discover`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(res.statusCode, 503);
      assert.equal(res.json().error.code, 'GITHUB_NOT_CONFIGURED');

      const listRes = await app.inject({
        method: 'GET',
        url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discovered`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(listRes.statusCode, 200);
      assert.equal(listRes.json().data.length, 0, 'No fake discoveries may be inserted');
    } finally {
      if (prevAppId !== undefined) process.env.GITHUB_APP_ID = prevAppId;
      if (prevInstallId !== undefined) process.env.GITHUB_INSTALLATION_ID = prevInstallId;
      if (prevKey !== undefined) process.env.GITHUB_APP_PRIVATE_KEY = prevKey;
      if (prevKeyPath !== undefined) process.env.GITHUB_APP_PRIVATE_KEY_PATH = prevKeyPath;
      restoreGitHubConfig();
    }
  });

  it('4. Fetches GitHub repo tree & blobs with real GitHubAppClient auth, persists findings, and deduplicates on rescan', async () => {
    config.githubAppId = '123456';
    config.githubInstallationId = '991001';
    config.githubAppPrivateKey = testPrivateKeyPem;
    config.githubAppPrivateKeyPath = '';
    githubAppClient.clearCache();

    const fileBlobs: Record<string, { sha: string; content: string }> = {
      'src/index.ts': {
        sha: 'sha-index-1',
        content: [
          "import express from 'express';",
          "import { publishMetric } from '@acme/telemetry/client';",
          "import { logInfo } from './utils/logger';",
          'export const app = express();',
        ].join('\n'),
      },
      'src/utils/logger.ts': {
        sha: 'sha-logger-2',
        content: "export function logInfo(msg: string) { return msg; }\n",
      },
      'node_modules/ignored/index.js': {
        sha: 'sha-ignored-nm',
        content: "const bad = require('should-not-scan');\n",
      },
      'README.md': {
        sha: 'sha-readme',
        content: '# Payments API\n',
      },
    };

    const requestsSeen: string[] = [];

    githubAppClient.setFetchImpl((async (url: string | URL, init?: RequestInit) => {
      const targetUrl = String(url);
      requestsSeen.push(targetUrl);

      if (targetUrl.endsWith('/app/installations/991001/access_tokens')) {
        assert.equal(init?.method, 'POST');
        const authHeader = (init?.headers as Record<string, string>)?.Authorization || '';
        assert.ok(authHeader.startsWith('Bearer '), 'Installation token exchange must send App JWT');
        return new Response(
          JSON.stringify({
            token: 'ghs_test_installation_token',
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const [owner, repo] = REPO_SHARED.split('/');
      const encodedRepoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

      if (targetUrl.endsWith(encodedRepoPath)) {
        return new Response(
          JSON.stringify({
            id: 4242,
            full_name: REPO_SHARED,
            name: repo,
            private: true,
            default_branch: 'main',
            html_url: `https://github.com/${REPO_SHARED}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (targetUrl.includes(`${encodedRepoPath}/git/trees/main?recursive=1`)) {
        return new Response(
          JSON.stringify({
            sha: 'tree-main-sha',
            truncated: false,
            tree: [
              { path: 'src', type: 'tree', sha: 'tree-src' },
              { path: 'src/index.ts', type: 'blob', sha: fileBlobs['src/index.ts'].sha, size: 120 },
              { path: 'src/utils/logger.ts', type: 'blob', sha: fileBlobs['src/utils/logger.ts'].sha, size: 55 },
              { path: 'node_modules/ignored/index.js', type: 'blob', sha: fileBlobs['node_modules/ignored/index.js'].sha, size: 42 },
              { path: 'README.md', type: 'blob', sha: fileBlobs['README.md'].sha, size: 15 },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      for (const blob of Object.values(fileBlobs)) {
        if (targetUrl.endsWith(`${encodedRepoPath}/git/blobs/${blob.sha}`)) {
          return new Response(
            JSON.stringify({
              sha: blob.sha,
              encoding: 'base64',
              content: Buffer.from(blob.content, 'utf8').toString('base64'),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }

      return new Response(JSON.stringify({ message: `Unexpected URL: ${targetUrl}` }), { status: 404 });
    }) as typeof fetch);

    try {
      const scanRes = await app.inject({
        method: 'POST',
        url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discover`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(scanRes.statusCode, 200);

      const scanData = scanRes.json().data;
      assert.equal(scanData.organizationId, ORG_A);
      assert.equal(scanData.serviceId, SERVICE_A_ID);
      assert.equal(scanData.source, 'GITHUB');
      assert.equal(scanData.repository, REPO_SHARED.toLowerCase());
      assert.equal(scanData.branch, 'main');
      assert.equal(scanData.scannedFiles, 2);
      assert.equal(scanData.findingsCreated, 3);
      assert.equal(scanData.findingsUpdated, 0);
      assert.deepEqual(scanData.errors, []);

      assert.ok(
        !requestsSeen.some((u) => u.includes('sha-ignored-nm') || u.includes('sha-readme')),
        'Ignored directories and non-source files must not be fetched as blobs'
      );

      // Verify GET /api/v1/services/:id/dependencies/discovered returns persisted dependencies
      const listRes = await app.inject({
        method: 'GET',
        url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discovered`,
        headers: { Authorization: `Bearer ${tokenDeveloperA}` },
      });
      assert.equal(listRes.statusCode, 200);
      const records: any[] = listRes.json().data;
      assert.equal(records.length, 3);

      const targets = new Map(records.map((r) => [r.target, r]));
      assert.equal(targets.get('express')?.dependencyKind, 'PACKAGE');
      assert.equal(targets.get('@acme/telemetry')?.dependencyKind, 'PACKAGE');
      assert.equal(targets.get('src/utils/logger.ts')?.dependencyKind, 'INTERNAL_MODULE');
      assert.equal(targets.get('express')?.reviewStatus, 'PENDING');

      if (isMongoConnected()) {
        const mongoRows = await getDependencyDiscoveriesCollection()
          ?.find({ organizationId: ORG_A, serviceId: SERVICE_A_ID })
          .toArray();
        assert.equal(mongoRows?.length, 3);
      }

      // Idempotent rescan updates existing records without duplicates
      const rescanRes = await app.inject({
        method: 'POST',
        url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discover`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(rescanRes.statusCode, 200);
      const rescanData = rescanRes.json().data;
      assert.equal(rescanData.findingsCreated, 0);
      assert.equal(rescanData.findingsUpdated, 3);

      const listAfterRes = await app.inject({
        method: 'GET',
        url: `/api/v1/services/${SERVICE_A_ID}/dependencies/discovered?reviewStatus=PENDING`,
        headers: { Authorization: `Bearer ${tokenDeveloperA}` },
      });
      assert.equal(listAfterRes.statusCode, 200);
      assert.equal(listAfterRes.json().data.length, 3);

      // ORG_B sees zero findings for its own isolated service until scanned
      const orgBListRes = await app.inject({
        method: 'GET',
        url: `/api/v1/services/${SERVICE_B_ID}/dependencies/discovered`,
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      });
      assert.equal(orgBListRes.statusCode, 200);
      assert.equal(orgBListRes.json().data.length, 0);
    } finally {
      restoreGitHubConfig();
    }
  });
});
