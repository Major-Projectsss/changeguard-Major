import { describe, it, beforeEach, afterEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { db } from '../db/index.js';
import { config } from '../config/env.js';

describe('Secure Team Invitations with Resend', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let adminOrgId: string;
  let adminUserId: string;

  const originalResendApiKey = process.env.RESEND_API_KEY;
  const originalResendFromEmail = process.env.RESEND_FROM_EMAIL;

  beforeEach(async () => {
    db.initNeutralDefaults();

    process.env.RESEND_API_KEY = 're_test_dummy_key_for_unit_tests';
    process.env.RESEND_FROM_EMAIL = 'noreply@changeguard.test';

    db.organizations.push({
      id: 'org-invite-test-01',
      name: 'Invite Test Engineering',
      slug: 'invite-test',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const admin = await db.createUser({
      organization_id: 'org-invite-test-01',
      name: 'Ada Admin',
      email: 'ada@invitetest.org',
      password_hash: await bcrypt.hash('AdminPass#2026', 10),
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });
    adminOrgId = admin.organization_id;
    adminUserId = admin.id;

    app = await buildApp();
    await app.ready();

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: admin.email, password: 'AdminPass#2026' },
    });
    assert.equal(loginRes.statusCode, 200);
    adminToken = loginRes.json().token;
  });

  afterEach(async () => {
    mock.restoreAll();
    if (app) {
      await app.close();
    }
    if (originalResendApiKey === undefined) {
      delete process.env.RESEND_API_KEY;
    } else {
      process.env.RESEND_API_KEY = originalResendApiKey;
    }
    if (originalResendFromEmail === undefined) {
      delete process.env.RESEND_FROM_EMAIL;
    } else {
      process.env.RESEND_FROM_EMAIL = originalResendFromEmail;
    }
  });

  after(async () => {
    await db.seedDemoData(false);
  });

  function mockResendSuccess() {
    const sentPayloads: Array<{ url: string; body: any }> = [];
    mock.method(globalThis, 'fetch', async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      const rawBody = init?.body ? String(init.body) : '{}';
      sentPayloads.push({ url, body: JSON.parse(rawBody) });
      return new Response(JSON.stringify({ id: `email_${crypto.randomUUID()}` }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    return sentPayloads;
  }

  function extractTokenFromHtml(html: string): string {
    const match = html.match(/\/accept-invitation\?token=([a-f0-9]+)/i);
    assert.ok(match && match[1], 'Acceptance URL with raw token must be present in email HTML');
    return match[1];
  }

  it('1-10. Full secure invitation flow: invite -> hashed storage -> Resend email -> validate -> accept -> login', async () => {
    const sentEmails = mockResendSuccess();

    // 1. Admin invites a new email address
    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Grace Hopper',
        email: 'Grace.Hopper@InviteTest.org',
        role: 'SRE',
      },
    });

    assert.equal(inviteRes.statusCode, 201);
    const inviteJson = inviteRes.json();
    assert.equal(inviteJson.success, true);
    assert.equal(inviteJson.data.email, 'grace.hopper@invitetest.org');
    assert.equal(inviteJson.data.status, 'PENDING');
    assert.equal(inviteJson.data.token_hash, undefined);
    assert.equal(inviteJson.data.token, undefined);

    // 2 & 3. Invitation is stored as PENDING with only SHA-256 hash
    assert.equal(db.invitations.length, 1);
    const storedInv = db.invitations[0];
    assert.equal(storedInv.status, 'PENDING');
    assert.equal(storedInv.invited_by, adminUserId);
    assert.equal(storedInv.organization_id, adminOrgId);

    // No active user created prematurely, and pending member appears in team list as inactive/PENDING
    const preAcceptUser = await db.findUserByEmail('grace.hopper@invitetest.org');
    assert.equal(preAcceptUser, null);

    const pendingTeamRes = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(pendingTeamRes.statusCode, 200);
    const pendingMembers = pendingTeamRes.json().data as any[];
    assert.equal(pendingMembers.length, 2);
    const pendingGrace = pendingMembers.find((m) => m.email === 'grace.hopper@invitetest.org');
    assert.ok(pendingGrace, 'Invited engineer must appear in team list before login');
    assert.equal(pendingGrace.name, 'Grace Hopper');
    assert.equal(pendingGrace.role, 'SRE');
    assert.equal(pendingGrace.isActive, false);
    assert.equal(pendingGrace.status, 'PENDING');
    assert.ok(pendingGrace.invitedAt);
    assert.ok(pendingGrace.expiresAt);
    assert.equal(pendingGrace.token_hash, undefined);
    assert.equal(pendingGrace.password_hash, undefined);

    // 4 & 5. Resend was called with expected URL, context, and 48-hour expiry notice
    assert.equal(sentEmails.length, 1);
    assert.match(sentEmails[0].url, /api\.resend\.com\/emails/);
    assert.deepEqual(sentEmails[0].body.to, 'grace.hopper@invitetest.org');
    assert.ok(sentEmails[0].body.html.includes('Grace Hopper'));
    assert.ok(sentEmails[0].body.html.includes('Invite Test Engineering'));
    assert.ok(sentEmails[0].body.html.includes('48 hours'));
    assert.ok(sentEmails[0].body.html.includes(`${config.frontendUrl}/accept-invitation?token=`));

    const rawToken = extractTokenFromHtml(sentEmails[0].body.html);
    assert.notEqual(storedInv.token_hash, rawToken);
    const expectedHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    assert.equal(storedInv.token_hash, expectedHash);
    assert.ok(!sentEmails[0].body.html.includes(storedInv.token_hash));

    // 6. Public validate-invitation endpoint works without JWT
    const validateRes = await app.inject({
      method: 'GET',
      url: `/api/v1/team/validate-invitation?token=${rawToken}`,
    });
    assert.equal(validateRes.statusCode, 200);
    const validateData = validateRes.json().data;
    assert.equal(validateData.valid, true);
    assert.equal(validateData.status, 'PENDING');
    assert.equal(validateData.invitation.name, 'Grace Hopper');
    assert.equal(validateData.invitation.email, 'grace.hopper@invitetest.org');
    assert.equal(validateData.invitation.role, 'SRE');
    assert.equal(validateData.invitation.organizationName, 'Invite Test Engineering');
    assert.equal(validateData.invitation.token_hash, undefined);

    // 7. Weak password and mismatch are rejected
    const mismatchRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: rawToken,
        password: 'StrongPassword#2026',
        confirmPassword: 'DifferentPassword#2026',
      },
    });
    assert.equal(mismatchRes.statusCode, 400);
    assert.equal(mismatchRes.json().error.code, 'PASSWORD_MISMATCH');

    const weakRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: rawToken,
        password: 'weak',
        confirmPassword: 'weak',
      },
    });
    assert.equal(weakRes.statusCode, 400);
    assert.equal(weakRes.json().error.code, 'WEAK_PASSWORD');

    // 8. Accept invitation with strong password (tampered org/role in body must be ignored)
    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: rawToken,
        password: 'GraceSecure#2026',
        confirmPassword: 'GraceSecure#2026',
        organizationId: 'org-evil-attacker',
        role: 'ADMIN',
        email: 'hijack@evil.org',
        name: 'Evil Hacker',
      },
    });
    assert.equal(acceptRes.statusCode, 200);
    const acceptJson = acceptRes.json();
    assert.equal(acceptJson.success, true);
    assert.equal(acceptJson.data.organizationId, adminOrgId);
    assert.equal(acceptJson.data.role, 'SRE');
    assert.equal(acceptJson.data.email, 'grace.hopper@invitetest.org');
    assert.equal(acceptJson.data.name, 'Grace Hopper');
    assert.equal(acceptJson.data.isActive, true);
    assert.equal(acceptJson.data.password_hash, undefined);

    // 9. Invitation is marked ACCEPTED
    assert.equal(db.invitations[0].status, 'ACCEPTED');

    // 10. Accepted invitation cannot be reused
    const reuseRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: rawToken,
        password: 'AnotherPassword#2026',
        confirmPassword: 'AnotherPassword#2026',
      },
    });
    assert.equal(reuseRes.statusCode, 409);
    assert.equal(reuseRes.json().error.code, 'INVITATION_ALREADY_ACCEPTED');

    const validateAfterAccept = await app.inject({
      method: 'GET',
      url: `/api/v1/team/validate-invitation?token=${rawToken}`,
    });
    assert.equal(validateAfterAccept.statusCode, 200);
    assert.equal(validateAfterAccept.json().data.valid, false);
    assert.equal(validateAfterAccept.json().data.status, 'ACCEPTED');

    // 11. Invitee can log in with email and newly created password, and password is stored as bcrypt hash
    const persistedUser = await db.findUserByEmail('grace.hopper@invitetest.org');
    assert.ok(persistedUser && persistedUser.password_hash);
    assert.notEqual(persistedUser.password_hash, 'GraceSecure#2026');
    assert.ok(await bcrypt.compare('GraceSecure#2026', persistedUser.password_hash));

    const newLoginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: 'grace.hopper@invitetest.org',
        password: 'GraceSecure#2026',
      },
    });
    assert.equal(newLoginRes.statusCode, 200);
    const newLoginJson = newLoginRes.json();
    assert.ok(newLoginJson.token);
    assert.equal(newLoginJson.user.organizationId, adminOrgId);
    assert.equal(newLoginJson.user.role, 'SRE');

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { Authorization: `Bearer ${newLoginJson.token}` },
    });
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.json().data.role, 'SRE');
    assert.equal(meRes.json().data.organizationId, adminOrgId);

    // 12. Team list now shows Grace as ACTIVE (no duplicate pending entry) and existing endpoints work
    const teamListRes = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(teamListRes.statusCode, 200);
    const activeMembers = teamListRes.json().data as any[];
    assert.equal(activeMembers.length, 2);
    const activeGrace = activeMembers.find((m) => m.email === 'grace.hopper@invitetest.org');
    assert.ok(activeGrace);
    assert.equal(activeGrace.isActive, true);
    assert.equal(activeGrace.status, 'ACTIVE');

    const roleUpdateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/team/${newLoginJson.user.id}`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: { role: 'PLATFORM_ENGINEER' },
    });
    assert.equal(roleUpdateRes.statusCode, 200);
    assert.equal(roleUpdateRes.json().data.role, 'PLATFORM_ENGINEER');

    const removeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/team/${newLoginJson.user.id}`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(removeRes.statusCode, 200);
  });

  it('11. Simultaneous acceptance requests cannot double-accept the same invitation', async () => {
    const sentEmails = mockResendSuccess();

    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Race Tester',
        email: 'race@invitetest.org',
        role: 'DEVELOPER',
      },
    });
    assert.equal(inviteRes.statusCode, 201);
    const rawToken = extractTokenFromHtml(sentEmails[0].body.html);

    const [res1, res2] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/team/accept-invitation',
        payload: {
          token: rawToken,
          password: 'RacePass#2026',
          confirmPassword: 'RacePass#2026',
        },
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/team/accept-invitation',
        payload: {
          token: rawToken,
          password: 'RacePass#2026',
          confirmPassword: 'RacePass#2026',
        },
      }),
    ]);

    const statuses = [res1.statusCode, res2.statusCode].sort();
    assert.deepEqual(statuses, [200, 409]);

    const usersWithEmail = db.users.filter((u) => u.email === 'race@invitetest.org');
    assert.equal(usersWithEmail.length, 1);
  });

  it('12. Expired and invalid tokens are rejected cleanly', async () => {
    const sentEmails = mockResendSuccess();

    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Expired User',
        email: 'expired@invitetest.org',
        role: 'APPROVER',
      },
    });
    assert.equal(inviteRes.statusCode, 201);
    const rawToken = extractTokenFromHtml(sentEmails[0].body.html);

    // Force expiration in the past
    db.invitations[0].expires_at = new Date(Date.now() - 60_000).toISOString();

    const validateExpired = await app.inject({
      method: 'GET',
      url: `/api/v1/team/validate-invitation?token=${rawToken}`,
    });
    assert.equal(validateExpired.statusCode, 200);
    assert.equal(validateExpired.json().data.valid, false);
    assert.equal(validateExpired.json().data.status, 'EXPIRED');
    assert.equal(db.invitations[0].status, 'EXPIRED');

    const teamExpiredRes = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(teamExpiredRes.statusCode, 200);
    const expiredMember = (teamExpiredRes.json().data as any[]).find(
      (m) => m.email === 'expired@invitetest.org'
    );
    assert.ok(expiredMember);
    assert.equal(expiredMember.isActive, false);
    assert.equal(expiredMember.status, 'EXPIRED');

    const missingTokenRes = await app.inject({
      method: 'GET',
      url: '/api/v1/team/validate-invitation',
    });
    assert.equal(missingTokenRes.statusCode, 400);

    const acceptExpired = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: rawToken,
        password: 'ValidPassword#2026',
        confirmPassword: 'ValidPassword#2026',
      },
    });
    assert.equal(acceptExpired.statusCode, 410);
    assert.equal(acceptExpired.json().error.code, 'INVITATION_EXPIRED');

    // Invalid token
    const validateInvalid = await app.inject({
      method: 'GET',
      url: '/api/v1/team/validate-invitation?token=nonexistent_token_123',
    });
    assert.equal(validateInvalid.statusCode, 200);
    assert.equal(validateInvalid.json().data.valid, false);
    assert.equal(validateInvalid.json().data.status, 'INVALID');

    const acceptInvalid = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: 'nonexistent_token_123',
        password: 'ValidPassword#2026',
        confirmPassword: 'ValidPassword#2026',
      },
    });
    assert.equal(acceptInvalid.statusCode, 404);
    assert.equal(acceptInvalid.json().error.code, 'INVALID_INVITATION');
  });

  it('13. Duplicate pending invitation revokes the older invitation and existing users are rejected', async () => {
    const sentEmails = mockResendSuccess();

    const firstRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Linus Torvalds',
        email: 'linus@invitetest.org',
        role: 'DEVELOPER',
      },
    });
    assert.equal(firstRes.statusCode, 201);
    const firstToken = extractTokenFromHtml(sentEmails[0].body.html);

    // Re-inviting the same email revokes the first pending invitation
    const secondRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Linus Torvalds',
        email: 'linus@invitetest.org',
        role: 'SRE',
      },
    });
    assert.equal(secondRes.statusCode, 201);
    const secondToken = extractTokenFromHtml(sentEmails[1].body.html);

    assert.equal(db.invitations[0].status, 'REVOKED');
    assert.equal(db.invitations[1].status, 'PENDING');

    const teamAfterReinvite = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(teamAfterReinvite.statusCode, 200);
    const linusMatches = (teamAfterReinvite.json().data as any[]).filter(
      (m) => m.email === 'linus@invitetest.org'
    );
    assert.equal(linusMatches.length, 1, 'Duplicate pending invitation must not create duplicate team list entries');
    assert.equal(linusMatches[0].status, 'PENDING');
    assert.equal(linusMatches[0].role, 'SRE');

    const validateRevoked = await app.inject({
      method: 'GET',
      url: `/api/v1/team/validate-invitation?token=${firstToken}`,
    });
    assert.equal(validateRevoked.statusCode, 200);
    assert.equal(validateRevoked.json().data.valid, false);
    assert.equal(validateRevoked.json().data.status, 'REVOKED');

    const firstAccept = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: firstToken,
        password: 'LinusPassword#2026',
        confirmPassword: 'LinusPassword#2026',
      },
    });
    assert.equal(firstAccept.statusCode, 410);
    assert.equal(firstAccept.json().error.code, 'INVITATION_REVOKED');

    const secondAccept = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: secondToken,
        password: 'LinusPassword#2026',
        confirmPassword: 'LinusPassword#2026',
      },
    });
    assert.equal(secondAccept.statusCode, 200);
    assert.equal(secondAccept.json().data.role, 'SRE');

    // Existing registered email cannot be invited again
    const existingInvite = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Linus Duplicate',
        email: 'linus@invitetest.org',
        role: 'ADMIN',
      },
    });
    assert.equal(existingInvite.statusCode, 409);
  });

  it('14. Email delivery failure returns 502 error and revokes undelivered invitation', async () => {
    mock.method(globalThis, 'fetch', async () => {
      return new Response(JSON.stringify({ message: 'Invalid domain configuration' }), {
        status: 422,
        headers: { 'content-type': 'application/json' },
      });
    });

    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Failed Delivery',
        email: 'fail@invitetest.org',
        role: 'DEVELOPER',
      },
    });

    assert.equal(inviteRes.statusCode, 502);
    const body = inviteRes.json();
    assert.equal(body.error.code, 'EMAIL_DELIVERY_FAILED');
    assert.match(body.error.message, /Email delivery failed/i);
    assert.equal(db.invitations.length, 1);
    assert.equal(db.invitations[0].status, 'REVOKED');
  });

  it('15. Resend invitation endpoint refreshes token, handles expired invites, and enforces status guards', async () => {
    const sentEmails = mockResendSuccess();

    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Margaret Hamilton',
        email: 'margaret@invitetest.org',
        role: 'PLATFORM_ENGINEER',
      },
    });
    assert.equal(inviteRes.statusCode, 201);
    const firstInvId = inviteRes.json().data.id as string;
    const firstToken = extractTokenFromHtml(sentEmails[0].body.html);

    // Expire the first invitation, then resend via resend endpoint
    db.invitations[0].expires_at = new Date(Date.now() - 60_000).toISOString();

    const resendRes = await app.inject({
      method: 'POST',
      url: `/api/v1/team/invitations/${firstInvId}/resend`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(resendRes.statusCode, 200);
    assert.equal(resendRes.json().success, true);
    assert.equal(resendRes.json().data.status, 'PENDING');
    assert.equal(sentEmails.length, 2);

    const secondInvId = resendRes.json().data.id as string;
    const secondToken = extractTokenFromHtml(sentEmails[1].body.html);
    assert.notEqual(secondToken, firstToken);

    // Old token is revoked; new token validates and activates
    const validateOld = await app.inject({
      method: 'GET',
      url: `/api/v1/team/validate-invitation?token=${firstToken}`,
    });
    assert.equal(validateOld.json().data.status, 'REVOKED');

    const validateNew = await app.inject({
      method: 'GET',
      url: `/api/v1/team/validate-invitation?token=${secondToken}`,
    });
    assert.equal(validateNew.json().data.valid, true);

    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/accept-invitation',
      payload: {
        token: secondToken,
        password: 'ApolloGuidance#2026',
        confirmPassword: 'ApolloGuidance#2026',
      },
    });
    assert.equal(acceptRes.statusCode, 200);

    // Accepted invitation cannot be resent
    const resendAccepted = await app.inject({
      method: 'POST',
      url: `/api/v1/team/invitations/${secondInvId}/resend`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(resendAccepted.statusCode, 409);
  });

  it('16. Pending invitation role update, revocation, and organization isolation are enforced', async () => {
    const sentEmails = mockResendSuccess();

    // Create Org B admin
    const orgBAdmin = await db.createUser({
      organization_id: 'org-invite-test-02',
      name: 'Org B Admin',
      email: 'admin@orgb-invite.org',
      password_hash: await bcrypt.hash('OrgBPass#2026', 10),
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });
    const orgBLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: orgBAdmin.email, password: 'OrgBPass#2026' },
    });
    const orgBToken = orgBLogin.json().token as string;

    // Org A invites engineer
    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/v1/team/invite',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        name: 'Barbara Liskov',
        email: 'barbara@invitetest.org',
        role: 'DEVELOPER',
      },
    });
    assert.equal(inviteRes.statusCode, 201);
    const invId = inviteRes.json().data.id as string;
    const rawToken = extractTokenFromHtml(sentEmails[0].body.html);

    // Org B cannot see Org A's pending member, resend, update role, or revoke
    const orgBTeam = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { Authorization: `Bearer ${orgBToken}` },
    });
    assert.equal((orgBTeam.json().data as any[]).length, 1);

    const crossResend = await app.inject({
      method: 'POST',
      url: `/api/v1/team/invitations/${invId}/resend`,
      headers: { Authorization: `Bearer ${orgBToken}` },
    });
    assert.equal(crossResend.statusCode, 404);

    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/team/${invId}`,
      headers: { Authorization: `Bearer ${orgBToken}` },
      payload: { role: 'ADMIN' },
    });
    assert.equal(crossPatch.statusCode, 404);

    const crossDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/team/${invId}`,
      headers: { Authorization: `Bearer ${orgBToken}` },
    });
    assert.equal(crossDelete.statusCode, 404);

    // Org A can update pending invitation role and revoke it
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/team/${invId}`,
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: { role: 'APPROVER' },
    });
    assert.equal(patchRes.statusCode, 200);
    assert.equal(patchRes.json().data.role, 'APPROVER');
    assert.equal(patchRes.json().data.status, 'PENDING');

    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/team/${invId}`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revokeRes.statusCode, 200);

    const validateAfterRevoke = await app.inject({
      method: 'GET',
      url: `/api/v1/team/validate-invitation?token=${rawToken}`,
    });
    assert.equal(validateAfterRevoke.json().data.status, 'REVOKED');

    const teamAfterRevoke = await app.inject({
      method: 'GET',
      url: '/api/v1/team',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal((teamAfterRevoke.json().data as any[]).length, 1);
  });
});
