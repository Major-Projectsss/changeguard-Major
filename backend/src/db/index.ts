import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config/env.js';
import {
  connectMongo,
  isMongoConnected,
  isStrictMongoRequired,
  sanitizeMongoErrorMessage,
  getMongoDb,
  getAuditCollection,
  getIncidentsCollection,
  getDeploymentsCollection,
  getServicesCollection,
  getPoliciesCollection,
  getChangesCollection,
  getIntegrationsCollection,
  getSettingsCollection,
  getUsersCollection,
  getApiKeysCollection,
} from './mongo.js';
import { ServiceNode, DependencyEdge } from '../services/blastRadius.js';
import { HistoricalRecord } from '../services/historicalSimilarity.js';
import {
  Policy,
  PolicyRule,
  PolicyVersion,
  AuditEvent,
  Deployment,
  DeploymentStatus,
  Incident,
  Service,
  ImpactGraphResponse,
  ImpactGraphNode,
  ImpactGraphEdge,
  IncidentStatus,
  OrgSettings,
  IntegrationRecord,
  DoraMetrics,
  RiskCalibrationPoint,
  PermissionAction,
} from '../types/shared.js';

function cleanMongoDoc<T>(doc: any): T {
  if (!doc) return doc;
  const { _id, ...clean } = doc;
  return clean as T;
}

function cleanMongoDocs<T>(docs: any[]): T[] {
  return docs.map((d) => cleanMongoDoc<T>(d));
}

