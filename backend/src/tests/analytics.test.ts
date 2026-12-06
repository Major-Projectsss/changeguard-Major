import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { AnalyticsService } from '../modules/analytics/analytics.service.js';

describe('Analytics Endpoints & Empty-State Data Integrity', () => {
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

  it('1. Empty organization returns zeroed metrics and empty chart series without fabricated fallbacks', async () => {
    const emptyOrgId = 'org-empty-analytics-verification-01';
    const summary = await AnalyticsService.getSummary(emptyOrgId);
    const dora = await AnalyticsService.getDora(emptyOrgId, 30);
    const calibration = await AnalyticsService.getRiskCalibration(emptyOrgId);

    assert.equal(summary.deploymentRiskAverage, 0);
    assert.equal(summary.activeRolloutsCount, 0);
    assert.equal(summary.blockedChangesCount, 0);
    assert.equal(summary.activeIncidentsCount, 0);
    assert.equal(summary.rollbacksCount, 0);
    assert.equal(summary.changeFailureRate, 0);
    assert.equal(summary.mttdMinutes, 0);
    assert.equal(summary.mttrMinutes, 0);
    assert.equal(summary.incidentContainmentRate, 0);
    assert.deepEqual(summary.deployments30Days, []);
    assert.deepEqual(summary.serviceFailureRates, []);
    assert.equal(
      summary.riskDistribution.reduce((sum, bucket) => sum + bucket.count, 0),
      0
    );

    assert.equal(dora.deploymentFrequencyPerDay, 0);
    assert.equal(dora.changeFailureRatePercentage, 0);
    assert.equal(dora.meanTimeToRecoveryMinutes, 0);
    assert.deepEqual(calibration, []);
  });

  it('2. Authenticated GET /api/v1/analytics/summary, /dora, and /risk-calibration return API-backed data', async () => {
    const [summaryRes, doraRes, calRes] = await Promise.all([
      app.inject({
        method: 'GET',
        url: '/api/v1/analytics/summary',
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      app.inject({
        method: 'GET',
        url: '/api/v1/analytics/dora?periodDays=30',
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      app.inject({
        method: 'GET',
        url: '/api/v1/analytics/risk-calibration',
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
    ]);

    assert.equal(summaryRes.statusCode, 200);
    assert.equal(doraRes.statusCode, 200);
    assert.equal(calRes.statusCode, 200);

    const summary = summaryRes.json().data;
    assert.equal(typeof summary.deploymentRiskAverage, 'number');
    assert.ok(Array.isArray(summary.deployments30Days));
    assert.ok(Array.isArray(summary.riskDistribution));
    assert.ok(Array.isArray(summary.serviceFailureRates));

    const dora = doraRes.json().data;
    assert.equal(dora.periodDays, 30);
    assert.equal(typeof dora.changeFailureRatePercentage, 'number');

    const calibration = calRes.json().data;
    assert.ok(Array.isArray(calibration));
  });
});