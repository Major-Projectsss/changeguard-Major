import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { db } from '../db/index.js';
import { getServicesCollection, isMongoConnected } from '../db/mongo.js';

describe('Service Discovery & Telemetry Sync (No Fictional Services)', () => {
  let app: FastifyInstance;
  let adminToken: string;

  before(async () => {
    app = await buildApp();
    await app.ready();

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'admin@acme.corp', password: 'password123' },
    });
    assert.equal(loginRes.statusCode, 200);
    adminToken = loginRes.json().token;
  });

  after(async () => {
    await app.close();
  });

  it('1. POST /api/v1/services/sync does not insert fictional srv-inventory service', async () => {
    const beforeListRes = await app.inject({
      method: 'GET',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(beforeListRes.statusCode, 200);
    const beforeServices: any[] = beforeListRes.json().data;
    assert.equal(
      beforeServices.some((s) => s.id === 'srv-inventory' || s.repository === 'acme/inventory-service'),
      false,
      'Precondition: fictional Inventory Service must not exist before sync'
    );

    const syncRes = await app.inject({
      method: 'POST',
      url: '/api/v1/services/sync',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(syncRes.statusCode, 200);

    const syncData = syncRes.json().data;
    assert.equal(syncData.discovered, 0);
    assert.ok(syncData.synced >= 0 && syncData.synced <= beforeServices.length);
    assert.equal(syncData.totalServices, beforeServices.length);
    assert.equal(syncData.discoveryMode, 'UNAVAILABLE_SIMULATED');
    assert.ok(['UNAVAILABLE_UNCONFIGURED', 'LIVE_PROMETHEUS'].includes(syncData.telemetrySource));

    const afterListRes = await app.inject({
      method: 'GET',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(afterListRes.statusCode, 200);
    const afterServices: any[] = afterListRes.json().data;

    assert.equal(afterServices.length, beforeServices.length);
    assert.equal(
      afterServices.some((s) => s.id === 'srv-inventory' || s.repository === 'acme/inventory-service'),
      false,
      'Fictional Inventory Service must not be inserted into catalog'
    );
    assert.equal(
      db.fullServices.some((s) => s.id === 'srv-inventory'),
      false,
      'Fictional Inventory Service must not exist in memory store'
    );

    if (isMongoConnected()) {
      const mongoInventory = await getServicesCollection()?.findOne({ id: 'srv-inventory' });
      assert.equal(mongoInventory, null, 'Fictional Inventory Service must not exist in MongoDB');
    }
  });
});