export interface DbUser {
  id: string;
  organization_id: string;
  name: string;
  email: string;
  password_hash: string | null;
  role: 'ADMIN' | 'PLATFORM_ENGINEER' | 'SRE' | 'DEVELOPER' | 'APPROVER';
  is_active: boolean;
  sso_subject: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbApiKey {
  id: string;
  organization_id: string;
  user_id: string | null;
  name: string;
  key_hash: string;
  key_prefix: string;
  scopes?: PermissionAction[];
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface DbOrganization {
  id: string;
  name: string;
  slug: string;
  created_at: string;
  updated_at: string;
}

export interface DbChange {
  id: string;
  organization_id: string;
  number: number;
  external_id: string;
  title: string;
  type: 'PULL_REQUEST' | 'COMMIT' | 'INFRASTRUCTURE' | 'AI_GENERATED';
  author: {
    name: string;
    username: string;
    avatar?: string;
    isAiAgent?: boolean;
    agentName?: string;
  };
  repository: string;
  branch: {
    source: string;
    target: string;
  };
  commitHash: string;
  risk: {
    score: number;
    level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    confidence: number;
    summary: string;
    reasons: string[];
    factors: Array<{
      id: string;
      name: string;
      score: number;
      weight: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      description: string;
      details: string[];
    }>;
  };
  analysis: {
    overview: string;
    technicalDetails: string;
    identifiedRisks: string[];
    recommendedVerification: string;
    generatedAt: string;
  };
  impact: {
    servicesCount: number;
    databasesCount: number;
    apisCount: number;
    potentialUsersImpacted: number;
    dependencyChain: string[];
    overallScore: number;
    affectedServices: Array<{
      id: string;
      name: string;
      tier: 'TIER_1' | 'TIER_2' | 'TIER_3';
      relationship: 'DIRECT' | 'UPSTREAM' | 'DOWNSTREAM' | 'DATABASE';
      health: 'HEALTHY' | 'WARNING' | 'CRITICAL';
      currentErrorRate: string;
      blastRadiusScore: number;
    }>;
  };
  historicalSimilarity: Array<{
    id: string;
    prNumber: number;
    title: string;
    repository: string;
    risk: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    outcome: 'SUCCESSFUL' | 'ROLLBACK' | 'INCIDENT' | 'PAUSED';
    similarityPercentage: number;
    date: string;
    summary: string;
  }>;
  policyRecommendation: {
    strategy: 'CANARY' | 'BLUE_GREEN' | 'ROLLING' | 'STAGED';
    stages: number[];
    verificationWindowMinutes: number;
    requiredSignals: Array<{
      name: string;
      metric: string;
      operator: '<' | '>' | '<=' | '>=';
      threshold: string;
      targetValue: string;
    }>;
    humanApprovalRequired: boolean;
    approvalReason?: string;
    suggestedAction: 'APPROVE_POLICY' | 'MODIFY_POLICY' | 'BLOCK';
    approvedBy?: string;
    approvedAt?: string;
    secondApproverId?: string;
    secondApprovedAt?: string;
  };
  filesChangedCount: number;
  additions: number;
  deletions: number;
  status:
  | 'AWAITING_REVIEW'
  | 'AWAITING_SECOND_APPROVAL'
  | 'APPROVED'
  | 'POLICY_BLOCKED'
  | 'CANARY_RECOMMENDED'
  | 'DEPLOYED'
  | 'REJECTED';
  environment: 'PRODUCTION' | 'STAGING' | 'DEVELOPMENT';
  createdAt: string;
  updatedAt: string;
  diffs?: Array<{
    filename: string;
    status: 'MODIFIED' | 'ADDED' | 'DELETED';
    additions: number;
    deletions: number;
    riskHighlights: string[];
    chunks: Array<{
      header: string;
      lines: Array<{
        type: 'context' | 'add' | 'delete';
        text: string;
      }>;
    }>;
  }>;
}

export function createNeutralSettings(): OrgSettings {
  return {
    general: {
      orgName: 'ChangeGuard Organization',
      slug: 'default-org',
      defaultEnvironment: 'PRODUCTION',
      riskScoreThreshold: 75,
      slackChannel: '',
    },
    security: {
      ssoEnabled: false,
      ssoProvider: 'GENERIC_SAML',
      ssoEntrypoint: '',
      sessionTimeoutMinutes: 60,
      mfaRequired: false,
      ipAllowlist: [],
    },
    environments: [],
    notifications: {
      slackWebhookUrl: '',
      slackAlertChannel: '',
      emailAlertsEnabled: false,
      notifyOnSev1: true,
      notifyOnSev2: true,
    },
    ai: {
      provider: 'MOCK',
      model: 'deterministic-heuristics-v1',
      apiKeyConfigured: false,
      temperature: 0.2,
      maxTokens: 4096,
      riskCalibrationAutoTune: false,
    },
  };
}

// ChangeGuard Database Layer: MongoDB Native Persistence with Clean Empty-State Defaults.
// When MongoDB is connected, operations read/write directly to indexed MongoDB collections.
// Demo seed data is loaded ONLY when ENABLE_DEMO_SEED=true or inside the isolated test harness.
class Database {
  private isMongoAvailable = false;
  private checked = false;
  private initializedMongoSeed = false;

  public organizations: DbOrganization[] = [];
  public users: DbUser[] = [];
  public apiKeys: DbApiKey[] = [];
  public changes: DbChange[] = [];
  public services: Map<string, ServiceNode> = new Map();
  public dependencies: DependencyEdge[] = [];
  public history: HistoricalRecord[] = [];
  public policies: Policy[] = [];
  public policyVersions: PolicyVersion[] = [];
  public auditEvents: AuditEvent[] = [];
  public deployments: Deployment[] = [];
  public incidents: Incident[] = [];
  public fullServices: Service[] = [];
  public settings!: OrgSettings;
  public integrations: IntegrationRecord[] = [];

  constructor() {
    this.initNeutralDefaults();
    if (config.enableDemoSeed || config.isTestRuntime) {
      this.initDefaultSeed();
    }
  }

  public initNeutralDefaults(): void {
    this.organizations = [];
    this.users = [];
    this.apiKeys = [];
    this.changes = [];
    this.services = new Map();
    this.dependencies = [];
    this.history = [];
    this.policies = [];
    this.policyVersions = [];
    this.auditEvents = [];
    this.deployments = [];
    this.incidents = [];
    this.fullServices = [];
    this.settings = createNeutralSettings();
    this.integrations = [];
  }

  public async seedDemoData(persistToMongo = false): Promise<void> {
    this.initDefaultSeed();
    if (persistToMongo && isMongoConnected()) {
      await this.syncMongoSeed(true);
    }
  }

  private initDefaultSeed() {
    const orgId = 'org-acme-primary-01';
    const now = new Date().toISOString();

    this.organizations = [
      {
        id: orgId,
        name: 'Acme Platform Engineering',
        slug: 'acme-corp',
        created_at: now,
        updated_at: now,
      },
    ];

    const defaultPasswordHash = bcrypt.hashSync('password123', 10);

    this.users = [
      {
        id: 'usr-admin-01',
        organization_id: orgId,
        name: 'Sarah Connor (Admin)',
        email: 'admin@acme.corp',
        password_hash: defaultPasswordHash,
        role: 'ADMIN',
        is_active: true,
        sso_subject: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr-platform-01',
        organization_id: orgId,
        name: 'Alex Mercer (Platform Eng)',
        email: 'platform@acme.corp',
        password_hash: defaultPasswordHash,
        role: 'PLATFORM_ENGINEER',
        is_active: true,
        sso_subject: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr-sre-01',
        organization_id: orgId,
        name: 'Riley Vance (SRE)',
        email: 'sre@acme.corp',
        password_hash: defaultPasswordHash,
        role: 'SRE',
        is_active: true,
        sso_subject: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr-sre-02',
        organization_id: orgId,
        name: 'Elena Rostova (Lead SRE)',
        email: 'sre2@acme.corp',
        password_hash: defaultPasswordHash,
        role: 'SRE',
        is_active: true,
        sso_subject: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr-dev-01',
        organization_id: orgId,
        name: 'Devon Brooks (Developer)',
        email: 'developer@acme.corp',
        password_hash: defaultPasswordHash,
        role: 'DEVELOPER',
        is_active: true,
        sso_subject: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: 'usr-approver-01',
        organization_id: orgId,
        name: 'Marcus Sterling (Approver)',
        email: 'approver@acme.corp',
        password_hash: defaultPasswordHash,
        role: 'APPROVER',
        is_active: true,
        sso_subject: null,
        created_at: now,
        updated_at: now,
      },
    ];

    const demoApiKeyRaw = 'cg_live_demo_secret_key_01';
    const demoKeyPrefix = demoApiKeyRaw.slice(0, 12);
    const demoKeyHash = crypto.createHash('sha256').update(demoApiKeyRaw).digest('hex');

    this.apiKeys = [
      {
        id: 'key-demo-01',
        organization_id: orgId,
        name: 'CI/CD Ingestion Key',
        key_prefix: demoKeyPrefix,
        key_hash: demoKeyHash,
        scopes: ['VIEW'],
        user_id: 'usr-admin-01',
        last_used_at: null,
        revoked_at: null,
        created_at: now,
      },
    ];

    // Seed Service Graph Nodes
    this.services.set('svc-checkout-01', {
      id: 'svc-checkout-01',
      name: 'checkout-service',
      tier: 'TIER_1',
      health: 'HEALTHY',
      currentErrorRate: '0.02%',
    });
    this.services.set('svc-payment-01', {
      id: 'svc-payment-01',
      name: 'payment-gateway',
      tier: 'TIER_1',
      health: 'HEALTHY',
      currentErrorRate: '0.01%',
    });
    this.services.set('svc-inventory-01', {
      id: 'svc-inventory-01',
      name: 'inventory-service',
      tier: 'TIER_2',
      health: 'HEALTHY',
      currentErrorRate: '0.05%',
    });
    this.services.set('svc-notification-01', {
      id: 'svc-notification-01',
      name: 'notification-service',
      tier: 'TIER_3',
      health: 'HEALTHY',
      currentErrorRate: '0.00%',
    });
    this.services.set('db-checkout-01', {
      id: 'db-checkout-01',
      name: 'svc-checkout-db (PostgreSQL)',
      tier: 'TIER_1',
      health: 'HEALTHY',
      currentErrorRate: '0.00%',
    });

    // Seed Full Service Catalog (Phase 3)
    this.fullServices = [
      {
        id: 'srv-checkout',
        organizationId: orgId,
        name: 'Checkout Service',
        slug: 'checkout-service',
        description: 'Core shopping cart calculation, tax processing, and order initiation service.',
        tier: 'TIER_1',
        health: 'HEALTHY',
        environment: 'PRODUCTION',
        owner: { team: 'Checkout Engineering', lead: 'Alex Mercer', slackChannel: '#payments-eng' },
        repository: 'acme/checkout-service',
        currentRisk: 'HIGH',
        riskScore: 78,
        uptimePercentage: 99.95,
        deploymentsCount: 284,
        activeDeploymentsCount: 1,
        incidentsCount: 1,
        lastDeploymentAt: '12 min ago',
        lastDeploymentVersion: 'v2.8.4',
        telemetry: {
          errorRate: 0.04,
          p95Latency: 185,
          requestsPerSecond: 207.5,
          cpuPercentage: 42,
          memoryPercentage: 58,
        },
        dependencies: [
          { id: 'srv-payment', name: 'Payment Service', type: 'SERVICE', direction: 'DOWNSTREAM', protocol: 'gRPC', health: 'HEALTHY' },
          { id: 'srv-order', name: 'Order Service', type: 'SERVICE', direction: 'DOWNSTREAM', protocol: 'REST', health: 'HEALTHY' },
          { id: 'db-checkout-pg', name: 'Checkout PostgreSQL', type: 'DATABASE', direction: 'DOWNSTREAM', protocol: 'PostgreSQL', health: 'HEALTHY' },
          { id: 'cache-session', name: 'Session Redis Cache', type: 'CACHE', direction: 'DOWNSTREAM', protocol: 'Redis', health: 'HEALTHY' },
        ],
        dependents: [
          { id: 'srv-gw', name: 'API Gateway', type: 'API_GATEWAY', direction: 'UPSTREAM', protocol: 'REST', health: 'HEALTHY' },
        ],
        tags: ['commerce', 'checkout', 'tier-1'],
      },
      {
        id: 'srv-payment',
        organizationId: orgId,
        name: 'Payment Service',
        slug: 'payment-service',
        description: 'PCI-compliant payment authorization, settlement, and ledger integration.',
        tier: 'TIER_1',
        health: 'HEALTHY',
        environment: 'PRODUCTION',
        owner: { team: 'Core Payments', lead: 'Elena Rostova', slackChannel: '#payments-core' },
        repository: 'acme/payment-service',
        currentRisk: 'MEDIUM',
        riskScore: 45,
        uptimePercentage: 99.99,
        deploymentsCount: 196,
        activeDeploymentsCount: 0,
        incidentsCount: 0,
        lastDeploymentAt: '2 hrs ago',
        lastDeploymentVersion: 'v4.1.0',
        telemetry: {
          errorRate: 0.01,
          p95Latency: 140,
          requestsPerSecond: 113.67,
          cpuPercentage: 36,
          memoryPercentage: 50,
        },
        dependencies: [
          { id: 'ext-stripe', name: 'Stripe Payment API', type: 'THIRD_PARTY', direction: 'DOWNSTREAM', protocol: 'REST', health: 'HEALTHY' },
          { id: 'db-payment-pg', name: 'Payment Ledger DB', type: 'DATABASE', direction: 'DOWNSTREAM', protocol: 'PostgreSQL', health: 'HEALTHY' },
        ],
        dependents: [
          { id: 'srv-checkout', name: 'Checkout Service', type: 'SERVICE', direction: 'UPSTREAM', protocol: 'gRPC', health: 'HEALTHY' },
        ],
        tags: ['payments', 'pci', 'tier-1'],
      },
      {
        id: 'srv-order',
        organizationId: orgId,
        name: 'Order Service',
        slug: 'order-service',
        description: 'Order fulfillment state machine, shipping provider dispatch, and invoicing.',
        tier: 'TIER_1',
        health: 'HEALTHY',
        environment: 'PRODUCTION',
        owner: { team: 'Fulfillment Systems', lead: 'Devon Brooks', slackChannel: '#order-platform' },
        repository: 'acme/order-service',
        currentRisk: 'LOW',
        riskScore: 32,
        uptimePercentage: 99.97,
        deploymentsCount: 148,
        activeDeploymentsCount: 0,
        incidentsCount: 0,
        lastDeploymentAt: '1 day ago',
        lastDeploymentVersion: 'v3.4.2',
        telemetry: {
          errorRate: 0.02,
          p95Latency: 162,
          requestsPerSecond: 90,
          cpuPercentage: 38,
          memoryPercentage: 61,
        },
        dependencies: [
          { id: 'q-order-kafka', name: 'Order Events Kafka', type: 'QUEUE', direction: 'DOWNSTREAM', protocol: 'Kafka', health: 'HEALTHY' },
        ],
        dependents: [
          { id: 'srv-checkout', name: 'Checkout Service', type: 'SERVICE', direction: 'UPSTREAM', protocol: 'REST', health: 'HEALTHY' },
        ],
        tags: ['orders', 'fulfillment', 'tier-1'],
      },
      {
        id: 'srv-gw',
        organizationId: orgId,
        name: 'API Gateway',
        slug: 'api-gateway',
        description: 'Edge Envoy proxy, rate limiting, JWT validation, and intelligent traffic routing.',
        tier: 'TIER_1',
        health: 'HEALTHY',
        environment: 'PRODUCTION',
        owner: { team: 'Edge Infrastructure', lead: 'Riley Vance', slackChannel: '#infra-core' },
        repository: 'acme/api-gateway',
        currentRisk: 'LOW',
        riskScore: 24,
        uptimePercentage: 99.99,
        deploymentsCount: 322,
        activeDeploymentsCount: 0,
        incidentsCount: 0,
        lastDeploymentAt: '3 days ago',
        lastDeploymentVersion: 'v1.18.0',
        telemetry: {
          errorRate: 0.01,
          p95Latency: 18,
          requestsPerSecond: 808.33,
          cpuPercentage: 48,
          memoryPercentage: 44,
        },
        dependencies: [
          { id: 'srv-checkout', name: 'Checkout Service', type: 'SERVICE', direction: 'DOWNSTREAM', protocol: 'REST', health: 'HEALTHY' },
        ],
        dependents: [],
        tags: ['edge', 'gateway', 'tier-1'],
      },
    ];

    // Seed Dependency Edges
    this.dependencies = [
      { sourceId: 'svc-checkout-01', targetId: 'svc-payment-01', depType: 'SERVICE' },
      { sourceId: 'svc-checkout-01', targetId: 'svc-inventory-01', depType: 'SERVICE' },
      { sourceId: 'svc-checkout-01', targetId: 'db-checkout-01', depType: 'DATABASE' },
      { sourceId: 'svc-payment-01', targetId: 'svc-notification-01', depType: 'QUEUE' },
    ];

    // Seed Historical Similarity Records
    this.history = [
      {
        id: 'hist-1',
        prNumber: 1742,
        title: 'Refactor checkout order repository connection pooling',
        repository: 'acme/checkout-service',
        files: ['src/db/checkoutRepository.ts', 'src/services/orderProcessor.ts', 'migrations/20260215_add_idx.sql'],
        outcome: 'ROLLBACK',
        date: '14 days ago',
        summary: 'Triggered connection pool starvation and P95 latency spikes under load.',
      },
      {
        id: 'hist-2',
        prNumber: 1690,
        title: 'Add composite index on orders table',
        repository: 'acme/checkout-service',
        files: ['migrations/20260120_orders_composite.sql'],
        outcome: 'INCIDENT',
        date: '29 days ago',
        summary: 'Non-concurrent index lock delayed writes for 18 seconds.',
      },
      {
        id: 'hist-3',
        prNumber: 1798,
        title: 'Update Stripe webhook timeout parameters',
        repository: 'acme/payment-gateway',
        files: ['src/webhooks/stripe.ts'],
        outcome: 'SUCCESSFUL',
        date: '4 days ago',
        summary: 'Clean 4-stage canary progression with zero regressions.',
      },
    ];

    // Seed Initial PR #1824 Change Record
    const initialChange: DbChange = {
      id: 'pr-1824',
      organization_id: orgId,
      number: 1824,
      external_id: '1824',
      title: 'Optimize checkout query & persist idempotency keys',
      type: 'PULL_REQUEST',
      author: {
        name: 'Alex Rivera',
        username: 'arivera-dev',
        avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Alex',
        isAiAgent: false,
      },
      repository: 'acme/checkout-service',
      branch: {
        source: 'feat/checkout-idempotency',
        target: 'main',
      },
      commitHash: '7f9a2b4c8e',
      risk: {
        score: 78,
        level: 'HIGH',
        confidence: 94,
        summary: 'High risk due to schema index migration on high-traffic checkout table and downstream payment dependencies.',
        reasons: [
          'Database schema migration modifies checkout_orders table',
          'High blast radius touching 4 core services and 1 Tier-1 database',
          'Historical similarity (72%) with PR #1742 which caused connection pool latency',
        ],
        factors: [
          {
            id: 'factor-db',
            name: 'Database Migration Risk',
            score: 75,
            weight: 'CRITICAL',
            description: 'Detected 1 SQL migration hazard(s): INDEX_WITHOUT_CONCURRENTLY',
            details: ['CREATE INDEX (non-concurrent): Acquires exclusive table lock blocking writes.'],
          },
          {
            id: 'factor-blast',
            name: 'Dependency & Blast Radius',
            score: 85,
            weight: 'HIGH',
            description: 'Propagates across 4 service(s) and 1 database(s).',
            details: ['checkout-service (TIER_1) - DIRECT', 'payment-gateway (TIER_1) - DOWNSTREAM'],
          },
          {
            id: 'factor-hist',
            name: 'Historical Regression Correlation',
            score: 79,
            weight: 'HIGH',
            description: 'Matched 2 past change(s) with similar file footprint.',
            details: ['PR #1742 (ROLLBACK) - 72% overlap: Refactor checkout order repository connection pooling'],
          },
        ],
      },
      analysis: {
        overview: 'Modifies order persistence layer to support idempotent retries and adds an index on idempotency_key.',
        technicalDetails: 'Changes 4 files (+142 additions, -38 deletions). Includes SQL DDL statement without CONCURRENTLY modifier.',
        identifiedRisks: [
          'Table write lock during index creation on checkout_orders',
          'Downstream payment authorization latency if query plan shifts',
        ],
        recommendedVerification: 'Mandate 4-stage Canary rollout (5% -> 25% -> 50% -> 100%) with 10-minute verification windows.',
        generatedAt: now,
      },
      impact: {
        servicesCount: 4,
        databasesCount: 1,
        apisCount: 2,
        potentialUsersImpacted: 24500,
        dependencyChain: ['checkout-service', 'payment-gateway', 'inventory-service', 'svc-checkout-db'],
        affectedServices: [
          {
            id: 'svc-checkout-01',
            name: 'checkout-service',
            tier: 'TIER_1',
            relationship: 'DIRECT',
            health: 'HEALTHY',
            currentErrorRate: '0.02%',
            blastRadiusScore: 95,
          },
          {
            id: 'svc-payment-01',
            name: 'payment-gateway',
            tier: 'TIER_1',
            relationship: 'DOWNSTREAM',
            health: 'HEALTHY',
            currentErrorRate: '0.01%',
            blastRadiusScore: 85,
          },
          {
            id: 'db-checkout-01',
            name: 'svc-checkout-db (PostgreSQL)',
            tier: 'TIER_1',
            relationship: 'DATABASE',
            health: 'HEALTHY',
            currentErrorRate: '0.00%',
            blastRadiusScore: 85,
          },
        ],
        overallScore: 85,
      },
      historicalSimilarity: [
        {
          id: 'hist-1',
          prNumber: 1742,
          title: 'Refactor checkout order repository connection pooling',
          repository: 'acme/checkout-service',
          risk: 'CRITICAL',
          outcome: 'ROLLBACK',
          similarityPercentage: 72,
          date: '14 days ago',
          summary: 'Triggered connection pool starvation and P95 latency spikes under load.',
        },
      ],
      policyRecommendation: {
        strategy: 'CANARY',
        stages: [5, 25, 50, 100],
        verificationWindowMinutes: 10,
        requiredSignals: [
          {
            name: 'Canary HTTP Error Rate',
            metric: 'http_error_rate_pct',
            operator: '<',
            threshold: '1.0%',
            targetValue: '0.05%',
          },
          {
            name: 'P95 Transaction Latency',
            metric: 'p95_latency_ms',
            operator: '<=',
            threshold: '250ms',
            targetValue: '180ms',
          },
        ],
        humanApprovalRequired: true,
        approvalReason: 'High risk change (Score 78/100) affecting Tier-1 Checkout & Payment services.',
        suggestedAction: 'APPROVE_POLICY',
      },
      filesChangedCount: 4,
      additions: 142,
      deletions: 38,
      status: 'AWAITING_REVIEW',
      environment: 'PRODUCTION',
      createdAt: now,
      updatedAt: now,
    };

    this.changes = [initialChange];

    // Seed Default Policies
    this.policies = [
      {
        id: 'pol-prod-safety',
        organizationId: orgId,
        name: 'Production Safety Policy',
        description: 'Enforces multi-stage Canary verification and automatic rollback on Tier-1 production services.',
        environment: 'PRODUCTION',
        tierScope: 'TIER_1_ONLY',
        status: 'ACTIVE',
        enforcementMode: 'ENFORCING',
        version: 1,
        rulesCount: 3,
        rules: [
          {
            id: 'rule-1',
            conditionName: 'High Risk Human Signoff',
            field: 'risk_score',
            operator: '>=',
            thresholdValue: 75,
            action: 'REQUIRE_HUMAN_APPROVAL',
            actionDescription: 'Require Platform Engineer or SRE approval before deployment.',
            enabled: true,
          },
          {
            id: 'rule-2',
            conditionName: 'Canary Error Rate Guardrail',
            field: 'error_rate',
            operator: '>',
            thresholdValue: 1.0,
            action: 'PAUSE_ROLLOUT',
            actionDescription: 'Automatically pause canary traffic if HTTP 5xx error rate exceeds 1.0%.',
            enabled: true,
          },
          {
            id: 'rule-3',
            conditionName: 'Critical Error Rate Rollback',
            field: 'error_rate',
            operator: '>=',
            thresholdValue: 5.0,
            action: 'ROLLBACK_DEPLOYMENT',
            actionDescription: 'Immediately revert deployment to stable baseline if error rate hits 5.0%.',
            enabled: true,
          },
        ],
        lastUpdatedAt: now,
        updatedBy: 'Alex Mercer',
        owner: 'Platform Engineering',
      },
      {
        id: 'pol-critical-db',
        organizationId: orgId,
        name: 'Database Migration Strict Guard',
        description: 'Blocks destructive DDL statements and requires canary gating for schema updates.',
        environment: 'PRODUCTION',
        tierScope: 'ALL',
        status: 'ACTIVE',
        enforcementMode: 'ENFORCING',
        version: 1,
        rulesCount: 2,
        rules: [
          {
            id: 'rule-db-1',
            conditionName: 'Schema Migration Canary Requirement',
            field: 'has_db_migration',
            operator: '==',
            thresholdValue: 'true',
            action: 'REQUIRE_CANARY',
            actionDescription: 'Enforce 5-step Canary rollout for database migrations.',
            enabled: true,
          },
          {
            id: 'rule-db-2',
            conditionName: 'P95 Latency Spike Protection',
            field: 'p95_latency',
            operator: '>',
            thresholdValue: 500,
            action: 'PAUSE_ROLLOUT',
            actionDescription: 'Pause rollout if P95 query latency exceeds 500ms.',
            enabled: true,
          },
        ],
        lastUpdatedAt: now,
        updatedBy: 'Alex Mercer',
        owner: 'Database Reliability',
      },
    ];

    // Seed Initial Audit Events
    this.auditEvents = [
      {
        id: 'aud-101',
        organizationId: orgId,
        timestamp: new Date(Date.now() - 3600000).toISOString(),
        timeFormatted: '1 hr ago',
        actor: { name: 'Alex Mercer', type: 'USER', email: 'platform@acme.corp' },
        action: 'POLICY_CREATED',
        actionTitle: 'Initialized Production Safety Policy v1',
        resource: { type: 'POLICY', id: 'pol-prod-safety', name: 'Production Safety Policy' },
        result: 'SUCCESS',
        source: 'WEB_CONSOLE',
        details: 'Activated default automated safety rules for Tier-1 production services.',
      },
      {
        id: 'aud-102',
        organizationId: orgId,
        timestamp: new Date(Date.now() - 1800000).toISOString(),
        timeFormatted: '30 min ago',
        actor: { name: 'ChangeGuard Engine', type: 'SYSTEM' },
        action: 'POLICY_ENFORCED',
        actionTitle: 'Evaluated PR #1824 Risk Score (78/100)',
        resource: { type: 'CHANGE', id: 'pr-1824', name: 'PR #1824 (Optimize checkout query)' },
        result: 'WARNING',
        source: 'POLICY_ENGINE',
        details: 'Flagged non-concurrent index creation and historical similarity with PR #1742.',
      },
    ];

    // Seed Initial Progressive Deployment
    this.deployments = [
      {
        id: 'dep-checkout-284',
        organizationId: orgId,
        serviceId: 'srv-checkout',
        serviceName: 'Checkout Service',
        serviceTier: 'TIER_1',
        version: 'v2.8.4',
        previousVersion: 'v2.8.3',
        environment: 'PRODUCTION',
        status: 'MONITORING',
        risk: { score: 78, level: 'HIGH' },
        strategy: 'CANARY',
        currentTrafficPercentage: 5,
        targetTrafficPercentage: 100,
        stages: [5, 25, 50, 100],
        currentStageIndex: 0,
        health: 'HEALTHY',
        changeId: 'pr-1824',
        changeTitle: 'Optimize checkout query & persist idempotency keys',
        changeAuthor: 'Alex Rivera',
        repository: 'acme/checkout-service',
        commitHash: '7f9a2b4c8e',
        startedAt: new Date(Date.now() - 480000).toISOString(),
        updatedAt: now,
        currentTelemetry: {
          errorRate: 0.04,
          p95Latency: 182,
          requestsPerMinute: 12450,
          cpuUtilization: 42,
          memoryUtilization: 58,
        },
        telemetryHistory: [
          {
            timestamp: new Date(Date.now() - 420000).toISOString(),
            errorRate: 0.03,
            p95Latency: 178,
            requestsPerMinute: 12100,
            cpuUtilization: 40,
            memoryUtilization: 57,
            canaryTrafficPercentage: 5,
          },
          {
            timestamp: new Date(Date.now() - 180000).toISOString(),
            errorRate: 0.04,
            p95Latency: 182,
            requestsPerMinute: 12450,
            cpuUtilization: 42,
            memoryUtilization: 58,
            canaryTrafficPercentage: 5,
          },
        ],
        signals: [
          {
            id: 'sig-1',
            name: 'Canary HTTP Error Rate',
            description: '5xx error percentage on canary instances',
            metricKey: 'http_error_rate_pct',
            operator: '<',
            threshold: 1.0,
            currentValue: 0.04,
            unit: '%',
            status: 'PASSED',
            evaluatedAt: now,
          },
          {
            id: 'sig-2',
            name: 'P95 Transaction Latency',
            description: 'End-to-end checkout execution duration at 95th percentile',
            metricKey: 'p95_latency_ms',
            operator: '<',
            threshold: 500,
            currentValue: 182,
            unit: 'ms',
            status: 'PASSED',
            evaluatedAt: now,
          },
          {
            id: 'sig-3',
            name: 'Cluster CPU Utilization',
            description: 'Cluster pod container CPU quota utilization',
            metricKey: 'cpu_usage_pct',
            operator: '<',
            threshold: 75,
            currentValue: 42,
            unit: '%',
            status: 'PASSED',
            evaluatedAt: now,
          },
        ],
        timeline: [
          {
            id: 'tl-1',
            timestamp: new Date(Date.now() - 480000).toISOString(),
            timeFormatted: '8 min ago',
            title: 'Canary Rollout Initiated (5% Traffic)',
            description: 'Argo Rollouts configured 5% canary split for v2.8.4.',
            type: 'INFO',
            actor: 'Alex Mercer (Platform Eng)',
          },
        ],
      },
    ];

    // Seed Initial Incidents
    this.incidents = [
      {
        id: 'inc-482',
        organizationId: orgId,
        code: 'INC-482',
        title: 'Checkout Service Canary Latency Breach',
        severity: 'SEV-2',
        status: 'CONTAINED',
        startedAt: new Date(Date.now() - 3600000).toISOString(),
        resolvedAt: new Date(Date.now() - 1800000).toISOString(),
        durationFormatted: '30m',
        affectedServices: ['Checkout Service', 'Payment Service'],
        relatedDeploymentId: 'dep-checkout-284',
        relatedDeploymentVersion: 'v2.8.4',
        relatedChangeId: 'pr-1824',
        relatedChangeTitle: 'Optimize checkout query & persist idempotency keys',
        rootCauseAnalysis: {
          summary: 'Elevated lock contention on checkout_orders table during connection pool warm-up.',
          triggerMechanism: 'Connection pool starvation triggered synchronous timeouts.',
          failureContainedBy: 'ChangeGuard Autonomous Verification Engine (Traffic paused at 5%)',
          preventativeRecommendation: 'Tune max_connections and implement exponential backoff on pool retry.',
        },
        metrics: {
          peakErrorRate: '2.4%',
          peakP95Latency: '640ms',
          impactedRequests: 140,
          impactedUsers: 85,
        },
        timeline: [
          {
            id: 'tl-inc-1',
            timestamp: new Date(Date.now() - 3600000).toISOString(),
            timeFormatted: '1 hr ago',
            title: 'P95 Latency threshold breached (>500ms)',
            description: 'P95 latency spiked to 640ms on canary instances.',
            actor: 'ChangeGuard Verification Engine',
            isAutomatic: true,
            type: 'TRIGGER',
          },
          {
            id: 'tl-inc-2',
            timestamp: new Date(Date.now() - 3550000).toISOString(),
            timeFormatted: '59 min ago',
            title: 'Canary Traffic Paused',
            description: 'Autonomous safety circuit breaker halted progression to prevent user impact.',
            actor: 'ChangeGuard Autonomous Safety Engine',
            isAutomatic: true,
            type: 'ACTION',
          },
        ],
        actionsTaken: ['Autonomous pause executed', 'Pool sizing adjusted', 'Canary resumed after verification'],
      },
    ];

    // Seed Settings (Demo-only)
    this.settings = {
      general: {
        orgName: 'Acme Platform Engineering',
        slug: 'acme-corp',
        defaultEnvironment: 'PRODUCTION',
        riskScoreThreshold: 75,
        slackChannel: '#changeguard-deployments',
      },
      security: {
        ssoEnabled: true,
        ssoProvider: 'OKTA',
        ssoEntrypoint: 'https://acme.okta.com/app/changeguard/sso/saml',
        sessionTimeoutMinutes: 60,
        mfaRequired: true,
        ipAllowlist: ['10.0.0.0/8', '192.168.1.0/24'],
      },
      environments: [
        { name: 'Production US-East', type: 'PRODUCTION', clusterUrl: 'https://k8s-prod-useast.acme.net', isProduction: true },
        { name: 'Staging US-East', type: 'STAGING', clusterUrl: 'https://k8s-stage-useast.acme.net', isProduction: false },
      ],
      notifications: {
        slackWebhookUrl: 'https://hooks.slack.com/services/T00/B00/X00DEMO',
        slackAlertChannel: '#changeguard-deployments',
        emailAlertsEnabled: true,
        notifyOnSev1: true,
        notifyOnSev2: true,
      },
      ai: {
        provider: 'ANTHROPIC',
        model: 'claude-3-5-sonnet',
        apiKeyConfigured: true,
        temperature: 0.2,
        maxTokens: 4096,
        riskCalibrationAutoTune: true,
      },
    };

    // Seed Integrations (Demo-only)
    this.integrations = [
      {
        id: 'int-github',
        name: 'GitHub',
        category: 'VCS',
        description: 'Pull request ingestion, semantic commit analysis, and PR safety status checks.',
        iconName: 'Github',
        status: 'CONNECTED',
        lastSyncAt: '2 minutes ago',
        connectedRepositoriesOrClusters: 14,
        config: { repository: 'acme/checkout-service', branch: 'main', webhookEnabled: true },
      },
      {
        id: 'int-gh-actions',
        name: 'GitHub Actions',
        category: 'CI_CD',
        description: 'Automated CI build verification, step artifact scanning, and release gates.',
        iconName: 'GitMerge',
        status: 'CONNECTED',
        lastSyncAt: '5 minutes ago',
        connectedRepositoriesOrClusters: 14,
        config: { endpoint: 'https://api.github.com/repos/acme/actions', webhookEnabled: true },
      },
      {
        id: 'int-k8s',
        name: 'Kubernetes',
        category: 'CONTAINER_ORCHESTRATION',
        description: 'Production cluster topology discovery, pod health inspection, and replica scaling.',
        iconName: 'Server',
        status: 'CONNECTED',
        lastSyncAt: 'Just now',
        connectedRepositoriesOrClusters: 4,
        config: { clusterName: 'prod-us-east-1-eks', namespace: 'production' },
      },
      {
        id: 'int-argo',
        name: 'Argo Rollouts',
        category: 'PROGRESSIVE_DELIVERY',
        description: 'Native Canary and Blue/Green progressive traffic management & autonomous rollback.',
        iconName: 'Cpu',
        status: 'CONNECTED',
        lastSyncAt: '1 minute ago',
        connectedRepositoriesOrClusters: 4,
        config: { endpoint: 'https://argo-rollouts.internal.acme.net', namespace: 'argo-rollouts' },
      },
      {
        id: 'int-slack',
        name: 'Slack',
        category: 'NOTIFICATIONS',
        description: 'Automated alerts for threshold breaches, policy approvals, and autonomous rollbacks.',
        iconName: 'MessageSquare',
        status: 'CONNECTED',
        lastSyncAt: 'Just now',
        connectedRepositoriesOrClusters: 1,
        config: { channel: '#changeguard-deployments' },
      },
    ];
  }

  public async isConnected(): Promise<boolean> {
    if (!this.checked) {
      try {
        const mongo = await connectMongo();
        if (mongo) {
          this.isMongoAvailable = true;
          if (!this.initializedMongoSeed && config.enableDemoSeed && !config.isTestRuntime) {
            await this.syncMongoSeed();
            this.initializedMongoSeed = true;
          }
        }
      } catch (err) {
        if (isStrictMongoRequired()) {
          throw err;
        }
        console.warn('[DB] MongoDB connection warning:', sanitizeMongoErrorMessage(err));
      }
      this.checked = true;
    }
    return true;
  }

  public isUsingMongo(): boolean {
    return isMongoConnected() || this.isMongoAvailable;
  }

  public isUsingPostgres(): boolean {
    return false;
  }

  private async syncMongoSeed(force = false): Promise<void> {
    if (!config.enableDemoSeed && !force) {
      return;
    }
    try {
      const changesCol = getChangesCollection();
      if (changesCol) {
        const count = await changesCol.countDocuments();
        if (count === 0) {
          console.log('[MongoDB] Populating demo dataset into collections...');
          if (this.changes.length > 0) await changesCol.insertMany(this.changes as any);
          const servCol = getServicesCollection();
          if (servCol && this.fullServices.length > 0) await servCol.insertMany(this.fullServices as any);
          const polCol = getPoliciesCollection();
          if (polCol && this.policies.length > 0) await polCol.insertMany(this.policies as any);
          const depCol = getDeploymentsCollection();
          if (depCol && this.deployments.length > 0) await depCol.insertMany(this.deployments as any);
          const incCol = getIncidentsCollection();
          if (incCol && this.incidents.length > 0) await incCol.insertMany(this.incidents as any);
          const auditCol = getAuditCollection();
          if (auditCol && this.auditEvents.length > 0) await auditCol.insertMany(this.auditEvents as any);
          const intCol = getIntegrationsCollection();
          if (intCol && this.integrations.length > 0) await intCol.insertMany(this.integrations as any);
          const setCol = getSettingsCollection();
          if (setCol && this.settings) await setCol.insertOne({ organization_id: 'org-acme-primary-01', settings: this.settings } as any);
          const userCol = getUsersCollection();
          if (userCol && this.users.length > 0) await userCol.insertMany(this.users as any);
          const keyCol = getApiKeysCollection();
          if (keyCol && this.apiKeys.length > 0) await keyCol.insertMany(this.apiKeys as any);
          console.log('[MongoDB] Demo collections populated successfully.');
        }
      }
    } catch (err) {
      console.warn('[MongoDB] Seed synchronization warning:', (err as Error).message);
    }
  }

  // User queries
  public async findUserByEmail(email: string): Promise<DbUser | null> {
    if (isMongoConnected()) {
      const col = getUsersCollection();
      if (col) {
        const user = await col.findOne({ email: { $regex: `^${email}$`, $options: 'i' }, is_active: true });
        return user ? cleanMongoDoc<DbUser>(user) : null;
      }
    }
    return this.users.find((u) => u.email.toLowerCase() === email.toLowerCase() && u.is_active) || null;
  }

  public async findUserById(id: string): Promise<DbUser | null> {
    if (isMongoConnected()) {
      const col = getUsersCollection();
      if (col) {
        const user = await col.findOne({ id, is_active: true });
        return user ? cleanMongoDoc<DbUser>(user) : null;
      }
    }
    return this.users.find((u) => u.id === id && u.is_active) || null;
  }

  public async listUsersByOrg(organizationId: string): Promise<DbUser[]> {
    if (isMongoConnected()) {
      const col = getUsersCollection();
      if (col) {
        const users = await col.find({ organization_id: organizationId }).toArray();
        return cleanMongoDocs<DbUser>(users);
      }
    }
    return this.users.filter((u) => u.organization_id === organizationId);
  }

  public async createUser(data: Omit<DbUser, 'id' | 'created_at' | 'updated_at'>): Promise<DbUser> {
    const now = new Date().toISOString();
    const newUser: DbUser = {
      ...data,
      id: `usr-${crypto.randomUUID()}`,
      created_at: now,
      updated_at: now,
    };
    if (isMongoConnected()) {
      try {
        await getUsersCollection()?.insertOne({ ...newUser } as any);
      } catch (err) {
        console.warn('[DB/Mongo] createUser error:', (err as Error).message);
      }
    }
    this.users.push(newUser);
    return newUser;
  }

  public async updateUser(id: string, updates: Partial<DbUser>): Promise<DbUser | null> {
    let existing: DbUser | null = this.users.find((u) => u.id === id) || null;
    if (!existing && isMongoConnected()) {
      const col = getUsersCollection();
      const doc = col ? await col.findOne({ id }) : null;
      if (doc) existing = cleanMongoDoc<DbUser>(doc);
    }
    if (!existing) return null;

    const updated: DbUser = {
      ...existing,
      ...updates,
      updated_at: new Date().toISOString(),
    };

    const userIndex = this.users.findIndex((u) => u.id === id);
    if (userIndex >= 0) {
      this.users[userIndex] = updated;
    } else {
      this.users.push(updated);
    }

    if (isMongoConnected()) {
      try {
        await getUsersCollection()?.updateOne({ id }, { $set: updated });
      } catch (err) {
        console.warn('[DB/Mongo] updateUser error:', (err as Error).message);
      }
    }
    return updated;
  }

  public async deleteUser(id: string): Promise<boolean> {
    const lenBefore = this.users.length;
    this.users = this.users.filter((u) => u.id !== id);
    let mongoDeleted = 0;
    if (isMongoConnected()) {
      try {
        const res = await getUsersCollection()?.deleteOne({ id });
        mongoDeleted = res?.deletedCount || 0;
      } catch (err) {
        console.warn('[DB/Mongo] deleteUser error:', (err as Error).message);
      }
    }
    return mongoDeleted > 0 || this.users.length < lenBefore;
  }

  // API Key queries
  public async listApiKeysByOrg(organizationId: string): Promise<DbApiKey[]> {
    if (isMongoConnected()) {
      const col = getApiKeysCollection();
      if (col) {
        const keys = await col.find({ organization_id: organizationId, revoked_at: null }).toArray();
        return cleanMongoDocs<DbApiKey>(keys);
      }
    }
    return this.apiKeys.filter((k) => k.organization_id === organizationId && !k.revoked_at);
  }

  public async findApiKeyByPrefix(keyPrefix: string): Promise<DbApiKey | null> {
    if (isMongoConnected()) {
      const col = getApiKeysCollection();
      if (col) {
        const key = await col.findOne({ key_prefix: keyPrefix, revoked_at: null });
        return key ? cleanMongoDoc<DbApiKey>(key) : null;
      }
    }
    return this.apiKeys.find((k) => k.key_prefix === keyPrefix && !k.revoked_at) || null;
  }

  public async createApiKey(data: Omit<DbApiKey, 'id' | 'created_at' | 'last_used_at' | 'revoked_at'>): Promise<DbApiKey> {
    const newKey: DbApiKey = {
      ...data,
      id: `key-${crypto.randomUUID()}`,
      last_used_at: null,
      revoked_at: null,
      created_at: new Date().toISOString(),
    };
    if (isMongoConnected()) {
      try {
        await getApiKeysCollection()?.insertOne({ ...newKey } as any);
      } catch (err) {
        console.warn('[DB/Mongo] createApiKey error:', (err as Error).message);
      }
    }
    this.apiKeys.push(newKey);
    return newKey;
  }

  public async revokeApiKey(id: string, organizationId: string): Promise<boolean> {
    const revokedAt = new Date().toISOString();
    const key = this.apiKeys.find((k) => k.id === id && k.organization_id === organizationId);
    if (key) {
      key.revoked_at = revokedAt;
    }
    if (isMongoConnected()) {
      try {
        const res = await getApiKeysCollection()?.updateOne(
          { id, organization_id: organizationId, revoked_at: null },
          { $set: { revoked_at: revokedAt } }
        );
        return (res?.matchedCount || 0) > 0 || Boolean(key);
      } catch (err) {
        console.warn('[DB/Mongo] revokeApiKey error:', (err as Error).message);
      }
    }
    return Boolean(key);
  }

  public async updateApiKeyLastUsed(id: string): Promise<void> {
    const now = new Date().toISOString();
    const key = this.apiKeys.find((k) => k.id === id);
    if (key) {
      key.last_used_at = now;
    }
    if (isMongoConnected()) {
      try {
        await getApiKeysCollection()?.updateOne({ id }, { $set: { last_used_at: now } });
      } catch (err) {
        console.warn('[DB/Mongo] updateApiKeyLastUsed error:', (err as Error).message);
      }
    }
  }

  public async getOrganization(id: string): Promise<DbOrganization | null> {
    return this.organizations.find((o) => o.id === id) || null;
  }

  // Changes queries
  public async listChanges(
    orgId: string,
    filters?: {
      status?: string;
      riskLevel?: string;
      repository?: string;
      environment?: string;
      page?: number;
      limit?: number;
    }
  ): Promise<{ data: DbChange[]; total: number }> {
    if (isMongoConnected()) {
      const col = getChangesCollection();
      if (col) {
        const query: any = { organization_id: orgId };
        if (filters?.status) query.status = filters.status;
        if (filters?.riskLevel) query['risk.level'] = filters.riskLevel;
        if (filters?.repository) query.repository = { $regex: filters.repository, $options: 'i' };
        if (filters?.environment) query.environment = filters.environment;

        const total = await col.countDocuments(query);
        const page = filters?.page || 1;
        const limit = filters?.limit || 20;
        const docs = await col
          .find(query)
          .sort({ number: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .toArray();

        return { data: cleanMongoDocs<DbChange>(docs), total };
      }
    }

    let items = this.changes.filter((c) => c.organization_id === orgId);

    if (filters?.status) {
      items = items.filter((c) => c.status === filters.status);
    }
    if (filters?.riskLevel) {
      items = items.filter((c) => c.risk.level === filters.riskLevel);
    }
    if (filters?.repository) {
      items = items.filter((c) => c.repository.toLowerCase().includes(filters.repository!.toLowerCase()));
    }
    if (filters?.environment) {
      items = items.filter((c) => c.environment === filters.environment);
    }

    const total = items.length;
    const page = filters?.page || 1;
    const limit = filters?.limit || 20;
    const paginated = items.slice((page - 1) * limit, page * limit);

    return { data: paginated, total };
  }

  public async getChangeById(id: string, orgId: string): Promise<DbChange | null> {
    if (isMongoConnected()) {
      const col = getChangesCollection();
      if (col) {
        const doc = await col.findOne({
          organization_id: orgId,
          $or: [{ id }, { id: `pr-${id}` }, { number: Number(id) || -1 }, { external_id: id }],
        });
        return doc ? cleanMongoDoc<DbChange>(doc) : null;
      }
    }
    return (
      this.changes.find(
        (c) =>
          c.organization_id === orgId &&
          (c.id === id || c.id === `pr-${id}` || c.number === Number(id) || c.external_id === id)
      ) || null
    );
  }

  public async createChange(data: Omit<DbChange, 'id' | 'createdAt' | 'updatedAt'>): Promise<DbChange> {
    const now = new Date().toISOString();
    const newChange: DbChange = {
      ...data,
      id: `pr-${data.number || crypto.randomUUID().slice(0, 8)}`,
      createdAt: now,
      updatedAt: now,
    };
    if (isMongoConnected()) {
      try {
        await getChangesCollection()?.insertOne({ ...newChange } as any);
      } catch (err) {
        console.warn('[DB/Mongo] createChange error:', (err as Error).message);
      }
    }
    this.changes.unshift(newChange);
    return newChange;
  }

  public async updateChangeStatus(id: string, status: DbChange['status'], orgId: string): Promise<DbChange | null> {
    const change = await this.getChangeById(id, orgId);
    if (!change) return null;
    change.status = status;
    change.updatedAt = new Date().toISOString();
    if (isMongoConnected()) {
      try {
        await getChangesCollection()?.updateOne(
          { organization_id: orgId, $or: [{ id }, { id: `pr-${id}` }, { number: Number(id) || -1 }] },
          { $set: { status, updatedAt: change.updatedAt } }
        );
      } catch (err) {
        console.warn('[DB/Mongo] updateChangeStatus error:', (err as Error).message);
      }
    }
    return change;
  }

  public async approveChange(
    id: string,
    approverId: string,
    orgId: string,
    isSecondApproval = false
  ): Promise<{ change: DbChange; isFullyApproved: boolean } | null> {
    const change = await this.getChangeById(id, orgId);
    if (!change) return null;

    const requiresTwoPerson = change.risk.score >= 90;

    if (requiresTwoPerson && !isSecondApproval) {
      change.status = 'AWAITING_SECOND_APPROVAL';
      change.policyRecommendation.approvedBy = approverId;
      change.policyRecommendation.approvedAt = new Date().toISOString();
      change.updatedAt = new Date().toISOString();
      if (isMongoConnected()) {
        try {
          await getChangesCollection()?.updateOne(
            { organization_id: orgId, $or: [{ id }, { id: `pr-${id}` }] },
            { $set: { status: change.status, policyRecommendation: change.policyRecommendation, updatedAt: change.updatedAt } }
          );
        } catch (err) {
          console.warn('[DB/Mongo] approveChange error:', (err as Error).message);
        }
      }
      return { change, isFullyApproved: false };
    }

    if (isSecondApproval) {
      change.status = 'APPROVED';
      change.policyRecommendation.secondApproverId = approverId;
      change.policyRecommendation.secondApprovedAt = new Date().toISOString();
      change.updatedAt = new Date().toISOString();
      if (isMongoConnected()) {
        try {
          await getChangesCollection()?.updateOne(
            { organization_id: orgId, $or: [{ id }, { id: `pr-${id}` }] },
            { $set: { status: change.status, policyRecommendation: change.policyRecommendation, updatedAt: change.updatedAt } }
          );
        } catch (err) {
          console.warn('[DB/Mongo] approveChange error:', (err as Error).message);
        }
      }
      return { change, isFullyApproved: true };
    }

    change.status = 'APPROVED';
    change.policyRecommendation.approvedBy = approverId;
    change.policyRecommendation.approvedAt = new Date().toISOString();
    change.updatedAt = new Date().toISOString();
    if (isMongoConnected()) {
      try {
        await getChangesCollection()?.updateOne(
          { organization_id: orgId, $or: [{ id }, { id: `pr-${id}` }] },
          { $set: { status: change.status, policyRecommendation: change.policyRecommendation, updatedAt: change.updatedAt } }
        );
      } catch (err) {
        console.warn('[DB/Mongo] approveChange error:', (err as Error).message);
      }
    }
    return { change, isFullyApproved: true };
  }

  public getServices(): Map<string, ServiceNode> {
    return this.services;
  }

  public getDependencies(): DependencyEdge[] {
    return this.dependencies;
  }

  public getHistory(): HistoricalRecord[] {
    return this.history;
  }

  // --- Policy Queries ---
  public async listPolicies(orgId: string): Promise<Policy[]> {
    if (isMongoConnected()) {
      const col = getPoliciesCollection();
      if (col) {
        const docs = await col.find({ organizationId: orgId }).toArray();
        return cleanMongoDocs<Policy>(docs);
      }
    }
    return this.policies.filter((p) => p.organizationId === orgId);
  }

  public async getPolicyById(id: string, orgId: string): Promise<Policy | null> {
    if (isMongoConnected()) {
      const col = getPoliciesCollection();
      if (col) {
        const doc = await col.findOne({ id, organizationId: orgId });
        return doc ? cleanMongoDoc<Policy>(doc) : null;
      }
    }
    return this.policies.find((p) => p.id === id && p.organizationId === orgId) || null;
  }

  public async createPolicy(
    data: Omit<Policy, 'id' | 'version' | 'rulesCount' | 'lastUpdatedAt'>,
    authorName: string
  ): Promise<Policy> {
    const newPolicy: Policy = {
      ...data,
      id: `pol-${crypto.randomUUID().slice(0, 8)}`,
      version: 1,
      rulesCount: data.rules.length,
      lastUpdatedAt: new Date().toISOString(),
      updatedBy: authorName,
    };
    if (isMongoConnected()) {
      try {
        await getPoliciesCollection()?.insertOne({ ...newPolicy } as any);
      } catch (err) {
        console.warn('[DB/Mongo] createPolicy error:', (err as Error).message);
      }
    }
    this.policies.push(newPolicy);
    return newPolicy;
  }

  public async updatePolicy(
    id: string,
    updates: Partial<Omit<Policy, 'id' | 'organizationId' | 'version'>>,
    authorName: string,
    orgId: string
  ): Promise<{ policy: Policy; previousVersion: PolicyVersion } | null> {
    const policy = await this.getPolicyById(id, orgId);
    if (!policy) return null;

    // Snapshot previous version
    const prevVersion: PolicyVersion = {
      id: `ver-${crypto.randomUUID().slice(0, 8)}`,
      policyId: policy.id,
      version: policy.version,
      snapshot: JSON.parse(JSON.stringify(policy)),
      createdAt: new Date().toISOString(),
      createdBy: policy.updatedBy,
    };
    this.policyVersions.push(prevVersion);

    // Apply updates and increment version
    const updated: Policy = {
      ...policy,
      ...updates,
      version: policy.version + 1,
      rulesCount: updates.rules ? updates.rules.length : policy.rules.length,
      lastUpdatedAt: new Date().toISOString(),
      updatedBy: authorName,
    };

    const index = this.policies.findIndex((p) => p.id === id && p.organizationId === orgId);
    if (index >= 0) {
      this.policies[index] = updated;
    } else {
      this.policies.push(updated);
    }

    if (isMongoConnected()) {
      try {
        await getPoliciesCollection()?.updateOne({ id, organizationId: orgId }, { $set: updated });
      } catch (err) {
        console.warn('[DB/Mongo] updatePolicy error:', (err as Error).message);
      }
    }

    return { policy: updated, previousVersion: prevVersion };
  }

  public async getPolicyVersions(policyId: string): Promise<PolicyVersion[]> {
    return this.policyVersions.filter((v) => v.policyId === policyId).sort((a, b) => b.version - a.version);
  }

  // --- Audit Queries ---
  public async appendAuditEvent(event: AuditEvent): Promise<void> {
    this.auditEvents.unshift(event);
    if (isMongoConnected()) {
      try {
        await getAuditCollection()?.insertOne({ ...event } as any);
      } catch (err) {
        console.warn('[DB/Mongo] appendAuditEvent error:', (err as Error).message);
      }
    }
  }

  public async listAuditEvents(
    orgId: string,
    filters: {
      action?: string;
      actor?: string;
      resourceType?: string;
      result?: string;
      page?: number;
      limit?: number;
    } = {}
  ): Promise<{ data: AuditEvent[]; total: number; page: number; limit: number }> {
    const page = filters.page || 1;
    const limit = filters.limit || 25;

    if (!orgId || !orgId.trim()) {
      return { data: [], total: 0, page, limit };
    }
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      try {
        const col = getAuditCollection()!;
        const query: Record<string, any> = {
          organizationId: normalizedOrgId,
        };
        if (filters.action) query.action = filters.action;
        if (filters.resourceType) query['resource.type'] = filters.resourceType;
        if (filters.result) query.result = filters.result;
        if (filters.actor) {
          query.$or = [
            { 'actor.name': { $regex: filters.actor, $options: 'i' } },
            { 'actor.email': { $regex: filters.actor, $options: 'i' } },
          ];
        }

        const total = await col.countDocuments(query);
        const docs = await col
          .find(query)
          .sort({ timestamp: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .toArray();
        return { data: cleanMongoDocs<AuditEvent>(docs), total, page, limit };
      } catch (err) {
        console.warn('[DB/Mongo] listAuditEvents error:', (err as Error).message);
      }
    }

    let items = this.auditEvents.filter(
      (e) => Boolean(e.organizationId) && e.organizationId === normalizedOrgId
    );
    if (filters.action) items = items.filter((e) => e.action === filters.action);
    if (filters.actor) {
      const q = filters.actor.toLowerCase();
      items = items.filter(
        (e) =>
          e.actor.name.toLowerCase().includes(q) ||
          (e.actor.email && e.actor.email.toLowerCase().includes(q))
      );
    }
    if (filters.resourceType) items = items.filter((e) => e.resource.type === filters.resourceType);
    if (filters.result) items = items.filter((e) => e.result === filters.result);

    const total = items.length;
    const start = (page - 1) * limit;
    return { data: items.slice(start, start + limit), total, page, limit };
  }

  public async exportAuditCsv(orgId: string): Promise<string> {
    const { data: events } = await this.listAuditEvents(orgId, { page: 1, limit: 10000 });
    const headers = ['"ID"', '"Timestamp"', '"Actor Name"', '"Actor Type"', '"Action"', '"Resource Type"', '"Resource Name"', '"Result"', '"Source"', '"Details"'];
    const rows = events.map((e) => [
      `"${e.id}"`,
      `"${e.timestamp}"`,
      `"${e.actor.name}"`,
      `"${e.actor.type}"`,
      `"${e.action}"`,
      `"${e.resource.type}"`,
      `"${e.resource.name.replace(/"/g, '""')}"`,
      `"${e.result}"`,
      `"${e.source}"`,
      `"${e.details.replace(/"/g, '""')}"`,
    ]);
    return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  }

  // --- Progressive Deployment Queries ---
  public async listDeployments(
    orgId: string,
    filters?: { environment?: string; status?: string; serviceId?: string }
  ): Promise<Deployment[]> {
    if (isMongoConnected()) {
      const col = getDeploymentsCollection();
      if (col) {
        const query: any = { organizationId: orgId };
        if (filters?.environment) query.environment = filters.environment;
        if (filters?.status) query.status = filters.status;
        if (filters?.serviceId) query.serviceId = filters.serviceId;
        const docs = await col.find(query).toArray();
        return cleanMongoDocs<Deployment>(docs);
      }
    }

    let list = this.deployments.filter((d) => d.organizationId === orgId);
    if (filters?.environment) {
      list = list.filter((d) => d.environment === filters.environment);
    }
    if (filters?.status) {
      list = list.filter((d) => d.status === filters.status);
    }
    if (filters?.serviceId) {
      list = list.filter((d) => d.serviceId === filters.serviceId);
    }
    return list;
  }

  public async getDeploymentById(id: string): Promise<Deployment | null> {
    if (isMongoConnected()) {
      const col = getDeploymentsCollection();
      if (col) {
        const doc = await col.findOne({ $or: [{ id }, { serviceId: id }] });
        return doc ? cleanMongoDoc<Deployment>(doc) : null;
      }
    }
    return this.deployments.find((d) => d.id === id || d.serviceId === id) || null;
  }

  public async createDeployment(
    data: Omit<Deployment, 'id' | 'startedAt' | 'updatedAt' | 'timeline' | 'telemetryHistory'>
  ): Promise<Deployment> {
    const now = new Date().toISOString();
    const id = `dep-${data.serviceName.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Math.floor(100 + Math.random() * 900)}`;
    const dep: Deployment = {
      ...data,
      id,
      startedAt: now,
      updatedAt: now,
      telemetryHistory: [],
      timeline: [
        {
          id: `tl-${Date.now()}`,
          timestamp: now,
          timeFormatted: 'Just now',
          title: `Rollout Initiated (${data.currentTrafficPercentage}% Traffic)`,
          description: `Rollout created for ${data.serviceName} ${data.version}.`,
          type: 'INFO',
          actor: data.changeAuthor || 'ChangeGuard System',
        },
      ],
    };
    if (isMongoConnected()) {
      try {
        await getDeploymentsCollection()?.insertOne({ ...dep } as any);
      } catch (err) {
        console.warn('[DB/Mongo] createDeployment error:', (err as Error).message);
      }
    }
    this.deployments.unshift(dep);
    return dep;
  }

  public async updateDeploymentState(
    id: string,
    targetStatus: DeploymentStatus,
    updates?: Partial<Deployment> & { expectedStatus?: DeploymentStatus }
  ): Promise<Deployment> {
    let dep = this.deployments.find((d) => d.id === id);
    if (!dep && isMongoConnected()) {
      const doc = await this.getDeploymentById(id);
      if (doc) dep = doc;
    }
    if (!dep) {
      const err = new Error(`Deployment ${id} not found`);
      (err as any).statusCode = 404;
      (err as any).code = 'NOT_FOUND';
      throw err;
    }

    // Optimistic concurrency check: if caller expected a specific status and it changed
    if (updates?.expectedStatus && dep.status !== updates.expectedStatus) {
      const err = new Error(`State conflict: deployment ${id} is in status ${dep.status}, expected ${updates.expectedStatus}`);
      (err as any).statusCode = 409;
      (err as any).code = 'STATE_CONFLICT';
      throw err;
    }

    // Concurrency guard: cannot rollback if already rolled back or rolling back
    if (targetStatus === 'ROLLING_BACK' || targetStatus === 'ROLLED_BACK') {
      if (dep.status === 'ROLLED_BACK') {
        const err = new Error(`Deployment ${id} has already been rolled back.`);
        (err as any).statusCode = 409;
        (err as any).code = 'STATE_CONFLICT';
        throw err;
      }
    }

    dep.status = targetStatus;
    dep.updatedAt = new Date().toISOString();
    if (updates) {
      const { expectedStatus, ...rest } = updates;
      Object.assign(dep, rest);
    }

    if (isMongoConnected()) {
      try {
        const { expectedStatus, ...rest } = updates || {};
        await getDeploymentsCollection()?.updateOne(
          { id },
          { $set: { status: targetStatus, updatedAt: dep.updatedAt, ...rest } }
        );
      } catch (err) {
        console.warn('[DB/Mongo] updateDeploymentState error:', (err as Error).message);
      }
    }

    return dep;
  }

  // --- Incident Queries ---
  public async listIncidents(orgId: string): Promise<Incident[]> {
    if (isMongoConnected()) {
      const col = getIncidentsCollection();
      if (col) {
        const docs = await col.find({ organizationId: orgId }).sort({ startedAt: -1 }).toArray();
        return cleanMongoDocs<Incident>(docs);
      }
    }
    return this.incidents.filter((inc) => inc.organizationId === orgId);
  }

  public async getIncidentById(id: string): Promise<Incident | null> {
    if (isMongoConnected()) {
      const col = getIncidentsCollection();
      if (col) {
        const doc = await col.findOne({ $or: [{ id }, { code: id }] });
        return doc ? cleanMongoDoc<Incident>(doc) : null;
      }
    }
    return this.incidents.find((inc) => inc.id === id || inc.code === id) || null;
  }

  public async createIncident(data: any): Promise<Incident> {
    const now = new Date().toISOString();
    const id = `inc-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
    const code = data.code || `INC-${Math.floor(100 + Math.random() * 900)}`;
    const orgId = data.organizationId || data.organization_id || '';

    const incident: Incident = {
      id,
      organizationId: orgId,
      code,
      title: data.title,
      severity: data.severity || 'SEV-2',
      status: data.status || 'TRIGGERED',
      startedAt: now,
      durationFormatted: 'Active (Just now)',
      affectedServices: data.affectedServices || [],
      relatedDeploymentId: data.relatedDeploymentId || data.related_deployment_id,
      relatedDeploymentVersion: data.relatedDeploymentVersion || '',
      relatedChangeId: data.relatedChangeId || data.related_change_id,
      relatedChangeTitle: data.relatedChangeTitle,
      rootCauseAnalysis: {
        summary: data.rca_summary || data.rootCauseAnalysis?.summary || data.title,
        triggerMechanism: data.rca_trigger || data.rootCauseAnalysis?.triggerMechanism || 'Telemetry threshold breach',
        failureContainedBy: data.rca_contained_by || data.rootCauseAnalysis?.failureContainedBy || 'ChangeGuard Autonomous Engine',
        preventativeRecommendation: data.rca_recommendation || data.rootCauseAnalysis?.preventativeRecommendation || 'Review and run remediation.',
      },
      metrics: {
        peakErrorRate: data.peak_error_rate || data.metrics?.peakErrorRate || 'N/A',
        peakP95Latency: data.peak_p95_latency || data.metrics?.peakP95Latency || 'N/A',
        impactedRequests: data.impacted_requests ?? data.metrics?.impactedRequests ?? 0,
        impactedUsers: data.impacted_users ?? data.metrics?.impactedUsers ?? 0,
      },
      timeline: [
        {
          id: `tl-inc-${Date.now()}`,
          timestamp: now,
          timeFormatted: 'Just now',
          title: `Incident Triggered: ${data.title}`,
          description: data.rca_summary || 'Autonomous circuit breaker intervened.',
          actor: 'ChangeGuard Autonomous Engine',
          isAutomatic: true,
          type: 'TRIGGER',
        },
      ],
      actionsTaken: data.actionsTaken || ['Incident recorded'],
    };

    if (isMongoConnected()) {
      try {
        await getIncidentsCollection()?.insertOne({ ...incident } as any);
      } catch (err) {
        console.warn('[DB/Mongo] createIncident error:', (err as Error).message);
      }
    }
    this.incidents.unshift(incident);
    return incident;
  }

  public async updateIncidentStatus(id: string, status: IncidentStatus, comment?: string): Promise<Incident> {
    let inc = this.incidents.find((i) => i.id === id || i.code === id);
    if (!inc && isMongoConnected()) {
      const doc = await this.getIncidentById(id);
      if (doc) inc = doc;
    }
    if (!inc) {
      const err = new Error(`Incident ${id} not found`);
      (err as any).statusCode = 404;
      (err as any).code = 'NOT_FOUND';
      throw err;
    }

    inc.status = status;
    const now = new Date().toISOString();
    if (status === 'RESOLVED') {
      inc.resolvedAt = now;
      const startMs = Date.parse(inc.startedAt);
      const endMs = Date.parse(now);
      const mins = !Number.isNaN(startMs) && endMs >= startMs ? Math.max(1, Math.round((endMs - startMs) / 60000)) : 0;
      inc.durationFormatted = mins > 0 ? `Resolved (${mins}m)` : 'Resolved';
    }

    inc.timeline.unshift({
      id: `tl-inc-${Date.now()}`,
      timestamp: now,
      timeFormatted: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      title: `Incident status updated to ${status}`,
      description: comment || `Status transition executed: ${status}`,
      actor: 'Operator / SRE',
      isAutomatic: false,
      type: status === 'RESOLVED' ? 'RESOLVE' : 'ACTION',
    });

    if (isMongoConnected()) {
      try {
        await getIncidentsCollection()?.updateOne(
          { $or: [{ id }, { code: id }] },
          { $set: { status, resolvedAt: inc.resolvedAt, durationFormatted: inc.durationFormatted, timeline: inc.timeline } }
        );
      } catch (err) {
        console.warn('[DB/Mongo] updateIncidentStatus error:', (err as Error).message);
      }
    }

    return inc;
  }

  public async updateIncidentRca(id: string, rca: Partial<Incident['rootCauseAnalysis']>): Promise<Incident> {
    let inc = this.incidents.find((i) => i.id === id || i.code === id);
    if (!inc && isMongoConnected()) {
      const doc = await this.getIncidentById(id);
      if (doc) inc = doc;
    }
    if (!inc) {
      const err = new Error(`Incident ${id} not found`);
      (err as any).statusCode = 404;
      (err as any).code = 'NOT_FOUND';
      throw err;
    }

    Object.assign(inc.rootCauseAnalysis, rca);

    if (isMongoConnected()) {
      try {
        await getIncidentsCollection()?.updateOne(
          { $or: [{ id }, { code: id }] },
          { $set: { rootCauseAnalysis: inc.rootCauseAnalysis } }
        );
      } catch (err) {
        console.warn('[DB/Mongo] updateIncidentRca error:', (err as Error).message);
      }
    }

    return inc;
  }

  // --- Service Catalog & Topology Queries ---
  public async listServices(
    orgId: string,
    filters?: { tier?: string; health?: string; environment?: string }
  ): Promise<Service[]> {
    if (isMongoConnected()) {
      const col = getServicesCollection();
      if (col) {
        const query: any = { organizationId: orgId };
        if (filters?.tier) query.tier = filters.tier;
        if (filters?.health) query.health = filters.health;
        if (filters?.environment) query.environment = filters.environment;
        const docs = await col.find(query).toArray();
        return cleanMongoDocs<Service>(docs);
      }
    }

    let list = this.fullServices.filter((s) => s.organizationId === orgId);
    if (filters?.tier) {
      list = list.filter((s) => s.tier === filters.tier);
    }
    if (filters?.health) {
      list = list.filter((s) => s.health === filters.health);
    }
    if (filters?.environment) {
      list = list.filter((s) => s.environment === filters.environment);
    }
    return list;
  }

  public async getServiceById(id: string): Promise<Service | null> {
    if (isMongoConnected()) {
      const col = getServicesCollection();
      if (col) {
        const doc = await col.findOne({
          $or: [{ id }, { slug: id }, { name: { $regex: `^${id}$`, $options: 'i' } }],
        });
        return doc ? cleanMongoDoc<Service>(doc) : null;
      }
    }
    return (
      this.fullServices.find(
        (s) => s.id === id || s.slug === id || s.name.toLowerCase() === id.toLowerCase()
      ) || null
    );
  }

  public async upsertService(service: Service): Promise<Service> {
    const idx = this.fullServices.findIndex((s) => s.id === service.id);
    if (idx >= 0) {
      this.fullServices[idx] = service;
    } else {
      this.fullServices.push(service);
    }

    if (isMongoConnected()) {
      try {
        await getServicesCollection()?.replaceOne({ id: service.id }, service as any, { upsert: true });
      } catch (err) {
        console.warn('[DB/Mongo] upsertService error:', (err as Error).message);
      }
    }

    return service;
  }

  public async getImpactGraph(orgId: string, serviceId?: string): Promise<ImpactGraphResponse> {
    const services = await this.listServices(orgId);
    const nodesMap = new Map<string, ImpactGraphNode>();
    const edges: ImpactGraphEdge[] = [];

    for (const s of services) {
      nodesMap.set(s.id, {
        id: s.id,
        name: s.name,
        type: 'SERVICE',
        tier: s.tier,
        health: s.health,
        currentErrorRate: `${s.telemetry.errorRate}%`,
        blastRadiusScore: s.riskScore,
        environment: s.environment,
        ...(s.owner?.team ? { ownerTeam: s.owner.team } : {}),
      });

      for (const dep of s.dependencies || []) {
        if (!nodesMap.has(dep.id)) {
          nodesMap.set(dep.id, {
            id: dep.id,
            name: dep.name,
            type: dep.type,
            tier: dep.type === 'DATABASE' ? 'TIER_1' : 'TIER_2',
            health: dep.health === 'DOWN' ? 'CRITICAL' : dep.health,
            currentErrorRate: 'N/A',
            blastRadiusScore: dep.type === 'DATABASE' ? 90 : 50,
            environment: s.environment,
          });
        }

        edges.push({
          id: `edge-${s.id}-${dep.id}`,
          source: s.id,
          target: dep.id,
          type: dep.type,
          protocol: dep.protocol,
        });
      }
    }

    let allNodes = Array.from(nodesMap.values());
    let allEdges = edges;

    if (serviceId) {
      const targetService = services.find((s) => s.id === serviceId || s.slug === serviceId);
      if (targetService) {
        const relevantIds = new Set<string>([targetService.id]);
        (targetService.dependencies || []).forEach((d: any) => relevantIds.add(d.id));
        (targetService.dependents || []).forEach((d: any) => relevantIds.add(d.id));

        allNodes = allNodes.filter((n) => relevantIds.has(n.id));
        allEdges = allEdges.filter((e) => relevantIds.has(e.source) && relevantIds.has(e.target));
      } else {
        allNodes = [];
        allEdges = [];
      }
    }

    const totalServices = allNodes.filter((n) => n.type === 'SERVICE').length;
    const tier1Services = allNodes.filter((n) => n.tier === 'TIER_1').length;
    const criticalDatabases = allNodes.filter((n) => n.type === 'DATABASE').length;
    const healthyCount = allNodes.filter((n) => n.health === 'HEALTHY').length;
    const healthyPercentage = allNodes.length ? Math.round((healthyCount / allNodes.length) * 100) : 0;

    return {
      nodes: allNodes,
      edges: allEdges,
      metrics: {
        totalServices,
        tier1Services,
        criticalDatabases,
        healthyPercentage,
      },
    };
  }

  // --- Append-Only Forensic Audit Immutability Guards (PRD Section 14.5) ---
  public async updateAuditEvent(): Promise<never> {
    const err = new Error('Audit log is append-only. Modification of audit events is strictly prohibited.');
    (err as any).statusCode = 403;
    (err as any).code = 'PERMISSION_DENIED';
    throw err;
  }

  public async deleteAuditEvent(): Promise<never> {
    const err = new Error('Audit log is append-only. Deletion of audit events is strictly prohibited.');
    (err as any).statusCode = 403;
    (err as any).code = 'PERMISSION_DENIED';
    throw err;
  }

  // --- Settings Queries & Mutation ---
  public async getSettings(orgId: string): Promise<OrgSettings> {
    if (isMongoConnected()) {
      const col = getSettingsCollection();
      if (col) {
        const doc = await col.findOne({ organization_id: orgId });
        if (doc && doc.settings) return doc.settings;
        return createNeutralSettings();
      }
    }
    return JSON.parse(JSON.stringify(this.settings));
  }

  public async updateSettings(
    orgId: string,
    section: keyof OrgSettings,
    data: any
  ): Promise<OrgSettings> {
    const current = await this.getSettings(orgId);
    if (!(section in current)) {
      const err = new Error(`Unknown settings section: ${String(section)}`);
      (err as any).statusCode = 400;
      throw err;
    }

    if (section === 'environments' && Array.isArray(data)) {
      current.environments = data;
    } else if (section !== 'environments') {
      Object.assign(current[section], data);
    }

    this.settings = JSON.parse(JSON.stringify(current));

    if (isMongoConnected()) {
      try {
        await getSettingsCollection()?.updateOne(
          { organization_id: orgId },
          { $set: { organization_id: orgId, settings: current } },
          { upsert: true }
        );
      } catch (err) {
        console.warn('[DB/Mongo] updateSettings error:', (err as Error).message);
      }
    }

    return current;
  }

  // --- Integrations Queries & Mutation ---
  public async listIntegrations(orgId: string): Promise<IntegrationRecord[]> {
    if (isMongoConnected()) {
      const col = getIntegrationsCollection();
      if (col) {
        const docs = await col
          .find({ $or: [{ organizationId: orgId }, { organization_id: orgId }] } as any)
          .toArray();
        return cleanMongoDocs<IntegrationRecord>(docs);
      }
    }
    return [...this.integrations];
  }

  public async getIntegrationById(id: string): Promise<IntegrationRecord | null> {
    if (isMongoConnected()) {
      const col = getIntegrationsCollection();
      if (col) {
        const doc = await col.findOne({ id });
        return doc ? cleanMongoDoc<IntegrationRecord>(doc) : null;
      }
    }
    return this.integrations.find((i) => i.id === id) || null;
  }

  public async updateIntegration(
    id: string,
    updates: Partial<IntegrationRecord>
  ): Promise<IntegrationRecord> {
    let int: IntegrationRecord | null = this.integrations.find((i) => i.id === id) || null;
    if (!int && isMongoConnected()) {
      int = await this.getIntegrationById(id);
    }
    if (!int) {
      const err = new Error(`Integration ${id} not found`);
      (err as any).statusCode = 404;
      throw err;
    }
    Object.assign(int, updates, { lastSyncAt: new Date().toISOString() });

    if (isMongoConnected()) {
      try {
        await getIntegrationsCollection()?.updateOne({ id }, { $set: int });
      } catch (err) {
        console.warn('[DB/Mongo] updateIntegration error:', (err as Error).message);
      }
    }

    return { ...int };
  }

  // --- DORA & Calibration Analytics Queries ---
  public async getDoraMetrics(orgId: string, periodDays = 30): Promise<DoraMetrics> {
    const safePeriodDays = Math.max(periodDays, 1);
    const cutoffMs = Date.now() - safePeriodDays * 24 * 60 * 60 * 1000;

    const allDeployments = await this.listDeployments(orgId);
    const deployments = allDeployments.filter((d) => {
      const parsed = Date.parse(d.startedAt);
      return Number.isNaN(parsed) || parsed >= cutoffMs;
    });

    const total = deployments.length;
    const failedOrRollback = deployments.filter(
      (d) => d.status === 'ROLLED_BACK' || d.status === 'FAILED' || d.status === 'ABORTED'
    ).length;

    const cfr = total > 0 ? parseFloat(((failedOrRollback / total) * 100).toFixed(1)) : 0;
    const frequency = total > 0 ? parseFloat((total / safePeriodDays).toFixed(2)) : 0;

    const { data: changes } = await this.listChanges(orgId, { page: 1, limit: 1000 });
    const leadTimeSamples = changes
      .map((c) => {
        const start = Date.parse(c.createdAt);
        const end = Date.parse(c.updatedAt);
        if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
        return (end - start) / (1000 * 60 * 60);
      })
      .filter((v): v is number => v !== null);
    const leadTime = leadTimeSamples.length > 0
      ? parseFloat((leadTimeSamples.reduce((a, b) => a + b, 0) / leadTimeSamples.length).toFixed(2))
      : 0;

    const incidents = await this.listIncidents(orgId);
    const mttrSamples = incidents
      .map((inc) => {
        if (!inc.resolvedAt) return null;
        const start = Date.parse(inc.startedAt);
        const end = Date.parse(inc.resolvedAt);
        if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
        return (end - start) / (1000 * 60);
      })
      .filter((v): v is number => v !== null);
    const mttr = mttrSamples.length > 0
      ? parseFloat((mttrSamples.reduce((a, b) => a + b, 0) / mttrSamples.length).toFixed(1))
      : 0;

    let rating: DoraMetrics['rating'] = 'ELITE';
    if (total > 0) {
      if (cfr > 15) rating = 'LOW';
      else if (cfr > 10) rating = 'MEDIUM';
      else if (cfr > 5) rating = 'HIGH';
    }

    return {
      deploymentFrequencyPerDay: frequency,
      leadTimeForChangesHours: leadTime,
      changeFailureRatePercentage: cfr,
      meanTimeToRecoveryMinutes: mttr,
      rating,
      periodDays: safePeriodDays,
    };
  }

  public async getRiskCalibration(orgId: string): Promise<RiskCalibrationPoint[]> {
    const [{ data: changes }, deployments, incidents] = await Promise.all([
      this.listChanges(orgId, { page: 1, limit: 1000 }),
      this.listDeployments(orgId),
      this.listIncidents(orgId),
    ]);

    return changes.map((c) => {
      const linkedDeployments = deployments.filter((d) => d.changeId === c.id);
      const linkedIncidents = incidents.filter((i) => i.relatedChangeId === c.id);

      let outcome: RiskCalibrationPoint['actualOutcome'] = 'CLEAN';
      if (linkedDeployments.some((d) => d.status === 'ROLLED_BACK' || d.status === 'ABORTED')) {
        outcome = 'ROLLBACK';
      } else if (linkedIncidents.length > 0 || linkedDeployments.some((d) => d.status === 'FAILED')) {
        outcome = 'INCIDENT';
      } else if (
        c.status === 'POLICY_BLOCKED' ||
        c.status === 'REJECTED' ||
        linkedDeployments.some((d) => d.status === 'PAUSED')
      ) {
        outcome = 'WARNING';
      }

      return {
        changeId: c.id,
        changeTitle: c.title,
        predictedRiskScore: c.risk.score,
        actualOutcome: outcome,
        serviceName: c.repository.split('/')[1] || c.repository,
        calibratedAt: c.updatedAt,
      };
    });
  }
}

export const db = new Database();