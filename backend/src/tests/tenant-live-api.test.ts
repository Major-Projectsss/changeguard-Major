import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { buildApp } from '../app.js';
import { db } from '../db/index.js';
import { AuditWriter } from '../services/auditWriter.js';

describe('Live API Tenant Isolation & Demo Leak Prevention', () => {
  beforeEach(() => {
    db.initNeutralDefaults();
  });

  after(async () => {
    await db.seedDemoData(false);
  });

  it('1. Authenticated user in an empty organization sees zero demo fixtures across core endpoints', async () => {
    const app = await buildApp();
    await app.ready();

    try {
      const user = await db.createUser({
        organization_id: 'org-live-empty-01',
        name: 'Live Operator',
        email: 'live-op@tenant-one.org',
        password_hash: await bcrypt.hash('LivePass#2026', 10),
        role: 'ADMIN',
        is_active: true,
        sso_subject: null,
      });

      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: user.email, password: 'LivePass#2026' },
      });
      assert.equal(loginRes.statusCode, 200);
      const token = loginRes.json().token as string;
      const headers = { Authorization: `Bearer ${token}` };

      const [changesRes, servicesRes, deploymentsRes, incidentsRes, policiesRes, auditRes, graphRes] =
        await Promise.all([
          app.inject({ method: 'GET', url: '/api/v1/changes', headers }),
          app.inject({ method: 'GET', url: '/api/v1/services', headers }),
          app.inject({ method: 'GET', url: '/api/v1/deployments', headers }),
          app.inject({ method: 'GET', url: '/api/v1/incidents', headers }),
          app.inject({ method: 'GET', url: '/api/v1/policies', headers }),
          app.inject({ method: 'GET', url: '/api/v1/audit-log', headers }),
          app.inject({ method: 'GET', url: '/api/v1/impact-graph', headers }),
        ]);

      assert.equal(changesRes.json().data.length, 0);
      assert.equal(servicesRes.json().data.length, 0);
      assert.equal(deploymentsRes.json().data.length, 0);
      assert.equal(incidentsRes.json().data.length, 0);
      assert.equal(policiesRes.json().data.length, 0);
      assert.equal(auditRes.json().data.length, 0);
      assert.equal(graphRes.json().data.nodes.length, 0);
    } finally {
      await app.close();
    }
  });

  it('2. Organization A cannot access Organization B policies, incidents, or audit records', async () => {
    const app = await buildApp();
    await app.ready();

    try {
      const orgAUser = await db.createUser({
        organization_id: 'org-tenant-a',
        name: 'Tenant A Admin',
        email: 'admin@tenanta.org',
        password_hash: await bcrypt.hash('TenantAPass#2026', 10),
        role: 'ADMIN',
        is_active: true,
        sso_subject: null,
      });

      await db.createPolicy(
        {
          organizationId: 'org-tenant-b',
          name: 'Tenant B Confidential Guard',
          description: 'Restricted to org-tenant-b',
          environment: 'PRODUCTION',
          tierScope: 'ALL',
          status: 'ACTIVE',
          enforcementMode: 'ENFORCING',
          rules: [],
          updatedBy: 'Tenant B Admin',
          owner: 'Security',
        },
        'Tenant B Admin'
      );

      await db.createIncident({
        organizationId: 'org-tenant-b',
        title: 'Tenant B Only Incident',
        severity: 'SEV-1',
        status: 'TRIGGERED',
        affectedServices: ['svc-b'],
      });

      await AuditWriter.record({
        organizationId: 'org-tenant-b',
        actor: { name: 'Tenant B Admin', type: 'USER', email: 'admin@tenantb.org' },
        action: 'POLICY_CREATED',
        actionTitle: 'Tenant B Secret Audit',
        resource: { type: 'POLICY', id: 'pol-b', name: 'Tenant B Policy' },
        result: 'SUCCESS',
        source: 'WEB_CONSOLE',
        details: 'Confidential to Tenant B',
      });

      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: orgAUser.email, password: 'TenantAPass#2026' },
      });
      const token = loginRes.json().token as string;
      const headers = { Authorization: `Bearer ${token}` };

      const [policiesRes, incidentsRes, auditRes] = await Promise.all([
        app.inject({ method: 'GET', url: '/api/v1/policies', headers }),
        app.inject({ method: 'GET', url: '/api/v1/incidents', headers }),
        app.inject({ method: 'GET', url: '/api/v1/audit-log', headers }),
      ]);

      assert.equal(policiesRes.json().data.length, 0);
      assert.equal(incidentsRes.json().data.length, 0);
      assert.equal(auditRes.json().data.length, 0);
    } finally {
      await app.close();
    }
  });

  it('3. Cross-tenant ID lookups & mutations are rejected for deployments, incidents, services, integrations, policy versions, and team', async () => {
    const app = await buildApp();
    await app.ready();

    try {
      const orgAUser = await db.createUser({
        organization_id: 'org-iso-a',
        name: 'Org A Admin',
        email: 'admin@iso-a.org',
        password_hash: await bcrypt.hash('IsoPass#2026', 10),
        role: 'ADMIN',
        is_active: true,
        sso_subject: null,
      });

      const orgBUser = await db.createUser({
        organization_id: 'org-iso-b',
        name: 'Org B Admin',
        email: 'admin@iso-b.org',
        password_hash: await bcrypt.hash('IsoPass#2026', 10),
        role: 'ADMIN',
        is_active: true,
        sso_subject: null,
      });

      const orgBDep = await db.createDeployment({
        organizationId: 'org-iso-b',
        serviceId: 'srv-iso-b',
        serviceName: 'Org B Billing',
        serviceTier: 'TIER_1',
        version: 'v1.0.0',
        previousVersion: 'v0.9.0',
        environment: 'PRODUCTION',
        status: 'MONITORING',
        risk: { score: 20, level: 'LOW' },
        strategy: 'CANARY',
        currentTrafficPercentage: 10,
        targetTrafficPercentage: 10,
        stages: [10, 50, 100],
        currentStageIndex: 0,
        health: 'HEALTHY',
        changeId: 'pr-9001',
        changeTitle: 'Org B change',
        changeAuthor: 'Org B Dev',
        repository: 'org-b/billing',
        commitHash: 'abc1234',
        currentTelemetry: {
          errorRate: 0,
          p95Latency: 100,
          requestsPerMinute: 100,
          cpuUtilization: 10,
          memoryUtilization: 20,
        },
        signals: [],
      });

      const orgBInc = await db.createIncident({
        organizationId: 'org-iso-b',
        title: 'Org B Secret Incident',
        severity: 'SEV-1',
        status: 'TRIGGERED',
        affectedServices: ['srv-iso-b'],
      });

      await db.upsertService({
        id: 'srv-iso-b',
        organizationId: 'org-iso-b',
        name: 'Org B Billing',
        slug: 'org-b-billing',
        description: 'Isolated service',
        tier: 'TIER_1',
        owner: { team: 'Billing', lead: 'B', slackChannel: '#b' },
        repository: 'org-b/billing',
        environment: 'PRODUCTION',
        health: 'HEALTHY',
        currentRisk: 'LOW',
        riskScore: 10,
        uptimePercentage: 100,
        deploymentsCount: 1,
        activeDeploymentsCount: 1,
        incidentsCount: 0,
        lastDeploymentAt: new Date().toISOString(),
        lastDeploymentVersion: 'v1.0.0',
        telemetry: {
          errorRate: 0,
          p95Latency: 100,
          requestsPerSecond: 10,
          cpuPercentage: 10,
          memoryPercentage: 20,
        },
        dependencies: [],
        dependents: [],
        tags: [],
      });

      const orgBPol = await db.createPolicy(
        {
          organizationId: 'org-iso-b',
          name: 'Org B Guardrail',
          description: 'Org B policy',
          environment: 'PRODUCTION',
          tierScope: 'ALL',
          status: 'ACTIVE',
          enforcementMode: 'ENFORCING',
          rules: [],
          updatedBy: 'Org B Admin',
          owner: 'Platform',
        },
        'Org B Admin'
      );
      await db.updatePolicy(orgBPol.id, { description: 'v2' }, 'Org B Admin', 'org-iso-b');

      db.integrations.push({
        id: 'int-iso-b',
        organizationId: 'org-iso-b',
        name: 'CI Runner B',
        category: 'CI_CD',
        description: 'Org B CI',
        iconName: 'GitMerge',
        status: 'CONNECTED',
        lastSyncAt: new Date().toISOString(),
        connectedRepositoriesOrClusters: 1,
        config: { repository: 'org-b/billing' },
      });

      await db.updateSettings('org-iso-b', 'general', { orgName: 'Secret Org B Name' });

      const loginA = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: orgAUser.email, password: 'IsoPass#2026' },
      });
      const headersA = { Authorization: `Bearer ${loginA.json().token}` };

      const [
        depGetRes,
        depPauseRes,
        incGetRes,
        incStatusRes,
        srvGetRes,
        polVerRes,
        teamPatchRes,
        teamDelRes,
        intListRes,
        intTestCrossRes,
        settingsARes,
      ] = await Promise.all([
        app.inject({ method: 'GET', url: `/api/v1/deployments/${orgBDep.id}`, headers: headersA }),
        app.inject({ method: 'POST', url: `/api/v1/deployments/${orgBDep.id}/pause`, headers: headersA, payload: { reason: 'cross' } }),
        app.inject({ method: 'GET', url: `/api/v1/incidents/${orgBInc.id}`, headers: headersA }),
        app.inject({ method: 'PATCH', url: `/api/v1/incidents/${orgBInc.id}/status`, headers: headersA, payload: { status: 'RESOLVED' } }),
        app.inject({ method: 'GET', url: '/api/v1/services/srv-iso-b', headers: headersA }),
        app.inject({ method: 'GET', url: `/api/v1/policies/${orgBPol.id}/versions`, headers: headersA }),
        app.inject({ method: 'PATCH', url: `/api/v1/team/${orgBUser.id}`, headers: headersA, payload: { role: 'DEVELOPER' } }),
        app.inject({ method: 'DELETE', url: `/api/v1/team/${orgBUser.id}`, headers: headersA }),
        app.inject({ method: 'GET', url: '/api/v1/integrations', headers: headersA }),
        app.inject({ method: 'POST', url: '/api/v1/integrations/int-iso-b/test', headers: headersA }),
        app.inject({ method: 'GET', url: '/api/v1/settings', headers: headersA }),
      ]);

      assert.equal(depGetRes.statusCode, 404);
      assert.equal(depPauseRes.statusCode, 404);
      assert.equal(incGetRes.statusCode, 404);
      assert.equal(incStatusRes.statusCode, 404);
      assert.equal(srvGetRes.statusCode, 404);
      assert.equal(polVerRes.statusCode, 200);
      assert.equal(polVerRes.json().data.length, 0);
      assert.equal(teamPatchRes.statusCode, 404);
      assert.equal(teamDelRes.statusCode, 404);
      assert.equal(intListRes.json().data.length, 0);
      assert.equal(intTestCrossRes.statusCode, 404);
      assert.notEqual(settingsARes.json().data.general.orgName, 'Secret Org B Name');

      // Org B testing its own integration gets explicit UNAVAILABLE_SIMULATED rather than fake latency=42 connected=true
      const loginB = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: orgBUser.email, password: 'IsoPass#2026' },
      });
      const headersB = { Authorization: `Bearer ${loginB.json().token}` };
      const intTestOwnRes = await app.inject({
        method: 'POST',
        url: '/api/v1/integrations/int-iso-b/test',
        headers: headersB,
      });
      assert.equal(intTestOwnRes.statusCode, 200);
      assert.equal(intTestOwnRes.json().data.connected, false);
      assert.equal(intTestOwnRes.json().data.mode, 'UNAVAILABLE_SIMULATED');
    } finally {
      await app.close();
    }
  });
});