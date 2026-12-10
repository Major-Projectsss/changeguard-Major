import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { db } from '../db/index.js';
import {
  connectMongo,
  closeMongo,
  isMongoConnected,
  getAuditCollection,
  getDependencyDiscoveriesCollection,
  getServicesCollection,
  getUsersCollection,
} from '../db/mongo.js';
import { DependencyDiscoveryService } from '../modules/dependency-discovery/dependency-discovery.service.js';
import type { DependencyDiscoveryRecord } from '../modules/dependency-discovery/dependency-discovery.types.js';

describe('Task 2: Dependency Discovery Review Workflow (View, Approve, Reject)', () => {
  let app: FastifyInstance;
  let mongoStartedHere = false;

  const suffix = `${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
  const ORG_A = `org-review-a-${suffix}`;
  const ORG_B = `org-review-b-${suffix}`;

  const SVC_A1_ID = `srv-rev-a1-${suffix}`;
  const SVC_A2_ID = `srv-rev-a2-${suffix}`;
  const SVC_B1_ID = `srv-rev-b1-${suffix}`;

  let adminAUserId = '';
  let approverAUserId = '';
  let sreAUserId = '';
  let developerAUserId = '';

  let tokenAdminA = '';
  let tokenApproverA = '';
  let tokenSreA = '';
  let tokenDeveloperA = '';
  let tokenAdminB = '';

  let depInternalA1Id = '';
  let depPackageExpressA1Id = '';
  let depPackageZodA2Id = '';
  let depDatabaseA1Id = '';
  let depOrgBId = '';

  before(async () => {
    const alreadyConnected = isMongoConnected();
    if (!alreadyConnected) {
      await connectMongo();
      mongoStartedHere = isMongoConnected();
    }

    app = await buildApp();
    await app.ready();

    const pwHash = await bcrypt.hash('ReviewPass#2026', 10);

    const adminA = await db.createUser({
      organization_id: ORG_A,
      name: 'Review Admin A',
      email: `admin-a-${suffix}@review.test`,
      password_hash: pwHash,
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });
    const approverA = await db.createUser({
      organization_id: ORG_A,
      name: 'Review Approver A',
      email: `approver-a-${suffix}@review.test`,
      password_hash: pwHash,
      role: 'APPROVER',
      is_active: true,
      sso_subject: null,
    });
    const sreA = await db.createUser({
      organization_id: ORG_A,
      name: 'Review SRE A',
      email: `sre-a-${suffix}@review.test`,
      password_hash: pwHash,
      role: 'SRE',
      is_active: true,
      sso_subject: null,
    });
    const devA = await db.createUser({
      organization_id: ORG_A,
      name: 'Review Developer A',
      email: `dev-a-${suffix}@review.test`,
      password_hash: pwHash,
      role: 'DEVELOPER',
      is_active: true,
      sso_subject: null,
    });
    const adminB = await db.createUser({
      organization_id: ORG_B,
      name: 'Review Admin B',
      email: `admin-b-${suffix}@review.test`,
      password_hash: pwHash,
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });

    adminAUserId = adminA.id;
    approverAUserId = approverA.id;
    sreAUserId = sreA.id;
    developerAUserId = devA.id;

    tokenAdminA = app.jwt.sign({
      userId: adminA.id,
      email: adminA.email,
      name: adminA.name,
      role: adminA.role,
      organizationId: ORG_A,
    });
    tokenApproverA = app.jwt.sign({
      userId: approverA.id,
      email: approverA.email,
      name: approverA.name,
      role: approverA.role,
      organizationId: ORG_A,
    });
    tokenSreA = app.jwt.sign({
      userId: sreA.id,
      email: sreA.email,
      name: sreA.name,
      role: sreA.role,
      organizationId: ORG_A,
    });
    tokenDeveloperA = app.jwt.sign({
      userId: devA.id,
      email: devA.email,
      name: devA.name,
      role: devA.role,
      organizationId: ORG_A,
    });
    tokenAdminB = app.jwt.sign({
      userId: adminB.id,
      email: adminB.email,
      name: adminB.name,
      role: adminB.role,
      organizationId: ORG_B,
    });

    // Register services in ORG_A and ORG_B
    await db.upsertService({
      id: SVC_A1_ID,
      organizationId: ORG_A,
      name: 'Review Auth Service',
      slug: `rev-auth-${suffix}`,
      description: 'Test service A1',
      tier: 'TIER_1',
      owner: { team: 'Core', lead: 'Lead', slackChannel: '#core' },
      repository: 'acme/rev-auth',
      environment: 'DEVELOPMENT',
      health: 'HEALTHY',
      currentRisk: 'LOW',
      riskScore: 0,
      uptimePercentage: 100,
      deploymentsCount: 0,
      activeDeploymentsCount: 0,
      incidentsCount: 0,
      lastDeploymentAt: '',
      lastDeploymentVersion: '',
      telemetry: { errorRate: 0, p95Latency: 0, requestsPerSecond: 0, cpuPercentage: 0, memoryPercentage: 0 },
      dependencies: [],
      dependents: [],
      tags: [],
    });

    await db.upsertService({
      id: SVC_A2_ID,
      organizationId: ORG_A,
      name: 'Review Billing Worker',
      slug: `rev-billing-${suffix}`,
      description: 'Test service A2',
      tier: 'TIER_2',
      owner: { team: 'Billing', lead: 'Lead', slackChannel: '#billing' },
      repository: 'acme/rev-billing',
      environment: 'DEVELOPMENT',
      health: 'HEALTHY',
      currentRisk: 'LOW',
      riskScore: 0,
      uptimePercentage: 100,
      deploymentsCount: 0,
      activeDeploymentsCount: 0,
      incidentsCount: 0,
      lastDeploymentAt: '',
      lastDeploymentVersion: '',
      telemetry: { errorRate: 0, p95Latency: 0, requestsPerSecond: 0, cpuPercentage: 0, memoryPercentage: 0 },
      dependencies: [],
      dependents: [],
      tags: [],
    });

    await db.upsertService({
      id: SVC_B1_ID,
      organizationId: ORG_B,
      name: 'Isolated Org B Service',
      slug: `rev-b1-${suffix}`,
      description: 'Test service B1',
      tier: 'TIER_1',
      owner: { team: 'B', lead: 'Lead', slackChannel: '#b' },
      repository: 'orgb/service',
      environment: 'DEVELOPMENT',
      health: 'HEALTHY',
      currentRisk: 'LOW',
      riskScore: 0,
      uptimePercentage: 100,
      deploymentsCount: 0,
      activeDeploymentsCount: 0,
      incidentsCount: 0,
      lastDeploymentAt: '',
      lastDeploymentVersion: '',
      telemetry: { errorRate: 0, p95Latency: 0, requestsPerSecond: 0, cpuPercentage: 0, memoryPercentage: 0 },
      dependencies: [],
      dependents: [],
      tags: [],
    });

    const now = new Date().toISOString();
    const mkFingerprint = (org: string, svc: string, src: string, kind: string, target: string) =>
      crypto.createHash('sha256').update([org, svc, src, kind, target].join('|')).digest('hex');

    const records: DependencyDiscoveryRecord[] = [
      {
        id: `dep-int-a1-${suffix}`,
        organizationId: ORG_A,
        serviceId: SVC_A1_ID,
        repositoryPath: 'github://acme/rev-auth@main',
        sourceFile: 'src/server.ts',
        target: 'src/auth/jwtVerifier.ts',
        dependencyKind: 'INTERNAL_MODULE',
        evidence: [{ evidenceType: 'SOURCE_IMPORT', sourceFile: 'src/server.ts', observedValue: './auth/jwtVerifier', classification: 'INFERRED' }],
        reviewStatus: 'PENDING',
        fingerprint: mkFingerprint(ORG_A, SVC_A1_ID, 'src/server.ts', 'INTERNAL_MODULE', 'src/auth/jwtVerifier.ts'),
        firstSeenAt: now,
        lastSeenAt: now,
      },
      {
        id: `dep-pkg-exp-a1-${suffix}`,
        organizationId: ORG_A,
        serviceId: SVC_A1_ID,
        repositoryPath: 'github://acme/rev-auth@main',
        sourceFile: 'src/app.ts',
        target: 'express',
        dependencyKind: 'PACKAGE',
        evidence: [{ evidenceType: 'SOURCE_IMPORT', sourceFile: 'src/app.ts', observedValue: 'express', classification: 'INFERRED' }],
        reviewStatus: 'PENDING',
        fingerprint: mkFingerprint(ORG_A, SVC_A1_ID, 'src/app.ts', 'PACKAGE', 'express'),
        firstSeenAt: now,
        lastSeenAt: now,
      },
      {
        id: `dep-db-a1-${suffix}`,
        organizationId: ORG_A,
        serviceId: SVC_A1_ID,
        repositoryPath: 'github://acme/rev-auth@main',
        sourceFile: 'src/db/client.ts',
        target: 'mongodb-primary',
        dependencyKind: 'DATABASE',
        evidence: [{ evidenceType: 'DATABASE_CLIENT', sourceFile: 'src/db/client.ts', observedValue: 'MongoClient', classification: 'INFERRED' }],
        reviewStatus: 'PENDING',
        fingerprint: mkFingerprint(ORG_A, SVC_A1_ID, 'src/db/client.ts', 'DATABASE', 'mongodb-primary'),
        firstSeenAt: now,
        lastSeenAt: now,
      },
      {
        id: `dep-pkg-zod-a2-${suffix}`,
        organizationId: ORG_A,
        serviceId: SVC_A2_ID,
        repositoryPath: 'github://acme/rev-billing@main',
        sourceFile: 'src/billing/validator.ts',
        target: 'zod',
        dependencyKind: 'PACKAGE',
        evidence: [{ evidenceType: 'SOURCE_IMPORT', sourceFile: 'src/billing/validator.ts', observedValue: 'zod', classification: 'INFERRED' }],
        reviewStatus: 'PENDING',
        fingerprint: mkFingerprint(ORG_A, SVC_A2_ID, 'src/billing/validator.ts', 'PACKAGE', 'zod'),
        firstSeenAt: now,
        lastSeenAt: now,
      },
      {
        id: `dep-orgb-${suffix}`,
        organizationId: ORG_B,
        serviceId: SVC_B1_ID,
        repositoryPath: 'github://orgb/service@main',
        sourceFile: 'src/index.ts',
        target: 'fastify',
        dependencyKind: 'PACKAGE',
        evidence: [{ evidenceType: 'SOURCE_IMPORT', sourceFile: 'src/index.ts', observedValue: 'fastify', classification: 'INFERRED' }],
        reviewStatus: 'PENDING',
        fingerprint: mkFingerprint(ORG_B, SVC_B1_ID, 'src/index.ts', 'PACKAGE', 'fastify'),
        firstSeenAt: now,
        lastSeenAt: now,
      },
    ];

    for (const r of records) {
      await db.upsertDependencyDiscovery(r);
    }

    depInternalA1Id = records[0].id;
    depPackageExpressA1Id = records[1].id;
    depDatabaseA1Id = records[2].id;
    depPackageZodA2Id = records[3].id;
    depOrgBId = records[4].id;
  });

  after(async () => {
    if (isMongoConnected()) {
      await getDependencyDiscoveriesCollection()?.deleteMany({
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

    db.dependencyDiscoveries = db.dependencyDiscoveries.filter(
      (r) => r.organizationId !== ORG_A && r.organizationId !== ORG_B
    );
    db.fullServices = db.fullServices.filter(
      (s) => s.organizationId !== ORG_A && s.organizationId !== ORG_B
    );
    db.auditEvents = db.auditEvents.filter(
      (e) => e.organizationId !== ORG_A && e.organizationId !== ORG_B
    );

    await app.close();
    if (mongoStartedHere) {
      await closeMongo();
    }
  });

  it('1. Rejects unauthenticated requests with 401 and blocks DEVELOPER mutations with 403', async () => {
    const unauthList = await app.inject({ method: 'GET', url: '/api/v1/dependencies/discovered' });
    assert.equal(unauthList.statusCode, 401);

    const unauthGet = await app.inject({ method: 'GET', url: `/api/v1/dependencies/discovered/${depInternalA1Id}` });
    assert.equal(unauthGet.statusCode, 401);

    const unauthApprove = await app.inject({ method: 'POST', url: `/api/v1/dependencies/discovered/${depInternalA1Id}/approve` });
    assert.equal(unauthApprove.statusCode, 401);

    const unauthReject = await app.inject({ method: 'POST', url: `/api/v1/dependencies/discovered/${depInternalA1Id}/reject` });
    assert.equal(unauthReject.statusCode, 401);

    // DEVELOPER can view, cannot approve or reject
    const devList = await app.inject({
      method: 'GET',
      url: '/api/v1/dependencies/discovered',
      headers: { Authorization: `Bearer ${tokenDeveloperA}` },
    });
    assert.equal(devList.statusCode, 200);

    const devApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depInternalA1Id}/approve`,
      headers: { Authorization: `Bearer ${tokenDeveloperA}` },
    });
    assert.equal(devApprove.statusCode, 403);

    const devReject = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depInternalA1Id}/reject`,
      headers: { Authorization: `Bearer ${tokenDeveloperA}` },
    });
    assert.equal(devReject.statusCode, 403);
  });

  it('2. Supports list, filters, search by sourceFile and target, status counts, and single-record GET with tenant isolation', async () => {
    // Org-wide list returns only ORG_A's 4 records
    const listAll = await app.inject({
      method: 'GET',
      url: '/api/v1/dependencies/discovered',
      headers: { Authorization: `Bearer ${tokenDeveloperA}` },
    });
    assert.equal(listAll.statusCode, 200);
    const bodyAll = listAll.json();
    assert.equal(bodyAll.meta.total, 4);
    assert.deepEqual(bodyAll.meta.counts, { pending: 4, approved: 0, rejected: 0 });
    assert.ok(bodyAll.data.every((r: DependencyDiscoveryRecord) => r.organizationId === ORG_A));

    // Filter by serviceId + dependencyKind
    const filterPkg = await app.inject({
      method: 'GET',
      url: `/api/v1/dependencies/discovered?serviceId=${SVC_A1_ID}&dependencyKind=PACKAGE`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(filterPkg.statusCode, 200);
    assert.equal(filterPkg.json().meta.total, 1);
    assert.equal(filterPkg.json().data[0].id, depPackageExpressA1Id);

    // Service-scoped enhanced GET with search by sourceFile
    const searchSource = await app.inject({
      method: 'GET',
      url: `/api/v1/services/${SVC_A1_ID}/dependencies/discovered?search=src/db/client`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(searchSource.statusCode, 200);
    assert.equal(searchSource.json().meta.total, 1);
    assert.equal(searchSource.json().data[0].id, depDatabaseA1Id);

    // Search by target
    const searchTarget = await app.inject({
      method: 'GET',
      url: '/api/v1/dependencies/discovered?search=jwtVerifier',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(searchTarget.statusCode, 200);
    assert.equal(searchTarget.json().meta.total, 1);
    assert.equal(searchTarget.json().data[0].id, depInternalA1Id);

    // Single record GET
    const getOne = await app.inject({
      method: 'GET',
      url: `/api/v1/dependencies/discovered/${depPackageZodA2Id}`,
      headers: { Authorization: `Bearer ${tokenDeveloperA}` },
    });
    assert.equal(getOne.statusCode, 200);
    assert.equal(getOne.json().data.target, 'zod');

    // Cross-tenant GET / approve / reject must return 404
    const crossGet = await app.inject({
      method: 'GET',
      url: `/api/v1/dependencies/discovered/${depOrgBId}`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(crossGet.statusCode, 404);

    const crossApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depOrgBId}/approve`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(crossApprove.statusCode, 404);

    const crossReject = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depOrgBId}/reject`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(crossReject.statusCode, 404);

    // Confirm ORG_B record is untouched
    const orgBCheck = await app.inject({
      method: 'GET',
      url: `/api/v1/dependencies/discovered/${depOrgBId}`,
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    assert.equal(orgBCheck.statusCode, 200);
    assert.equal(orgBCheck.json().data.reviewStatus, 'PENDING');
  });

  it('3. Validates enum filters, IDs, and review notes with HTTP 400', async () => {
    const badStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/dependencies/discovered?reviewStatus=UNKNOWN_STATE',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(badStatus.statusCode, 400);

    const badKind = await app.inject({
      method: 'GET',
      url: '/api/v1/dependencies/discovered?dependencyKind=INVALID_KIND',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(badKind.statusCode, 400);

    const blankIdApprove = await app.inject({
      method: 'POST',
      url: '/api/v1/dependencies/discovered/%20%20/approve',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(blankIdApprove.statusCode, 400);

    const longNoteApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depInternalA1Id}/approve`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: { note: 'x'.repeat(501) },
    });
    assert.equal(longNoteApprove.statusCode, 400);

    const nonStringNoteReject = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depInternalA1Id}/reject`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: { reason: 12345 },
    });
    assert.equal(nonStringNoteReject.statusCode, 400);
  });

  it('4. Approves and rejects dependencies using session reviewer identity, persists metadata + audit events, and blocks duplicate decisions', async () => {
    // Attempt to spoof reviewer identity in body; must be ignored in favor of authenticated APPROVER session
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depInternalA1Id}/approve`,
      headers: { Authorization: `Bearer ${tokenApproverA}` },
      payload: {
        note: 'Verified internal JWT module import',
        reviewedBy: 'spoofed-user-id',
        reviewedByName: 'Spoofed Attacker',
        reviewedByEmail: 'spoofed@evil.test',
      },
    });
    assert.equal(approveRes.statusCode, 200);
    const approved = approveRes.json().data;
    assert.equal(approved.reviewStatus, 'APPROVED');
    assert.equal(approved.reviewedBy, approverAUserId);
    assert.equal(approved.reviewedByName, 'Review Approver A');
    assert.equal(approved.reviewedByEmail, `approver-a-${suffix}@review.test`);
    assert.equal(approved.reviewNote, 'Verified internal JWT module import');
    assert.ok(approved.reviewedAt && !Number.isNaN(Date.parse(approved.reviewedAt)));

    // SRE rejects another dependency with reason/note
    const rejectRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depDatabaseA1Id}/reject`,
      headers: { Authorization: `Bearer ${tokenSreA}` },
      payload: {
        reason: 'Deprecated legacy cluster reference',
        reviewedBy: developerAUserId,
      },
    });
    assert.equal(rejectRes.statusCode, 200);
    const rejected = rejectRes.json().data;
    assert.equal(rejected.reviewStatus, 'REJECTED');
    assert.equal(rejected.reviewedBy, sreAUserId);
    assert.equal(rejected.reviewedByName, 'Review SRE A');
    assert.equal(rejected.reviewNote, 'Deprecated legacy cluster reference');
    assert.ok(rejected.reviewedAt);

    // Verify counts updated accurately (even when filtered by reviewStatus)
    const filteredApproved = await app.inject({
      method: 'GET',
      url: `/api/v1/services/${SVC_A1_ID}/dependencies/discovered?reviewStatus=APPROVED`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(filteredApproved.statusCode, 200);
    assert.equal(filteredApproved.json().meta.total, 1);
    assert.deepEqual(filteredApproved.json().meta.counts, { pending: 1, approved: 1, rejected: 1 });

    // Duplicate & conflicting transitions return 409 Conflict without overwriting
    const dupApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depInternalA1Id}/approve`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: { note: 'Trying to overwrite' },
    });
    assert.equal(dupApprove.statusCode, 409);

    const conflictReject = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depInternalA1Id}/reject`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
      payload: { reason: 'Conflicting reject' },
    });
    assert.equal(conflictReject.statusCode, 409);

    const dupReject = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depDatabaseA1Id}/reject`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(dupReject.statusCode, 409);

    const conflictApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/dependencies/discovered/${depDatabaseA1Id}/approve`,
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.equal(conflictApprove.statusCode, 409);

    // Verify MongoDB persistence of review metadata & audit events
    const storedApproved = await db.getDependencyDiscoveryById(depInternalA1Id, ORG_A);
    assert.equal(storedApproved?.reviewStatus, 'APPROVED');
    assert.equal(storedApproved?.reviewedBy, approverAUserId);
    assert.equal(storedApproved?.reviewNote, 'Verified internal JWT module import');

    const storedRejected = await db.getDependencyDiscoveryById(depDatabaseA1Id, ORG_A);
    assert.equal(storedRejected?.reviewStatus, 'REJECTED');
    assert.equal(storedRejected?.reviewedBy, sreAUserId);
    assert.equal(storedRejected?.reviewNote, 'Deprecated legacy cluster reference');

    const auditEvents = await db.listAuditEvents(ORG_A, { limit: 20 });
    const approveAudit = auditEvents.data.find(
      (e) =>
        e.action === 'DEPENDENCY_DISCOVERY_APPROVED' &&
        e.metadata?.discoveryId === depInternalA1Id
    );
    const rejectAudit = auditEvents.data.find(
      (e) =>
        e.action === 'DEPENDENCY_DISCOVERY_REJECTED' &&
        e.metadata?.discoveryId === depDatabaseA1Id
    );

    assert.ok(approveAudit, 'DEPENDENCY_DISCOVERY_APPROVED audit event must persist');
    assert.equal(approveAudit.actor.id, approverAUserId);
    assert.equal(approveAudit.metadata?.previousStatus, 'PENDING');
    assert.equal(approveAudit.metadata?.reviewStatus, 'APPROVED');
    assert.equal(approveAudit.metadata?.reviewNote, 'Verified internal JWT module import');
    assert.equal(approveAudit.result, 'SUCCESS');

    assert.ok(rejectAudit, 'DEPENDENCY_DISCOVERY_REJECTED audit event must persist');
    assert.equal(rejectAudit.actor.id, sreAUserId);
    assert.equal(rejectAudit.metadata?.previousStatus, 'PENDING');
    assert.equal(rejectAudit.metadata?.reviewStatus, 'REJECTED');
    assert.equal(rejectAudit.metadata?.reviewNote, 'Deprecated legacy cluster reference');
    assert.equal(rejectAudit.result, 'SUCCESS');
  });

  it('5. Preserves APPROVED and REJECTED review status and reviewer metadata across rescans', async () => {
    const tmpRepo = await fs.mkdtemp(path.join(os.tmpdir(), 'cg-task2-rescan-'));
    try {
      await fs.mkdir(path.join(tmpRepo, 'src', 'auth'), { recursive: true });
      await fs.writeFile(path.join(tmpRepo, 'src', 'auth', 'jwtVerifier.ts'), 'export const verify = () => true;\n');
      await fs.writeFile(
        path.join(tmpRepo, 'src', 'server.ts'),
        "import { verify } from './auth/jwtVerifier';\nexport const ok = verify();\n"
      );

      // Local scan shares fingerprint for (ORG_A, SVC_A1_ID, src/server.ts, INTERNAL_MODULE, src/auth/jwtVerifier.ts)
      const scanRes = await DependencyDiscoveryService.scanServiceRepository({
        organizationId: ORG_A,
        serviceId: SVC_A1_ID,
        repositoryPath: tmpRepo,
      });
      assert.equal(scanRes.findingsCreated, 0);
      assert.equal(scanRes.findingsUpdated, 1);

      const afterApproved = await db.getDependencyDiscoveryById(depInternalA1Id, ORG_A);
      assert.equal(afterApproved?.reviewStatus, 'APPROVED');
      assert.equal(afterApproved?.reviewedBy, approverAUserId);
      assert.equal(afterApproved?.reviewedByName, 'Review Approver A');
      assert.equal(afterApproved?.reviewNote, 'Verified internal JWT module import');

      // Also rescan-upsert the REJECTED record directly to ensure REJECTED stays intact
      const existingRejected = await db.getDependencyDiscoveryById(depDatabaseA1Id, ORG_A);
      assert.ok(existingRejected);
      const rescannedRejected = await db.upsertDependencyDiscovery({
        ...existingRejected,
        id: crypto.randomUUID(),
        reviewStatus: 'PENDING',
        reviewedAt: undefined,
        reviewedBy: undefined,
      });
      assert.equal(rescannedRejected.id, depDatabaseA1Id);
      assert.equal(rescannedRejected.reviewStatus, 'REJECTED');
      assert.equal(rescannedRejected.reviewedBy, sreAUserId);
      assert.equal(rescannedRejected.reviewNote, 'Deprecated legacy cluster reference');
    } finally {
      await fs.rm(tmpRepo, { recursive: true, force: true });
    }
  });

  it('6. Fails loudly and handles consistency when database or audit persistence fails', async () => {
    // 6a. Audit failure triggers compensating rollback to PENDING and returns 500 (never fake 200)
    const origAppendAuditEvent = db.appendAuditEvent.bind(db);
    db.appendAuditEvent = async () => {
      throw new Error('Simulated audit store write failure');
    };

    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/dependencies/discovered/${depPackageExpressA1Id}/approve`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
        payload: { note: 'Should roll back on audit failure' },
      });
      assert.equal(res.statusCode, 500);
      assert.match(res.json().error.message, /rolled back/i);

      const afterRollback = await db.getDependencyDiscoveryById(depPackageExpressA1Id, ORG_A);
      assert.equal(afterRollback?.reviewStatus, 'PENDING');
      assert.equal(afterRollback?.reviewedBy, undefined);
      assert.equal(afterRollback?.reviewedAt, undefined);
    } finally {
      db.appendAuditEvent = origAppendAuditEvent;
    }

    // 6b. Database update failure returns 500 loudly instead of fake success
    const origUpdateReview = db.updateDependencyDiscoveryReview.bind(db);
    db.updateDependencyDiscoveryReview = async () => {
      throw new Error('Simulated MongoDB write failure');
    };

    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/v1/dependencies/discovered/${depPackageExpressA1Id}/reject`,
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.equal(res.statusCode, 500);
    } finally {
      db.updateDependencyDiscoveryReview = origUpdateReview;
    }
  });
});
