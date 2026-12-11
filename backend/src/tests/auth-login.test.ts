import { describe, it, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { db } from '../db/index.js';
import { config } from '../config/env.js';

describe('Authentication, Login Flow & Seeding Integrity', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    db.initNeutralDefaults();
    await db.seedDemoData(false);
    app = await buildApp();
    await app.ready();
  });

  after(async () => {
    if (app) {
      await app.close();
    }
    await db.seedDemoData(false);
  });

  it('1. Valid login succeeds with JWT token and sanitized user payload', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@acme.corp', password: 'password123' },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(typeof body.token === 'string' && body.token.split('.').length === 3);
    assert.equal(body.user.email, 'admin@acme.corp');
    assert.equal(body.user.role, 'ADMIN');
    assert.equal(body.user.organizationId, 'org-acme-primary-01');
    assert.equal(body.user.password_hash, undefined);
  });

  it('2. Invalid password is rejected with 401 INVALID_CREDENTIALS', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@acme.corp', password: 'wrong-password' },
    });

    assert.equal(res.statusCode, 401);
    const body = res.json();
    assert.equal(body.error.code, 'INVALID_CREDENTIALS');
  });

  it('3. Unknown email is rejected with 401 INVALID_CREDENTIALS', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'nobody@acme.corp', password: 'password123' },
    });

    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, 'INVALID_CREDENTIALS');
  });

  it('4. Email case normalization and whitespace trimming work on login', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: '  ADMIN@ACME.CORP  ', password: 'password123' },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(body.token);
    assert.equal(body.user.email, 'admin@acme.corp');
  });

  it('5. Missing or malformed credentials return 400 VALIDATION_ERROR', async () => {
    const malformedPayloads: unknown[] = [
      {},
      [],
      { email: '', password: 'password123' },
      { email: '   ', password: 'password123' },
      { email: 'not-an-email', password: 'password123' },
      { email: 'admin@acme.corp' },
      { email: 'admin@acme.corp', password: '' },
      { email: 'admin@acme.corp', ssoToken: '   ' },
    ];

    for (const payload of malformedPayloads) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: payload as any,
      });
      assert.equal(
        res.statusCode,
        400,
        `Expected 400 for payload ${JSON.stringify(payload)}, got ${res.statusCode}`
      );
      assert.equal(res.json().error.code, 'VALIDATION_ERROR');
    }
  });

  it('6. JWT generation and verification use consistent secret and claims', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'sre@acme.corp', password: 'password123' },
    });
    assert.equal(loginRes.statusCode, 200);
    const { token, user } = loginRes.json();

    const verified = app.jwt.verify<{
      userId: string;
      organizationId: string;
      email: string;
      role: string;
    }>(token);
    assert.equal(verified.userId, user.id);
    assert.equal(verified.organizationId, user.organizationId);
    assert.equal(verified.email, 'sre@acme.corp');
    assert.equal(verified.role, 'SRE');

    // Token signed with a different secret must fail verification
    const foreignToken = `${token.slice(0, -4)}zzzz`;
    assert.throws(() => app.jwt.verify(foreignToken));
  });

  it('7. Authenticated API access succeeds with Bearer token and returns user + permissions', async () => {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@acme.corp', password: 'password123' },
    });
    const { token } = loginRes.json();

    const [meRes, changesRes] = await Promise.all([
      app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { Authorization: `Bearer ${token}` },
      }),
      app.inject({
        method: 'GET',
        url: '/api/v1/changes',
        headers: { Authorization: `Bearer ${token}` },
      }),
    ]);

    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.json().data.email, 'admin@acme.corp');
    assert.ok(Array.isArray(meRes.json().permissions) && meRes.json().permissions.length > 0);
    assert.equal(changesRes.statusCode, 200);
    assert.ok(Array.isArray(changesRes.json().data));
  });

  it('8. Unauthorized access, invalid tokens, and deactivated accounts are rejected with 401', async () => {
    const missingAuth = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    assert.equal(missingAuth.statusCode, 401);

    const malformedAuth = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { Authorization: 'Basic abc123' },
    });
    assert.equal(malformedAuth.statusCode, 401);

    const invalidJwt = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { Authorization: 'Bearer not.a.valid.jwt' },
    });
    assert.equal(invalidJwt.statusCode, 401);

    // Valid JWT for an account that is subsequently deactivated must be rejected
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'developer@acme.corp', password: 'password123' },
    });
    const { token, user } = loginRes.json();
    await db.updateUser(user.id, { is_active: false }, user.organizationId);

    const deactivatedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deactivatedRes.statusCode, 401);

    // Reactivated login check: inactive user cannot log in either
    const inactiveLoginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'developer@acme.corp', password: 'password123' },
    });
    assert.equal(inactiveLoginRes.statusCode, 401);
  });

  it('9. Demo seed is deterministic, creates no duplicate users, and is gated by environment', async () => {
    const countBefore = db.users.length;
    await db.seedDemoData(false);
    await db.seedDemoData(false);
    assert.equal(db.users.length, countBefore);

    const emails = db.users.map((u) => u.email.toLowerCase());
    assert.equal(new Set(emails).size, emails.length, 'Demo users must not contain duplicates');

    // An explicit demo flag is parsed in development, but normal runtime never auto-seeds demo users.
    const devScript = `
      import { config } from './src/config/env.js';
      import { db } from './src/db/index.js';
      console.log(JSON.stringify({
        nodeEnv: config.nodeEnv,
        enableDemoSeed: config.enableDemoSeed,
        usersCount: db.users.length,
      }));
    `;
    const devOut = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', devScript], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'development', CG_TEST_MODE: 'false', ENABLE_DEMO_SEED: 'true' },
      encoding: 'utf8',
    });
    const devParsed = JSON.parse(devOut.trim().split(/\r?\n/).pop()!);
    assert.equal(devParsed.enableDemoSeed, true);
    assert.equal(devParsed.usersCount, 0);

    // Explicit NODE_ENV=production without ENABLE_DEMO_SEED must not inherit dev .env ENABLE_DEMO_SEED
    const prodEnv: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production', CG_TEST_MODE: 'false' };
    delete prodEnv.ENABLE_DEMO_SEED;
    const prodOut = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', devScript], {
      cwd: process.cwd(),
      env: prodEnv,
      encoding: 'utf8',
    });
    const prodParsed = JSON.parse(prodOut.trim().split(/\r?\n/).pop()!);
    assert.equal(prodParsed.nodeEnv, 'production');
    assert.equal(prodParsed.enableDemoSeed, false);
    assert.equal(prodParsed.usersCount, 0);
  });

  it('10. Database unavailable behavior never bypasses password verification and fails fast in production', async () => {
    // Even in in-memory fallback, authentication still enforces bcrypt password comparison
    db.initNeutralDefaults();
    await db.createUser({
      organization_id: 'org-mem-check',
      name: 'Mem User',
      email: 'mem@check.io',
      password_hash: await bcrypt.hash('MemSecret#2026', 10),
      role: 'ADMIN',
      is_active: true,
      sso_subject: null,
    });

    const badRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'mem@check.io', password: 'wrong' },
    });
    assert.equal(badRes.statusCode, 401);

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'mem@check.io', password: 'MemSecret#2026' },
    });
    assert.equal(okRes.statusCode, 200);
    assert.ok(config.jwtSecret.length >= 32);

    // Production Live API mode with unreachable MongoDB fails fast instead of falling back
    const prodFailScript = `
      import { db } from './src/db/index.js';
      (async () => {
        try {
          await db.isConnected();
          process.exit(2);
        } catch (err) {
          console.log('PROD_FAILED_FAST');
          process.exit(0);
        }
      })();
    `;
    const prodEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      CG_TEST_MODE: 'false',
      MONGODB_URI: 'mongodb://127.0.0.1:27999/changeguard',
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: '200',
      MONGODB_CONNECT_TIMEOUT_MS: '200',
    };
    delete prodEnv.ENABLE_DEMO_SEED;
    const out = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', prodFailScript], {
      cwd: process.cwd(),
      env: prodEnv,
      encoding: 'utf8',
    });
    assert.match(out, /PROD_FAILED_FAST/);
  });
});
