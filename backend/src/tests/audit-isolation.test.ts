import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../db/index.js';
import { AuditWriter } from '../services/auditWriter.js';
import type { AuditEvent } from '../types/shared.js';

describe('Audit Log Tenant Isolation & Anti-Leakage', () => {
  beforeEach(() => {
    db.initNeutralDefaults();
  });

  after(async () => {
    await db.seedDemoData(false);
  });

  it('1. Returns only events belonging to the requested organization and excludes other orgs and unscoped events', async () => {
    await AuditWriter.record({
      organizationId: 'org-alpha',
      actor: { name: 'Alpha Admin', type: 'USER', email: 'admin@alpha.io' },
      action: 'POLICY_CREATED',
      actionTitle: 'Alpha policy created',
      resource: { type: 'POLICY', id: 'pol-alpha-1', name: 'Alpha Policy' },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: 'Created by org-alpha',
    });

    await AuditWriter.record({
      organizationId: 'org-beta',
      actor: { name: 'Beta Admin', type: 'USER', email: 'admin@beta.io' },
      action: 'POLICY_CREATED',
      actionTitle: 'Beta policy created',
      resource: { type: 'POLICY', id: 'pol-beta-1', name: 'Beta Policy' },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: 'Created by org-beta',
    });

    const unscopedEvent: AuditEvent = {
      id: 'aud-unscoped-legacy',
      timestamp: new Date().toISOString(),
      timeFormatted: '12:00:00',
      actor: { name: 'Legacy System', type: 'SYSTEM' },
      action: 'POLICY_CREATED',
      actionTitle: 'Unscoped legacy event',
      resource: { type: 'POLICY', id: 'pol-legacy', name: 'Legacy Policy' },
      result: 'SUCCESS',
      source: 'POLICY_ENGINE',
      details: 'Missing organizationId',
    };
    await db.appendAuditEvent(unscopedEvent);

    const alphaRes = await db.listAuditEvents('org-alpha');
    assert.equal(alphaRes.total, 1);
    assert.equal(alphaRes.data.length, 1);
    assert.equal(alphaRes.data[0].organizationId, 'org-alpha');
    assert.equal(alphaRes.data[0].resource.id, 'pol-alpha-1');

    const betaRes = await db.listAuditEvents('org-beta');
    assert.equal(betaRes.total, 1);
    assert.equal(betaRes.data[0].organizationId, 'org-beta');
    assert.equal(betaRes.data[0].resource.id, 'pol-beta-1');
  });

  it('2. Missing or empty orgId returns empty result and never leaks records', async () => {
    await AuditWriter.record({
      organizationId: 'org-alpha',
      actor: { name: 'Alpha Admin', type: 'USER' },
      action: 'DEPLOYMENT_STARTED',
      actionTitle: 'Started rollout',
      resource: { type: 'DEPLOYMENT', id: 'dep-1', name: 'dep-1' },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: 'Rollout started',
    });

    const emptyRes = await db.listAuditEvents('');
    assert.equal(emptyRes.total, 0);
    assert.deepEqual(emptyRes.data, []);

    const whitespaceRes = await db.listAuditEvents('   ');
    assert.equal(whitespaceRes.total, 0);
    assert.deepEqual(whitespaceRes.data, []);
  });

  it('3. Filters (action, actor, resourceType, result) and pagination respect organization scope', async () => {
    for (let i = 1; i <= 4; i++) {
      await AuditWriter.record({
        organizationId: 'org-alpha',
        actor: { name: 'Alice', type: 'USER', email: 'alice@alpha.io' },
        action: i % 2 === 0 ? 'DEPLOYMENT_PAUSED' : 'DEPLOYMENT_STARTED',
        actionTitle: `Alpha Event ${i}`,
        resource: { type: 'DEPLOYMENT', id: `dep-${i}`, name: `dep-${i}` },
        result: 'SUCCESS',
        source: 'WEB_CONSOLE',
        details: `Event ${i}`,
      });
    }

    await AuditWriter.record({
      organizationId: 'org-beta',
      actor: { name: 'Alice', type: 'USER', email: 'alice@beta.io' },
      action: 'DEPLOYMENT_PAUSED',
      actionTitle: 'Beta Event',
      resource: { type: 'DEPLOYMENT', id: 'dep-beta', name: 'dep-beta' },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: 'Should not appear in org-alpha',
    });

    const filtered = await db.listAuditEvents('org-alpha', {
      action: 'DEPLOYMENT_PAUSED',
      actor: 'alice',
      resourceType: 'DEPLOYMENT',
      result: 'SUCCESS',
      page: 1,
      limit: 1,
    });

    assert.equal(filtered.total, 2);
    assert.equal(filtered.data.length, 1);
    assert.equal(filtered.data[0].organizationId, 'org-alpha');
  });

  it('4. Explicit demo seed still populates Acme demo audit records for org-acme-primary-01', async () => {
    await db.seedDemoData(false);
    const demoRes = await db.listAuditEvents('org-acme-primary-01');
    assert.ok(demoRes.total >= 2);
    assert.ok(demoRes.data.every((e) => e.organizationId === 'org-acme-primary-01'));
  });
});