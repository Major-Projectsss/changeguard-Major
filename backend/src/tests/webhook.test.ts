import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { db } from '../db/index.js';
import {
    getChangesCollection,
    getIntegrationsCollection,
    getServicesCollection,
    isMongoConnected,
} from '../db/mongo.js';

describe('GitHub Webhook Payload Validation & Explicit Organization Resolution', () => {
    let app: FastifyInstance;
    const createdChangeIds: string[] = [];
    const createdServiceIds: string[] = [];
    const createdIntegrationIds: string[] = [];

    const EXPLICIT_SERVICE_REPO = 'org-alpha/payments-service';
    const EXPLICIT_SERVICE_ORG = 'org-alpha-explicit-01';

    const EXPLICIT_INTEGRATION_REPO = 'org-beta/billing-worker';
    const EXPLICIT_INTEGRATION_ORG = 'org-beta-explicit-02';

    const validPayload = (repoFullName = EXPLICIT_SERVICE_REPO, prNumber = 2401) => ({
        action: 'opened',
        repository: {
            full_name: repoFullName,
        },
        pull_request: {
            number: prNumber,
            title: 'Add circuit breaker around payment client calls',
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
        files: [
            { filename: 'src/services/paymentClient.ts', additions: 42, deletions: 8 },
            { filename: 'src/config/timeouts.ts', additions: 6, deletions: 2 },
        ],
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
        app = await buildApp();
        await app.ready();

        // Seed an explicit service mapping (repository + organization_id)
        const serviceRecord: any = {
            id: 'srv-webhook-test-explicit-01',
            organization_id: EXPLICIT_SERVICE_ORG,
            name: 'payments-service',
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
        };
        db.fullServices.push(serviceRecord);
        createdServiceIds.push(serviceRecord.id);
        if (isMongoConnected()) {
            await getServicesCollection()?.insertOne({ ...serviceRecord });
        }

        // Seed an explicit connected integration mapping (config.repository + config.organizationId)
        const integrationRecord: any = {
            id: 'int-webhook-test-explicit-02',
            name: 'GitHub Enterprise (Org Beta)',
            category: 'SCM',
            description: 'Test integration with explicit organization ID',
            iconName: 'GitBranch',
            status: 'CONNECTED',
            lastSyncAt: 'Just now',
            connectedRepositoriesOrClusters: 1,
            config: {
                repository: EXPLICIT_INTEGRATION_REPO,
                organizationId: EXPLICIT_INTEGRATION_ORG,
                webhookEnabled: true,
            },
        };
        db.integrations.push(integrationRecord);
        createdIntegrationIds.push(integrationRecord.id);
        if (isMongoConnected()) {
            await getIntegrationsCollection()?.insertOne({ ...integrationRecord });
        }
    });

    after(async () => {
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
        await app.close();
    });

    it('1. Explicit registered service mapping resolves organization and creates Change record', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: {
                'x-github-event': 'pull_request',
                'x-github-delivery': 'deliv-explicit-service-2401',
            },
            payload: validPayload(EXPLICIT_SERVICE_REPO, 2401),
        });

        assert.equal(res.statusCode, 200);
        const body = res.json();
        assert.equal(body.status, 'processed');
        assert.equal(body.number, 2401);
        assert.ok(body.changeId);
        createdChangeIds.push(body.changeId);

        const stored = await db.getChangeById(body.changeId, EXPLICIT_SERVICE_ORG);
        assert.ok(stored);
        assert.equal(stored.organization_id, EXPLICIT_SERVICE_ORG);
        assert.equal(stored.repository, EXPLICIT_SERVICE_REPO);
    });

    it('2. Explicit connected integration mapping resolves organization and creates Change record', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: {
                'x-github-event': 'pull_request',
                'x-github-delivery': 'deliv-explicit-integration-2402',
            },
            payload: validPayload(EXPLICIT_INTEGRATION_REPO, 2402),
        });

        assert.equal(res.statusCode, 200);
        const body = res.json();
        assert.equal(body.status, 'processed');
        assert.equal(body.number, 2402);
        assert.ok(body.changeId);
        createdChangeIds.push(body.changeId);

        const stored = await db.getChangeById(body.changeId, EXPLICIT_INTEGRATION_ORG);
        assert.ok(stored);
        assert.equal(stored.organization_id, EXPLICIT_INTEGRATION_ORG);
        assert.equal(stored.repository, EXPLICIT_INTEGRATION_REPO);
    });

    it('3. Unmapped repository is rejected with HTTP 400 and creates no Change record', async () => {
        const beforeCount = await countAllChanges();
        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload: validPayload('unmapped-org/unknown-service', 2403),
        });

        assert.equal(res.statusCode, 400);
        assert.equal(await countAllChanges(), beforeCount);
    });

    it('4. Having exactly one organization in memory does not make an unmapped repository valid', async () => {
        const distinctOrgs = new Set(db.users.map((u) => u.organization_id).filter(Boolean));
        assert.equal(distinctOrgs.size, 1, 'Precondition: db.users contains exactly one organization');

        const beforeCount = await countAllChanges();

        // A repository without an explicit service/integration organization mapping must fail even when only 1 org exists in db.users
        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload: validPayload('single-org-test/no-explicit-mapping', 2404),
        });

        if (res.statusCode === 200 && res.json()?.changeId) {
            createdChangeIds.push(res.json().changeId);
        }

        assert.equal(res.statusCode, 400);
        assert.equal(await countAllChanges(), beforeCount);
    });

    it('5. Rejects payload with missing repository (HTTP 400) without creating DB record', async () => {
        const beforeCount = await countAllChanges();
        const payload: any = validPayload();
        delete payload.repository;

        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload,
        });

        assert.equal(res.statusCode, 400);
        assert.equal(await countAllChanges(), beforeCount);
    });

    it('6. Rejects payload with missing PR number (HTTP 400) without creating DB record', async () => {
        const beforeCount = await countAllChanges();
        const payload: any = validPayload();
        delete payload.pull_request.number;

        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload,
        });

        assert.equal(res.statusCode, 400);
        assert.equal(await countAllChanges(), beforeCount);
    });

    it('7. Rejects payload with missing title (HTTP 400) without creating DB record', async () => {
        const beforeCount = await countAllChanges();
        const payload: any = validPayload();
        payload.pull_request.title = '   ';

        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload,
        });

        assert.equal(res.statusCode, 400);
        assert.equal(await countAllChanges(), beforeCount);
    });

    it('8. Rejects payload with missing author (HTTP 400) without creating DB record', async () => {
        const beforeCount = await countAllChanges();
        const payload: any = validPayload();
        delete payload.pull_request.user;

        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload,
        });

        assert.equal(res.statusCode, 400);
        assert.equal(await countAllChanges(), beforeCount);
    });

    it('9. Rejects payload with missing source or target branches (HTTP 400) without creating DB record', async () => {
        const beforeCount = await countAllChanges();

        const missingSource: any = validPayload();
        delete missingSource.pull_request.head.ref;
        const resSource = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload: missingSource,
        });
        assert.equal(resSource.statusCode, 400);

        const missingTarget: any = validPayload();
        delete missingTarget.pull_request.base.ref;
        const resTarget = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload: missingTarget,
        });
        assert.equal(resTarget.statusCode, 400);

        assert.equal(await countAllChanges(), beforeCount);
    });

    it('10. Rejects payload with missing commit SHA (HTTP 400) without creating DB record', async () => {
        const beforeCount = await countAllChanges();
        const payload: any = validPayload();
        delete payload.pull_request.head.sha;

        const res = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload,
        });

        assert.equal(res.statusCode, 400);
        assert.equal(await countAllChanges(), beforeCount);
    });

    it('11. Rejects payload with missing or empty changed files (HTTP 400) without creating DB record', async () => {
        const beforeCount = await countAllChanges();

        const missingFiles: any = validPayload();
        delete missingFiles.files;
        const resMissing = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload: missingFiles,
        });
        assert.equal(resMissing.statusCode, 400);

        const emptyFiles: any = validPayload();
        emptyFiles.files = [];
        const resEmpty = await app.inject({
            method: 'POST',
            url: '/api/v1/webhook/github',
            headers: { 'x-github-event': 'pull_request' },
            payload: emptyFiles,
        });
        assert.equal(resEmpty.statusCode, 400);

        assert.equal(await countAllChanges(), beforeCount);
    });
});