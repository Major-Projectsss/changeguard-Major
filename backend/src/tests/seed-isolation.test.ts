import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { buildApp } from '../app.js';
import { db, createNeutralSettings } from '../db/index.js';
import { config } from '../config/env.js';
import { connectMongo, closeMongo, getMongoDb } from '../db/mongo.js';

function evaluateEnvConfig(envOverrides: Record<string, string | undefined>): {
    isTestRuntime: boolean;
    mongodbUri: string;
    mongodbDbName: string;
} {
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
    for (const [k, v] of Object.entries(envOverrides)) {
        if (v === undefined) {
            delete cleanEnv[k];
        } else {
            cleanEnv[k] = v;
        }
    }

    const script = `
        import { config } from './src/config/env.js';
        console.log(JSON.stringify({
            isTestRuntime: config.isTestRuntime,
            mongodbUri: config.mongodbUri,
            mongodbDbName: config.mongodbDbName,
        }));
    `;

    const stdout = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
        cwd: process.cwd(),
        env: cleanEnv,
        encoding: 'utf8',
    });

    const lines = stdout.trim().split(/\r?\n/);
    return JSON.parse(lines[lines.length - 1]);
}

describe('Seed-System Isolation, Neutral Defaults & Authentication Integrity', () => {
    before(async () => {
        await connectMongo();
        const mongoDb = getMongoDb();
        if (mongoDb) {
            await mongoDb.collection('users').deleteMany({ email: /@acme\.corp$/i });
        }
    });

    after(async () => {
        // Restore test fixtures in memory for subsequent suites in the same process
        await db.seedDemoData(false);
        await closeMongo();
    });

    it('1. Live API config disables automatic demo seeding and targets isolated local test URI by default', () => {
        assert.equal(config.enableDemoSeed, false, 'ENABLE_DEMO_SEED must default to false in Live API mode');
        assert.equal(config.isTestRuntime, true, 'Test runner must run in isolated test mode');
        assert.equal(
            config.mongodbUri,
            process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017/changeguard_test',
            'Test runtime must never fall back to production MONGODB_URI'
        );
        assert.ok(config.mongodbDbName.endsWith('_test'), `Test DB (${config.mongodbDbName}) must be isolated from production DB`);
    });

    it('1b. Test runtime never falls back to MONGODB_URI and respects explicit MONGODB_TEST_URI & MONGODB_TEST_DB_NAME', () => {
        const prodUri = 'mongodb+srv://prod-user:prod-pass@cluster0.example.mongodb.net/changeguard';

        const testWithoutTestUri = evaluateEnvConfig({
            NODE_ENV: 'test',
            CG_TEST_MODE: 'true',
            MONGODB_URI: prodUri,
            MONGODB_TEST_URI: undefined,
            MONGODB_DB_NAME: 'changeguard',
            MONGODB_TEST_DB_NAME: undefined,
        });
        assert.equal(testWithoutTestUri.isTestRuntime, true);
        assert.equal(testWithoutTestUri.mongodbUri, 'mongodb://127.0.0.1:27017/changeguard_test');
        assert.notEqual(testWithoutTestUri.mongodbUri, prodUri);
        assert.equal(testWithoutTestUri.mongodbDbName, 'changeguard_test');

        const explicitTestUri = 'mongodb://127.0.0.1:27018/custom_ci_test';
        const testWithExplicitTestUri = evaluateEnvConfig({
            NODE_ENV: 'test',
            CG_TEST_MODE: 'true',
            MONGODB_URI: prodUri,
            MONGODB_TEST_URI: explicitTestUri,
            MONGODB_DB_NAME: 'changeguard',
            MONGODB_TEST_DB_NAME: 'custom_ci_test_db',
        });
        assert.equal(testWithExplicitTestUri.isTestRuntime, true);
        assert.equal(testWithExplicitTestUri.mongodbUri, explicitTestUri);
        assert.equal(testWithExplicitTestUri.mongodbDbName, 'custom_ci_test_db');

        const liveRuntime = evaluateEnvConfig({
            NODE_ENV: 'production',
            CG_TEST_MODE: undefined,
            MONGODB_URI: prodUri,
            MONGODB_TEST_URI: explicitTestUri,
            MONGODB_DB_NAME: 'changeguard',
            MONGODB_TEST_DB_NAME: 'custom_ci_test_db',
        });
        assert.equal(liveRuntime.isTestRuntime, false);
        assert.equal(liveRuntime.mongodbUri, prodUri);
        assert.equal(liveRuntime.mongodbDbName, 'changeguard');
    });

    it('2. Neutral state initializes zero Acme seed records and empty collections', async () => {
        db.initNeutralDefaults();

        assert.equal(db.organizations.length, 0);
        assert.equal(db.users.length, 0);
        assert.equal(db.apiKeys.length, 0);
        assert.equal(db.changes.length, 0);
        assert.equal(db.fullServices.length, 0);
        assert.equal(db.policies.length, 0);
        assert.equal(db.deployments.length, 0);
        assert.equal(db.incidents.length, 0);
        assert.equal(db.auditEvents.length, 0);
        assert.equal(db.integrations.length, 0);

        const unconfiguredOrg = 'org-fresh-live-01';
        const [services, changes, deployments, incidents, policies, integrations] = await Promise.all([
            db.listServices(unconfiguredOrg),
            db.listChanges(unconfiguredOrg),
            db.listDeployments(unconfiguredOrg),
            db.listIncidents(unconfiguredOrg),
            db.listPolicies(unconfiguredOrg),
            db.listIntegrations(unconfiguredOrg),
        ]);

        assert.deepEqual(services, []);
        assert.deepEqual(changes.data, []);
        assert.equal(changes.total, 0);
        assert.deepEqual(deployments, []);
        assert.deepEqual(incidents, []);
        assert.deepEqual(policies, []);
        assert.deepEqual(integrations, []);
    });

    it('3. Neutral settings defaults are returned for an unconfigured organization', async () => {
        db.initNeutralDefaults();
        const neutral = createNeutralSettings();
        const fetched = await db.getSettings('org-unconfigured-99');

        assert.equal(fetched.general.orgName, 'ChangeGuard Organization');
        assert.equal(fetched.general.slug, 'default-org');
        assert.equal(fetched.security.ssoEnabled, false);
        assert.deepEqual(fetched.environments, []);
        assert.equal(fetched.notifications.slackWebhookUrl, '');
        assert.equal(fetched.ai.provider, 'MOCK');
        assert.equal(fetched.ai.model, 'deterministic-heuristics-v1');
        assert.equal(fetched.ai.apiKeyConfigured, false);
        assert.equal(fetched.ai.riskCalibrationAutoTune, false);
        assert.deepEqual(fetched, neutral);
    });

    it('4. Missing users and Acme demo users cannot authenticate when demo seed is not loaded', async () => {
        db.initNeutralDefaults();
        const app = await buildApp();
        await app.ready();

        try {
            const acmeRes = await app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { email: 'admin@acme.corp', password: 'password123' },
            });
            assert.equal(acmeRes.statusCode, 401);

            const unknownRes = await app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { email: 'nonexistent@example.com', password: 'password123' },
            });
            assert.equal(unknownRes.statusCode, 401);
        } finally {
            await app.close();
        }
    });

    it('5. Existing real user login and JWT auth remain functional without demo seed', async () => {
        db.initNeutralDefaults();
        const realUser = await db.createUser({
            organization_id: 'org-real-01',
            name: 'Real Operator',
            email: 'operator@realorg.io',
            password_hash: await bcrypt.hash('StrongPass#2026', 10),
            role: 'ADMIN',
            is_active: true,
            sso_subject: null,
        });

        const app = await buildApp();
        await app.ready();

        try {
            const loginRes = await app.inject({
                method: 'POST',
                url: '/api/v1/auth/login',
                payload: { email: 'operator@realorg.io', password: 'StrongPass#2026' },
            });
            assert.equal(loginRes.statusCode, 200);
            const body = loginRes.json();
            assert.ok(body.token);
            assert.equal(body.user.email, 'operator@realorg.io');

            const meRes = await app.inject({
                method: 'GET',
                url: '/api/v1/auth/me',
                headers: { Authorization: `Bearer ${body.token}` },
            });
            assert.equal(meRes.statusCode, 200);
            const meBody = meRes.json();
            assert.equal((meBody.data || meBody.user).id, realUser.id);
        } finally {
            const mongoDb = getMongoDb();
            if (mongoDb) {
                await mongoDb.collection('users').deleteOne({ id: realUser.id });
            }
            await app.close();
        }
    });

    it('6. Explicit demo mode seed still populates expected demo fixtures when requested', async () => {
        db.initNeutralDefaults();
        await db.seedDemoData(false);

        assert.equal(db.organizations[0]?.id, 'org-acme-primary-01');
        assert.ok(db.users.some((u) => u.email === 'admin@acme.corp'));
        assert.ok(db.changes.some((c) => c.id === 'pr-1824'));
        assert.ok(db.fullServices.some((s) => s.id === 'srv-checkout'));
        assert.ok(db.integrations.length > 0);
    });
});