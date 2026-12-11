import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { ImpactGraphService } from '../modules/impact-graph/impact-graph.service.js';
import { BlastRadiusAnalyzer, DependencyEdge, ServiceNode } from '../services/blastRadius.js';
import { db } from '../db/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');

describe('Impact Graph & Service Dependency Endpoints', () => {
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

  it('1. Returns empty nodes, edges, and zeroed metrics when an organization has no registered services', async () => {
    const emptyGraph = await ImpactGraphService.getImpactGraph('org-without-services-01');
    assert.deepEqual(emptyGraph.nodes, []);
    assert.deepEqual(emptyGraph.edges, []);
    assert.equal(emptyGraph.metrics.totalServices, 0);
    assert.equal(emptyGraph.metrics.tier1Services, 0);
    assert.equal(emptyGraph.metrics.criticalDatabases, 0);
    assert.equal(emptyGraph.metrics.healthyPercentage, 0);
  });

  it('2. GET /api/v1/impact-graph returns API-backed service and dependency relationships', async () => {
    await db.upsertChangeByRepoAndNumber('org-acme-primary-01', 'graph-test/repository', 9821, {
      organization_id: 'org-acme-primary-01', number: 9821, external_id: '9821',
      title: 'Persisted PR with a changed file', type: 'PULL_REQUEST',
      author: { name: 'Graph Test', username: 'graph-test' }, repository: 'graph-test/repository',
      branch: { source: 'feature/graph', target: 'main' }, commitHash: 'abcdef123456',
      risk: { score: 23, level: 'LOW', confidence: 1, summary: 'Test fixture', reasons: [], factors: [] },
      analysis: { overview: '', technicalDetails: '', identifiedRisks: [], recommendedVerification: '', generatedAt: new Date().toISOString() },
      impact: { servicesCount: 0, databasesCount: 0, apisCount: 0, potentialUsersImpacted: 0, dependencyChain: [], overallScore: 0, affectedServices: [] },
      historicalSimilarity: [], policyRecommendation: { strategy: 'CANARY', stages: [], verificationWindowMinutes: 0, requiredSignals: [], humanApprovalRequired: false, suggestedAction: 'APPROVE_POLICY' },
      filesChangedCount: 1, additions: 1, deletions: 0, status: 'CANARY_RECOMMENDED', environment: 'STAGING',
      diffs: [{ filename: 'src/graph.ts', status: 'ADDED', additions: 1, deletions: 0, riskHighlights: [], chunks: [] }],
    } as any);
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/impact-graph',
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    assert.equal(res.statusCode, 200);
    const graph = res.json().data;
    assert.ok(Array.isArray(graph.nodes));
    assert.ok(Array.isArray(graph.edges));
    assert.equal(typeof graph.metrics.totalServices, 'number');

    const nodeIds = new Set(graph.nodes.map((n: any) => n.id));
    for (const edge of graph.edges) {
      assert.ok(nodeIds.has(edge.source), `Edge source ${edge.source} exists in nodes`);
      assert.ok(nodeIds.has(edge.target), `Edge target ${edge.target} exists in nodes`);
    }

    const pullRequestNode = graph.nodes.find((node: any) => node.type === 'PULL_REQUEST');
    assert.ok(pullRequestNode, 'Graph includes Change records as pull request nodes');
    assert.ok(graph.nodes.some((node: any) => node.type === 'FILE'), 'Graph includes files from persisted PR diffs');

    const filteredRes = await app.inject({
      method: 'GET',
      url: `/api/v1/impact-graph?changeId=${encodeURIComponent(pullRequestNode.changeId)}`,
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(filteredRes.statusCode, 200);
    const filteredGraph = filteredRes.json().data;
    assert.ok(filteredGraph.nodes.some((node: any) => node.id === pullRequestNode.id));
    assert.ok(filteredGraph.nodes.every((node: any) => node.type === 'PULL_REQUEST' || node.type === 'FILE' || node.type === 'SERVICE'));
  });

  it('3. GET /api/v1/impact-graph/:serviceId returns empty topology for unknown service ID', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/impact-graph/srv-does-not-exist',
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    assert.equal(res.statusCode, 200);
    const graph = res.json().data;
    assert.deepEqual(graph.nodes, []);
    assert.deepEqual(graph.edges, []);
    assert.equal(graph.metrics.totalServices, 0);
  });

  it('registers a service under the authenticated organization only', async () => {
    const serviceId = 'test-service-registration-01';

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: {
        id: serviceId,
        organizationId: 'attacker-org',
        name: 'Test Registered Service',
        slug: serviceId,
        description: 'Registration regression test',
        tier: 'TIER_2',
        owner: { team: 'Engineering', lead: 'Test', slackChannel: '' },
        repository: 'test-org/test-repo',
        environment: 'DEVELOPMENT',
        health: 'HEALTHY',
        currentRisk: 'LOW',
        riskScore: 10,
        uptimePercentage: 99,
        deploymentsCount: 0,
        activeDeploymentsCount: 0,
        incidentsCount: 0,
        lastDeploymentAt: '',
        lastDeploymentVersion: '',
        telemetry: {
          errorRate: 0,
          p95Latency: 0,
          requestsPerSecond: 0,
          cpuPercentage: 0,
          memoryPercentage: 0,
        },
        dependencies: [],
        dependents: [],
        tags: [],
      },
    });

    assert.equal(res.statusCode, 201);
    assert.notEqual(res.json().data.organizationId, 'attacker-org');

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/services',
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    assert.ok(
      listRes.json().data.some((service: any) => service.id === serviceId)
    );
  });

  it('4. BlastRadiusAnalyzer returns zeroed counts and zero fabricated users when no matching service or dependency exists', () => {
    const services = new Map<string, ServiceNode>();
    const dependencies: DependencyEdge[] = [];

    const emptyImpact = BlastRadiusAnalyzer.calculate('unknown-service', services, dependencies);
    assert.equal(emptyImpact.servicesCount, 0);
    assert.equal(emptyImpact.databasesCount, 0);
    assert.equal(emptyImpact.apisCount, 0);
    assert.equal(emptyImpact.potentialUsersImpacted, 0);
    assert.deepEqual(emptyImpact.affectedServices, []);
    assert.deepEqual(emptyImpact.dependencyChain, []);
    assert.equal(emptyImpact.overallScore, 0);
  });

  it('5. BlastRadiusAnalyzer traverses only actual registered dependency edges without inflating counts', () => {
    const services = new Map<string, ServiceNode>([
      ['svc-a', { id: 'svc-a', name: 'Service A', tier: 'TIER_1', health: 'HEALTHY', currentErrorRate: '0.01%' }],
      ['svc-b', { id: 'svc-b', name: 'Service B', tier: 'TIER_2', health: 'HEALTHY', currentErrorRate: '0.02%' }],
    ]);
    const dependencies: DependencyEdge[] = [
      { sourceId: 'svc-a', targetId: 'svc-b', depType: 'SERVICE' },
    ];

    const impact = BlastRadiusAnalyzer.calculate('svc-a', services, dependencies);
    assert.equal(impact.servicesCount, 2);
    assert.equal(impact.databasesCount, 0);
    assert.equal(impact.apisCount, 0);
    assert.equal(impact.potentialUsersImpacted, 0);
    assert.deepEqual(impact.dependencyChain, ['Service A', 'Service B']);
  });

  it('6. Frontend Live API hook and service do not import mockGraph or fall back to mock data', async () => {
    const hookSrc = fs.readFileSync(path.join(repoRoot, 'src/hooks/useImpactGraph.ts'), 'utf8');
    const svcSrc = fs.readFileSync(path.join(repoRoot, 'src/services/impactGraph.service.ts'), 'utf8');
    const dataIndexSrc = fs.readFileSync(path.join(repoRoot, 'src/data/index.ts'), 'utf8');

    assert.equal(/mockGraph/.test(hookSrc), false, 'useImpactGraph.ts must not reference mockGraph');
    assert.equal(/mockGraph/.test(svcSrc), false, 'impactGraph.service.ts must not reference mockGraph');
    assert.equal(/mockGraph/.test(dataIndexSrc), false, 'src/data/index.ts must not re-export mockGraph');

    // Verify Live API mode calls fetch/apiClient and never returns demo nodes on API failure
    const storage = new Map<string, string>([['cg_data_source', 'live']]);
    (globalThis as any).localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    };
    (globalThis as any).fetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'Service unavailable' }),
    });

    const serviceUrl = new URL('../../../src/services/impactGraph.service.ts', import.meta.url).href;
    const { impactGraphService } = await import(serviceUrl);
    await assert.rejects(() => impactGraphService.getImpactGraph(), /Service unavailable|HTTP 503/);
  });

  it('7. A stored demo-mode preference cannot enable mock topology', async () => {
    const storage = new Map<string, string>([['cg_data_source', 'demo']]);
    (globalThis as any).localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    };

    const serviceUrl = new URL('../../../src/services/impactGraph.service.ts', import.meta.url).href;
    const { impactGraphService } = await import(serviceUrl);
    await assert.rejects(() => impactGraphService.getImpactGraph(), /Service unavailable|HTTP 503/);
  });
});
