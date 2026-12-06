import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { ApiKeyService } from '../modules/api-keys/api-keys.service.js';

describe('API-Key Authentication & Least-Privilege Authorization', () => {
  let app: FastifyInstance;
  const orgId = 'org-acme-primary-01';
  const adminUserId = 'usr-admin-01';

  let readOnlySecret: string;
  let readOnlyKeyId: string;
  let scopedSreSecret: string;
  let revocableSecret: string;
  let revocableKeyId: string;

  before(async () => {
    app = await buildApp();
    await app.ready();

    // 1. Default least-privilege key (omitted scopes -> ['VIEW'])
    const readOnlyCreated = await ApiKeyService.createKey(
      orgId,
      adminUserId,
      'Read-Only CI Key'
    );
    readOnlySecret = readOnlyCreated.secret;
    readOnlyKeyId = readOnlyCreated.key.id;

    // 2. Scoped SRE key (only deployment & audit view actions)
    const sreCreated = await ApiKeyService.createKey(
      orgId,
      adminUserId,
      'Deployment Runner Key',
      ['VIEW', 'PROMOTE_DEPLOYMENT', 'PAUSE_DEPLOYMENT', 'VIEW_AUDIT_LOG'],
      'ADMIN'
    );
    scopedSreSecret = sreCreated.secret;

    // 3. Key to test revocation
    const revocableCreated = await ApiKeyService.createKey(
      orgId,
      adminUserId,
      'Temporary Key',
      ['VIEW'],
      'ADMIN'
    );
    revocableSecret = revocableCreated.secret;
    revocableKeyId = revocableCreated.key.id;
  });

  after(async () => {
    await app.close();
  });

  it('1. Valid API keys authenticate and default to least-privilege VIEW scope', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'x-api-key': readOnlySecret },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.notEqual(body.data.role, 'ADMIN');
    assert.equal(body.data.role, 'DEVELOPER');
    assert.deepEqual(body.permissions, ['VIEW']);
  });

  it('2. Invalid and revoked API keys are rejected with 401', async () => {
    const invalidRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'x-api-key': 'cg_live_nonexistent_secret_123456' },
    });
    assert.equal(invalidRes.statusCode, 401);

    await ApiKeyService.revokeKey(revocableKeyId, orgId);

    const revokedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { 'x-api-key': revocableSecret },
    });
    assert.equal(revokedRes.statusCode, 401);
  });

  it('3. Restricted and scoped API keys cannot perform ADMIN-only actions', async () => {
    const createWithReadKey = await app.inject({
      method: 'POST',
      url: '/api/v1/api-keys',
      headers: { 'x-api-key': readOnlySecret },
      payload: { name: 'Escalated Key' },
    });
    assert.equal(createWithReadKey.statusCode, 403);

    const createWithSreKey = await app.inject({
      method: 'POST',
      url: '/api/v1/api-keys',
      headers: { 'x-api-key': scopedSreSecret },
      payload: { name: 'Escalated Key 2' },
    });
    assert.equal(createWithSreKey.statusCode, 403);

    const revokeWithSreKey = await app.inject({
      method: 'DELETE',
      url: `/api/v1/api-keys/${readOnlyKeyId}`,
      headers: { 'x-api-key': scopedSreSecret },
    });
    assert.equal(revokeWithSreKey.statusCode, 403);

    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { 'x-api-key': scopedSreSecret },
      payload: { email: 'attacker@acme.corp', name: 'Attacker', role: 'ADMIN' },
    });
    assert.equal(inviteRes.statusCode, 403);
  });

  it('4. Authorized keys can perform only their permitted actions and are blocked from higher-tier actions', async () => {
    const viewChangesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/changes',
      headers: { 'x-api-key': readOnlySecret },
    });
    assert.equal(viewChangesRes.statusCode, 200);

    const readAuditBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-log',
      headers: { 'x-api-key': readOnlySecret },
    });
    assert.equal(readAuditBlocked.statusCode, 403);

    const listKeysBlocked = await app.inject({
      method: 'GET',
      url: '/api/v1/api-keys',
      headers: { 'x-api-key': readOnlySecret },
    });
    assert.equal(listKeysBlocked.statusCode, 403);

    const sreAuditAllowed = await app.inject({
      method: 'GET',
      url: '/api/v1/audit-log',
      headers: { 'x-api-key': scopedSreSecret },
    });
    assert.equal(sreAuditAllowed.statusCode, 200);

    const srePolicyBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/policies',
      headers: { 'x-api-key': scopedSreSecret },
      payload: { name: 'Unauthorized Policy' },
    });
    assert.equal(srePolicyBlocked.statusCode, 403);
  });
});