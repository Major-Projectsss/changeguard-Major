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
});