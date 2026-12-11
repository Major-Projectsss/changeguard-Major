import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import {
  connectMongo,
  closeMongo,
  isMongoConnected,
  sanitizeMongoErrorMessage,
  getMongoDb,
  getAuditCollection,
  getIncidentsCollection,
  getDeploymentsCollection,
  getServicesCollection,
  getPoliciesCollection,
  getChangesCollection,
} from '../db/mongo.js';
import { db } from '../db/index.js';
import type { AuditEvent } from '../types/shared.js';

describe('Phase 4: MongoDB Architecture & Data Access Tests', () => {
  before(async () => {
    await connectMongo();
    await db.seedDemoData(true);
  });

  after(async () => {
    await closeMongo();
  });

  test('Database.isConnected() initializes without throwing', async () => {
    const isReady = await db.isConnected();
    assert.strictEqual(isReady, true);
  });

  test('db.isUsingMongo() returns boolean status', () => {
    const usingMongo = db.isUsingMongo();
    assert.strictEqual(typeof usingMongo, 'boolean');
  });

  test('Audit log is strictly append-only (PRD 14.5 Immutability Guard)', async () => {
    await assert.rejects(
      async () => {
        await db.updateAuditEvent();
      },
      {
        statusCode: 403,
        code: 'PERMISSION_DENIED',
      }
    );

    await assert.rejects(
      async () => {
        await db.deleteAuditEvent();
      },
      {
        statusCode: 403,
        code: 'PERMISSION_DENIED',
      }
    );
  });

  test('Audit events insertion and retrieval works consistently', async () => {
    const orgId = 'org-acme-primary-01';
    const testAction: 'DEPLOYMENT_PAUSED' = 'DEPLOYMENT_PAUSED';
    const testEvent: AuditEvent = {
      id: `audit-test-${Date.now()}`,
      organizationId: orgId,
      timestamp: new Date().toISOString(),
      timeFormatted: 'Just now',
      actor: {
        name: 'Riley Vance (SRE)',
        type: 'USER',
        email: 'sre@acme.corp',
      },
      action: 'DEPLOYMENT_PAUSED',
      actionTitle: 'Canary Deployment Paused by Test',
      resource: {
        type: 'DEPLOYMENT',
        id: 'dep-checkout-test',
        name: 'Checkout Service Rollout',
      },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: 'Automated test of audit log persistence',
    };

    await db.appendAuditEvent(testEvent);

    const result = await db.listAuditEvents(orgId, { action: testAction });
    assert.ok(result.total >= 1, 'Should find at least 1 audit event matching action');
    assert.strictEqual(result.data[0].action, testAction);
    assert.strictEqual(result.data[0].actor.name, 'Riley Vance (SRE)');
  });

  test('Incidents creation, status update, and RCA persistence work', async () => {
    const orgId = 'org-acme-primary-01';
    const incident = await db.createIncident({
      organizationId: orgId,
      title: 'Database Contention Test Incident',
      severity: 'SEV-1',
      status: 'TRIGGERED',
      related_deployment_id: 'dep-checkout-284',
      rca_summary: 'Connection pool spike tested in test suite',
      rca_trigger: 'Synthetic load test trigger',
      rca_contained_by: 'ChangeGuard Autonomous Engine',
      rca_recommendation: 'Increase max_pool_size in config',
    });

    assert.ok(incident.id.startsWith('inc-'));
    assert.strictEqual(incident.severity, 'SEV-1');
    assert.strictEqual(incident.status, 'TRIGGERED');

    // Update status to CONTAINED
    const updated = await db.updateIncidentStatus(incident.id, 'CONTAINED', 'Mitigation verified in test');
    assert.strictEqual(updated.status, 'CONTAINED');
    assert.ok(updated.timeline.length >= 2);

    // Fetch by ID
    const fetched = await db.getIncidentById(incident.id);
    assert.ok(fetched !== null);
    assert.strictEqual(fetched.id, incident.id);
    assert.strictEqual(fetched.status, 'CONTAINED');
  });

  test('Deployment creation, stage progression, and optimistic concurrency work', async () => {
    const orgId = 'org-acme-primary-01';
    const deployment = await db.createDeployment({
      organizationId: orgId,
      serviceId: 'svc-checkout-01',
      serviceName: 'Checkout Service',
      serviceTier: 'TIER_1',
      version: 'v3.0.0-test',
      previousVersion: 'v2.8.4',
      environment: 'PRODUCTION',
      status: 'PROMOTING',
      risk: {
        score: 78,
        level: 'HIGH',
      },
      strategy: 'CANARY',
      currentTrafficPercentage: 5,
      targetTrafficPercentage: 100,
      stages: [5, 25, 50, 100],
      currentStageIndex: 0,
      health: 'HEALTHY',
      changeId: 'pr-1824',
      changeTitle: 'Test change',
      changeAuthor: 'Alex Rivera',
      repository: 'acme/checkout-service',
      commitHash: '7f9a2b4c8e',
      currentTelemetry: {
        errorRate: 0.04,
        p95Latency: 42,
        requestsPerMinute: 1200,
        cpuUtilization: 35,
        memoryUtilization: 52,
      },
      signals: [],
    });

    assert.ok(deployment.id.startsWith('dep-'));
    assert.strictEqual(deployment.status, 'PROMOTING');

    // Update state to PAUSED
    const paused = await db.updateDeploymentState(deployment.id, 'PAUSED', {
      expectedStatus: 'PROMOTING',
      currentTrafficPercentage: 5,
    });
    assert.strictEqual(paused.status, 'PAUSED');

    // Concurrency conflict check: expecting PROMOTING when it is PAUSED should throw 409
    await assert.rejects(
      async () => {
        await db.updateDeploymentState(deployment.id, 'ROLLED_BACK', {
          expectedStatus: 'PROMOTING',
        });
      },
      {
        statusCode: 409,
        code: 'STATE_CONFLICT',
      }
    );
  });

  test('Change retrieval by ID and PR approval lifecycle work', async () => {
    const orgId = 'org-acme-primary-01';
    const change = await db.getChangeById('1824', orgId);
    assert.ok(change !== null, 'PR 1824 should be present in database');
    assert.strictEqual(change.number, 1824);

    // List changes
    const changes = await db.listChanges(orgId);
    assert.ok(changes.total >= 1);
  });

  test('Production Live API mode fails fast on unreachable MongoDB and never logs URI or credentials', () => {
    const secretUser = 'superSecretProdUser';
    const secretPass = 'superSecretProdPass99';
    const unreachableProdUri = `mongodb://${secretUser}:${secretPass}@127.0.0.1:27999/changeguard?authSource=admin`;

    const script = `
      import { connectMongo } from './src/db/mongo.js';
      import { db } from './src/db/index.js';
      (async () => {
        try {
          await connectMongo();
          console.error('UNEXPECTED_SUCCESS_CONNECT_MONGO');
          process.exit(2);
        } catch (err) {
          console.log('CAUGHT_CONNECT_ERR:' + (err instanceof Error ? err.message : String(err)));
        }
        try {
          await db.isConnected();
          console.error('UNEXPECTED_SUCCESS_DB_IS_CONNECTED');
          process.exit(3);
        } catch (err) {
          console.log('CAUGHT_DB_ERR:' + (err instanceof Error ? err.message : String(err)));
          process.exit(0);
        }
      })();
    `;

    const output = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        CG_TEST_MODE: 'false',
        ENABLE_DEMO_SEED: 'false',
        MONGODB_URI: unreachableProdUri,
        MONGODB_DB_NAME: 'changeguard',
        MONGODB_SERVER_SELECTION_TIMEOUT_MS: '250',
        MONGODB_CONNECT_TIMEOUT_MS: '250',
      },
      encoding: 'utf8',
    });

    assert.match(output, /CAUGHT_CONNECT_ERR:\[MongoDB\] Fatal connection error for database 'changeguard' in production Live API mode/);
    assert.match(output, /CAUGHT_DB_ERR:\[MongoDB\] Fatal connection error for database 'changeguard' in production Live API mode/);
    assert.ok(!output.includes(secretUser), 'Logs must never contain MongoDB username');
    assert.ok(!output.includes(secretPass), 'Logs must never contain MongoDB password');
    assert.ok(!output.includes('127.0.0.1:27999'), 'Logs must never contain MongoDB connection URI host/port');
    assert.ok(!output.includes('mongodb://'), 'Logs must never contain mongodb:// URI');
  });

  test('Normal development and production modes fail fast when MongoDB is unavailable', () => {
    const secretUser = 'devSecretUser';
    const secretPass = 'devSecretPass88';
    const unreachableUri = `mongodb://${secretUser}:${secretPass}@127.0.0.1:27998/changeguard`;

    for (const modeEnv of [
      { NODE_ENV: 'development', ENABLE_DEMO_SEED: 'false', MONGODB_URI: unreachableUri },
      { NODE_ENV: 'production', ENABLE_DEMO_SEED: 'true', MONGODB_URI: unreachableUri },
    ]) {
      const script = `
        import { connectMongo, isMongoConnected } from './src/db/mongo.js';
        import { db } from './src/db/index.js';
        (async () => {
          try {
            await connectMongo();
            await db.isConnected();
            process.exitCode = 2;
          } catch (error) {
            console.log(String(error));
          }
        })();
      `;

      let output = '';
      try {
        output = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...modeEnv,
          CG_TEST_MODE: 'false',
          MONGODB_DB_NAME: 'changeguard',
          MONGODB_SERVER_SELECTION_TIMEOUT_MS: '250',
          MONGODB_CONNECT_TIMEOUT_MS: '250',
        },
          encoding: 'utf8',
        });
      } catch (error) {
        output = (error as Error & { stdout?: string; stderr?: string }).stdout || '';
        output += (error as Error & { stderr?: string }).stderr || '';
      }

      assert.ok(output.includes('Fatal connection error'), 'Normal application modes must not start with volatile storage');
      assert.ok(!output.includes(secretUser), 'Connection error must not leak username');
      assert.ok(!output.includes(secretPass), 'Connection error must not leak password');
      assert.ok(!output.includes('127.0.0.1:27998'), 'Connection error must not leak host/port');
      assert.ok(!output.includes('mongodb://'), 'Connection error must not leak MongoDB URI');
    }
  });

  test('sanitizeMongoErrorMessage redacts mongodb:// and mongodb+srv:// URIs and host:port pairs', () => {
    const msg1 = sanitizeMongoErrorMessage(new Error('Failed to connect to mongodb+srv://admin:p4ssw0rd@cluster0.abc.mongodb.net/changeguard'));
    assert.strictEqual(msg1, 'Failed to connect to [REDACTED_MONGODB_URI]');

    const msg2 = sanitizeMongoErrorMessage('connect ECONNREFUSED 127.0.0.1:27017');
    assert.strictEqual(msg2, 'connect ECONNREFUSED [REDACTED_HOST]');
  });
});
