import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../config/env.js';
import {
  connectMongo,
  isMongoConnected,
  isStrictMongoRequired,
  sanitizeMongoErrorMessage,
  getMongoDb,
  getMongoClient,
  getAuditCollection,
  getUsersCollection,
  getInvitationsCollection,
  getIncidentsCollection,
  getDeploymentsCollection,
  getServicesCollection,
  getPoliciesCollection,
  getChangesCollection,
  getIntegrationsCollection,
  getDependencyDiscoveriesCollection,
  getSettingsCollection,
  getApiKeysCollection,
  getWebhookDeliveriesCollection,
  getGitHubRepositoriesCollection,
  getPolicyVersionsCollection,
  getPolicyEvaluationsCollection,
} from './mongo.js';
import { ServiceNode, DependencyEdge } from '../services/blastRadius.js';
import { HistoricalRecord } from '../services/historicalSimilarity.js';
import { AppError } from '../errors/AppError.js';
import { ErrorCodes } from '../errors/error-codes.js';
import {
  Policy,
  PolicyRule,
  PolicyVersion,
  PolicyEvaluationRecord,
  PolicyDecision,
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
  GitHubRepositoryMapping,
  WebhookDeliveryRecord,
} from '../types/shared.js';
import {
  DependencyDiscoveryListFilters,
  DependencyDiscoveryRecord,
  DependencyDiscoveryStatusCounts,
  DependencyEvidence,
  ReviewStatus,
} from '../modules/dependency-discovery/dependency-discovery.types.js';

function cleanMongoDoc<T>(doc: any): T {
  if (!doc) return doc;
  const { _id, ...clean } = doc;
  return clean as T;
}

function cleanMongoDocs<T>(docs: any[]): T[] {
  return docs.map((d) => cleanMongoDoc<T>(d));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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
export interface DbInvitation {
  id: string;
  organization_id: string;
  name: string;
  email: string;
  role: DbUser['role'];
  token_hash: string;
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
  expires_at: string;
  invited_by: string;
  accepted_at?: string;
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
  policyEvaluation?: {
    decision: PolicyDecision;
    reason: string;
    evaluatedAt: string;
    requiredApprovals: number;
    policyEvaluations: Array<{
      policyId: string;
      policyName: string;
      policyVersion: number;
      enforcementMode: 'ENFORCING' | 'DRY_RUN';
      decision: PolicyDecision;
      reason: string;
      triggeredRulesCount: number;
    }>;
  };
  externalUrl?: string;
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
  public invitations: DbInvitation[] = [];
  public apiKeys: DbApiKey[] = [];
  public changes: DbChange[] = [];
  public services: Map<string, ServiceNode> = new Map();
  public dependencies: DependencyEdge[] = [];
  public dependencyDiscoveries: DependencyDiscoveryRecord[] = [];
  public history: HistoricalRecord[] = [];
  public policies: Policy[] = [];
  public policyVersions: PolicyVersion[] = [];
  public auditEvents: AuditEvent[] = [];
  public deployments: Deployment[] = [];
  public incidents: Incident[] = [];
  public fullServices: Service[] = [];
  public settings!: OrgSettings;
  private orgSettings: Map<string, OrgSettings> = new Map();
  public integrations: IntegrationRecord[] = [];
  public webhookDeliveries: WebhookDeliveryRecord[] = [];
  public githubRepositories: GitHubRepositoryMapping[] = [];
  public policyEvaluations: PolicyEvaluationRecord[] = [];

  constructor() {
    this.initNeutralDefaults();
    if (config.enableDemoSeed || config.isTestRuntime) {
      this.initDefaultSeed();
    }
  }

  public initNeutralDefaults(): void {
    this.organizations = [];
    this.users = [];
    this.invitations = [];
    this.apiKeys = [];
    this.changes = [];
    this.services = new Map();
    this.dependencies = [];
    this.dependencyDiscoveries = [];
    this.history = [];
    this.policies = [];
    this.policyVersions = [];
    this.auditEvents = [];
    this.deployments = [];
    this.incidents = [];
    this.fullServices = [];
    this.settings = createNeutralSettings();
    this.orgSettings.clear();
    this.integrations = [];
    this.webhookDeliveries = [];
    this.githubRepositories = [];
    this.policyEvaluations = [];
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
    this.orgSettings.set(orgId, JSON.parse(JSON.stringify(this.settings)));

    // Seed Integrations (Demo-only)
    this.integrations = [
      {
        id: 'int-github',
        organizationId: orgId,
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
        organizationId: orgId,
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
        organizationId: orgId,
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
        organizationId: orgId,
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
        organizationId: orgId,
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
    return isMongoConnected();
  }

  public isUsingPostgres(): boolean {
    return false;
  }

  private async syncMongoSeed(force = false): Promise<void> {
    if (!config.enableDemoSeed && !force) {
      return;
    }
    if (this.users.length === 0 && this.organizations.length === 0) {
      this.initDefaultSeed();
    }
    try {
      const changesCol = getChangesCollection();
      const servCol = getServicesCollection();
      const polCol = getPoliciesCollection();
      const depCol = getDeploymentsCollection();
      const incCol = getIncidentsCollection();
      const auditCol = getAuditCollection();
      const intCol = getIntegrationsCollection();
      const setCol = getSettingsCollection();
      const userCol = getUsersCollection();
      const keyCol = getApiKeysCollection();

      if (changesCol && ((await changesCol.countDocuments({ organization_id: 'org-acme-primary-01' })) === 0 || force)) {
        for (const item of this.changes) {
          await changesCol.replaceOne({ id: item.id } as any, item as any, { upsert: true });
        }
      }
      if (servCol && ((await servCol.countDocuments({ organizationId: 'org-acme-primary-01' })) === 0 || force)) {
        for (const item of this.fullServices) {
          await servCol.replaceOne({ id: item.id } as any, item as any, { upsert: true });
        }
      }
      if (polCol && ((await polCol.countDocuments({ organizationId: 'org-acme-primary-01' })) === 0 || force)) {
        for (const item of this.policies) {
          await polCol.replaceOne({ id: item.id } as any, item as any, { upsert: true });
        }
      }
      if (depCol && ((await depCol.countDocuments({ organizationId: 'org-acme-primary-01' })) === 0 || force)) {
        for (const item of this.deployments) {
          await depCol.replaceOne({ id: item.id } as any, item as any, { upsert: true });
        }
      }
      if (incCol && (await incCol.countDocuments({ organizationId: 'org-acme-primary-01' })) === 0) {
        for (const item of this.incidents) {
          await incCol.replaceOne({ id: item.id } as any, item as any, { upsert: true });
        }
      }
      if (auditCol && (await auditCol.countDocuments({ organizationId: 'org-acme-primary-01' })) === 0) {
        for (const item of this.auditEvents) {
          await auditCol.replaceOne({ id: item.id } as any, item as any, { upsert: true });
        }
      }
      if (intCol && (await intCol.countDocuments({ organizationId: 'org-acme-primary-01' })) === 0) {
        for (const item of this.integrations) {
          await intCol.replaceOne({ id: item.id } as any, item as any, { upsert: true });
        }
      }
      if (setCol && this.settings && (await setCol.countDocuments({ organization_id: 'org-acme-primary-01' })) === 0) {
        await setCol.replaceOne(
          { organization_id: 'org-acme-primary-01' } as any,
          { organization_id: 'org-acme-primary-01', settings: this.settings } as any,
          { upsert: true }
        );
      }
      if (userCol) {
        const demoUsers = this.users.filter((u) => u.organization_id === 'org-acme-primary-01');
        for (const u of demoUsers) {
          const normalizedEmail = u.email.trim().toLowerCase();
          const existing = await userCol.findOne({
            $or: [
              { id: u.id },
              { email: { $regex: `^${escapeRegex(normalizedEmail)}$`, $options: 'i' } },
            ],
          });
          if (!existing) {
            await userCol.insertOne({ ...u, email: normalizedEmail } as any);
          } else if (force) {
            const { id: _ignored, ...rest } = u;
            await userCol.updateOne(
              { id: existing.id } as any,
              { $set: { ...rest, email: normalizedEmail } }
            );
          }
        }
      }
      if (keyCol && (await keyCol.countDocuments({ organization_id: 'org-acme-primary-01' })) === 0) {
        for (const k of this.apiKeys) {
          await keyCol.replaceOne({ id: k.id } as any, k as any, { upsert: true });
        }
      }
    } catch (err) {
      console.warn('[MongoDB] Seed synchronization warning:', (err as Error).message);
    }
  }

  // User queries
  public async findUserByEmail(email: string, includeInactive = false): Promise<DbUser | null> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return null;
    if (isMongoConnected()) {
      const col = getUsersCollection();
      if (col) {
        const query: Record<string, any> = {
          email: { $regex: `^${escapeRegex(normalized)}$`, $options: 'i' },
        };
        if (!includeInactive) {
          query.is_active = true;
        }
        const user = await col.findOne(query);
        return user ? cleanMongoDoc<DbUser>(user) : null;
      }
    }
    return (
      this.users.find(
        (u) => u.email.trim().toLowerCase() === normalized && (includeInactive || u.is_active)
      ) || null
    );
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
    if (!organizationId || !organizationId.trim()) return [];
    const normalizedOrgId = organizationId.trim();
    if (isMongoConnected()) {
      const col = getUsersCollection();
      if (col) {
        const users = await col.find({ organization_id: normalizedOrgId }).toArray();
        return cleanMongoDocs<DbUser>(users);
      }
    }
    return this.users.filter((u) => u.organization_id === normalizedOrgId);
  }

  public async createUser(data: Omit<DbUser, 'id' | 'created_at' | 'updated_at'>): Promise<DbUser> {
    const normalizedEmail = data.email.trim().toLowerCase();
    if (!normalizedEmail) {
      throw AppError.badRequest('Email is required to create user');
    }

    const existingInMemory = this.users.find(
      (u) => u.email.trim().toLowerCase() === normalizedEmail
    );
    if (existingInMemory && !isMongoConnected()) {
      throw AppError.conflict(`An account with email ${normalizedEmail} already exists`);
    }

    const now = new Date().toISOString();
    const newUser: DbUser = {
      ...data,
      email: normalizedEmail,
      id: `usr-${crypto.randomUUID()}`,
      created_at: now,
      updated_at: now,
    };
    if (isMongoConnected()) {
      const col = getUsersCollection();
      if (col) {
        try {
          await col.insertOne({ ...newUser } as any);
        } catch (err: any) {
          if (err?.code === 11000) {
            throw AppError.conflict(`An account with email ${normalizedEmail} already exists`);
          }
          throw err;
        }
      }
    }
    this.users.push(newUser);
    return newUser;
  }

  public async createInvitation(
    data: Omit<DbInvitation, 'id' | 'created_at' | 'updated_at'>
  ): Promise<DbInvitation> {
    const now = new Date().toISOString();

    const invitation: DbInvitation = {
      ...data,
      id: `inv-${crypto.randomUUID()}`,
      created_at: now,
      updated_at: now,
    };

    if (isMongoConnected()) {
      const collection = getInvitationsCollection();

      if (!collection) {
        throw new Error('Invitation collection is unavailable');
      }

      // Do not silently fall back to memory if MongoDB is connected
      // but the invitation insert fails.
      await collection.insertOne(invitation as any);
    }

    this.invitations.push(invitation);
    return invitation;
  }

  public async findInvitationByTokenHash(tokenHash: string): Promise<DbInvitation | null> {
    if (!tokenHash) return null;
    if (isMongoConnected()) {
      const collection = getInvitationsCollection();
      if (!collection) {
        throw new Error('Invitation collection is unavailable');
      }
      const doc = await collection.findOne({ token_hash: tokenHash });
      return doc ? cleanMongoDoc<DbInvitation>(doc) : null;
    }
    const found = this.invitations.find((inv) => inv.token_hash === tokenHash);
    return found ? { ...found } : null;
  }

  public async findInvitationById(id: string): Promise<DbInvitation | null> {
    if (!id) return null;
    if (isMongoConnected()) {
      const collection = getInvitationsCollection();
      if (!collection) {
        throw new Error('Invitation collection is unavailable');
      }
      const doc = await collection.findOne({ id });
      return doc ? cleanMongoDoc<DbInvitation>(doc) : null;
    }
    const found = this.invitations.find((inv) => inv.id === id);
    return found ? { ...found } : null;
  }

  public async listInvitationsByOrg(organizationId: string): Promise<DbInvitation[]> {
    if (!organizationId || !organizationId.trim()) return [];
    const normalizedOrgId = organizationId.trim();
    if (isMongoConnected()) {
      const collection = getInvitationsCollection();
      if (!collection) {
        throw new Error('Invitation collection is unavailable');
      }
      const docs = await collection
        .find({ organization_id: normalizedOrgId })
        .sort({ created_at: -1 })
        .toArray();
      return cleanMongoDocs<DbInvitation>(docs);
    }
    return this.invitations
      .filter((inv) => inv.organization_id === normalizedOrgId)
      .slice()
      .reverse()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((inv) => ({ ...inv }));
  }

  public async updateInvitationRole(
    id: string,
    role: DbUser['role'],
    organizationId: string
  ): Promise<DbInvitation | null> {
    if (!id || !organizationId?.trim()) return null;
    const normalizedOrgId = organizationId.trim();
    const now = new Date().toISOString();

    if (isMongoConnected()) {
      const collection = getInvitationsCollection();
      if (!collection) {
        throw new Error('Invitation collection is unavailable');
      }
      const updatedDoc = await collection.findOneAndUpdate(
        { id, organization_id: normalizedOrgId, status: 'PENDING' },
        { $set: { role, updated_at: now } },
        { returnDocument: 'after' }
      );
      if (!updatedDoc) return null;
      const cleaned = cleanMongoDoc<DbInvitation>(updatedDoc);
      const memIdx = this.invitations.findIndex((inv) => inv.id === id);
      if (memIdx >= 0) {
        this.invitations[memIdx] = cleaned;
      }
      return cleaned;
    }

    const idx = this.invitations.findIndex(
      (inv) => inv.id === id && inv.organization_id === normalizedOrgId && inv.status === 'PENDING'
    );
    if (idx < 0) return null;
    this.invitations[idx] = {
      ...this.invitations[idx],
      role,
      updated_at: now,
    };
    return { ...this.invitations[idx] };
  }

  public async updateInvitationStatus(
    id: string,
    status: DbInvitation['status']
  ): Promise<DbInvitation | null> {
    const now = new Date().toISOString();
    const updates: Partial<DbInvitation> = {
      status,
      updated_at: now,
      ...(status === 'ACCEPTED' ? { accepted_at: now } : {}),
    };

    if (isMongoConnected()) {
      const collection = getInvitationsCollection();
      if (!collection) {
        throw new Error('Invitation collection is unavailable');
      }
      const updatedDoc = await collection.findOneAndUpdate(
        { id },
        { $set: updates },
        { returnDocument: 'after' }
      );
      if (!updatedDoc) return null;
      const cleaned = cleanMongoDoc<DbInvitation>(updatedDoc);
      const memIdx = this.invitations.findIndex((inv) => inv.id === id);
      if (memIdx >= 0) {
        this.invitations[memIdx] = cleaned;
      }
      return cleaned;
    }

    const idx = this.invitations.findIndex((inv) => inv.id === id);
    if (idx < 0) return null;
    this.invitations[idx] = {
      ...this.invitations[idx],
      ...updates,
    };
    return { ...this.invitations[idx] };
  }

  public async revokePendingInvitations(organizationId: string, email: string): Promise<number> {
    const normalizedOrgId = organizationId.trim();
    const normalizedEmail = email.trim().toLowerCase();
    const now = new Date().toISOString();
    let count = 0;

    if (isMongoConnected()) {
      const collection = getInvitationsCollection();
      if (!collection) {
        throw new Error('Invitation collection is unavailable');
      }
      const res = await collection.updateMany(
        {
          organization_id: normalizedOrgId,
          email: { $regex: `^${escapeRegex(normalizedEmail)}$`, $options: 'i' },
          status: { $in: ['PENDING', 'EXPIRED'] },
        },
        {
          $set: {
            status: 'REVOKED',
            updated_at: now,
          },
        }
      );
      count = res.modifiedCount || 0;
    }

    for (let i = 0; i < this.invitations.length; i++) {
      const inv = this.invitations[i];
      if (
        inv.organization_id === normalizedOrgId &&
        inv.email.toLowerCase() === normalizedEmail &&
        (inv.status === 'PENDING' || inv.status === 'EXPIRED')
      ) {
        this.invitations[i] = {
          ...inv,
          status: 'REVOKED',
          updated_at: now,
        };
        if (!isMongoConnected()) {
          count++;
        }
      }
    }

    return count;
  }

  public async acceptInvitationAtomically(
    tokenHash: string,
    passwordHash: string
  ): Promise<{ invitation: DbInvitation; user: DbUser }> {
    const now = new Date().toISOString();

    if (isMongoConnected()) {
      const client = getMongoClient();
      const invCol = getInvitationsCollection();
      const userCol = getUsersCollection();
      if (!client || !invCol || !userCol) {
        throw new Error('MongoDB collections unavailable for invitation acceptance');
      }

      let supportsTransactions = false;
      try {
        const hello = await getMongoDb()?.admin().command({ hello: 1 });
        supportsTransactions = Boolean(hello?.setName || hello?.msg === 'isdbgrid');
      } catch {
        supportsTransactions = false;
      }

      const executeAccept = async (session?: any): Promise<{ invitation: DbInvitation; user: DbUser }> => {
        const claimedDoc = await invCol.findOneAndUpdate(
          { token_hash: tokenHash, status: 'PENDING' },
          { $set: { status: 'ACCEPTED', accepted_at: now, updated_at: now } },
          { returnDocument: 'after', ...(session ? { session } : {}) }
        );

        if (!claimedDoc) {
          const existingInv = await invCol.findOne(
            { token_hash: tokenHash },
            session ? { session } : undefined
          );
          if (!existingInv) {
            throw new AppError(404, ErrorCodes.INVALID_INVITATION, 'Invalid invitation token');
          }
          if (existingInv.status === 'ACCEPTED') {
            throw new AppError(
              409,
              ErrorCodes.INVITATION_ALREADY_ACCEPTED,
              'This invitation has already been accepted'
            );
          }
          if (existingInv.status === 'REVOKED') {
            throw new AppError(410, ErrorCodes.INVITATION_REVOKED, 'This invitation has been revoked');
          }
          if (existingInv.status === 'EXPIRED') {
            throw new AppError(410, ErrorCodes.INVITATION_EXPIRED, 'This invitation has expired');
          }
          throw new AppError(409, ErrorCodes.STATE_CONFLICT, 'Invitation is no longer usable');
        }

        const invitation = cleanMongoDoc<DbInvitation>(claimedDoc);

        if (new Date(invitation.expires_at).getTime() <= Date.now()) {
          if (!session) {
            await invCol.updateOne(
              { id: invitation.id },
              { $set: { status: 'EXPIRED', updated_at: now }, $unset: { accepted_at: '' } }
            );
          }
          throw new AppError(410, ErrorCodes.INVITATION_EXPIRED, 'This invitation has expired');
        }

        const normalizedEmail = invitation.email.trim().toLowerCase();
        const existingUserDoc = await userCol.findOne(
          { email: { $regex: `^${escapeRegex(normalizedEmail)}$`, $options: 'i' } },
          session ? { session } : undefined
        );
        const existingUser = existingUserDoc ? cleanMongoDoc<DbUser>(existingUserDoc) : null;

        if (existingUser && existingUser.is_active) {
          if (!session) {
            await invCol.updateOne(
              { id: invitation.id },
              { $set: { status: 'PENDING', updated_at: now }, $unset: { accepted_at: '' } }
            );
          }
          throw AppError.conflict(`An active account with email ${normalizedEmail} already exists`);
        }

        if (existingUser && !existingUser.is_active && existingUser.organization_id !== invitation.organization_id) {
          if (!session) {
            await invCol.updateOne(
              { id: invitation.id },
              { $set: { status: 'PENDING', updated_at: now }, $unset: { accepted_at: '' } }
            );
          }
          throw AppError.conflict(`Email ${normalizedEmail} is already associated with another organization`);
        }

        let finalUser: DbUser;
        try {
          if (existingUser && !existingUser.is_active) {
            const updatedUserDoc = await userCol.findOneAndUpdate(
              { id: existingUser.id, organization_id: invitation.organization_id },
              {
                $set: {
                  name: invitation.name,
                  role: invitation.role,
                  password_hash: passwordHash,
                  is_active: true,
                  updated_at: now,
                },
              },
              { returnDocument: 'after', ...(session ? { session } : {}) }
            );
            if (!updatedUserDoc) {
              throw new Error('Failed to activate user account');
            }
            finalUser = cleanMongoDoc<DbUser>(updatedUserDoc);
          } else {
            finalUser = {
              id: `usr-${crypto.randomUUID()}`,
              organization_id: invitation.organization_id,
              name: invitation.name,
              email: normalizedEmail,
              password_hash: passwordHash,
              role: invitation.role,
              is_active: true,
              sso_subject: null,
              created_at: now,
              updated_at: now,
            };
            await userCol.insertOne({ ...finalUser } as any, session ? { session } : undefined);
          }
        } catch (err) {
          if (!session) {
            await invCol
              .updateOne(
                { id: invitation.id },
                { $set: { status: 'PENDING', updated_at: now }, $unset: { accepted_at: '' } }
              )
              .catch(() => { });
          }
          throw err;
        }

        return { invitation, user: finalUser };
      };

      let result: { invitation: DbInvitation; user: DbUser };
      if (supportsTransactions) {
        const session = client.startSession();
        try {
          let txResult: { invitation: DbInvitation; user: DbUser } | undefined;
          await session.withTransaction(async () => {
            txResult = await executeAccept(session);
          });
          if (!txResult) {
            throw new Error('Invitation acceptance transaction produced no result');
          }
          result = txResult;
        } catch (err: any) {
          if (err instanceof AppError && err.code === ErrorCodes.INVITATION_EXPIRED) {
            await invCol
              .updateOne({ token_hash: tokenHash, status: 'PENDING' }, { $set: { status: 'EXPIRED', updated_at: now } })
              .catch(() => { });
          }
          throw err;
        } finally {
          await session.endSession();
        }
      } else {
        result = await executeAccept();
      }

      // Sync in-memory caches
      const invIdx = this.invitations.findIndex((i) => i.id === result.invitation.id);
      if (invIdx >= 0) {
        this.invitations[invIdx] = result.invitation;
      } else {
        this.invitations.push(result.invitation);
      }

      const usrIdx = this.users.findIndex((u) => u.id === result.user.id);
      if (usrIdx >= 0) {
        this.users[usrIdx] = result.user;
      } else {
        this.users.push(result.user);
      }

      return result;
    }

    // In-memory resilient store (synchronous check-and-flip before returning)
    const invIdx = this.invitations.findIndex((inv) => inv.token_hash === tokenHash);
    if (invIdx < 0) {
      throw new AppError(404, ErrorCodes.INVALID_INVITATION, 'Invalid invitation token');
    }

    const inv = this.invitations[invIdx];
    if (inv.status === 'ACCEPTED') {
      throw new AppError(
        409,
        ErrorCodes.INVITATION_ALREADY_ACCEPTED,
        'This invitation has already been accepted'
      );
    }
    if (inv.status === 'REVOKED') {
      throw new AppError(410, ErrorCodes.INVITATION_REVOKED, 'This invitation has been revoked');
    }
    if (inv.status === 'EXPIRED' || new Date(inv.expires_at).getTime() <= Date.now()) {
      this.invitations[invIdx] = { ...inv, status: 'EXPIRED', updated_at: now };
      throw new AppError(410, ErrorCodes.INVITATION_EXPIRED, 'This invitation has expired');
    }

    const normalizedEmail = inv.email.trim().toLowerCase();
    const existingUserIdx = this.users.findIndex((u) => u.email.toLowerCase() === normalizedEmail);
    const existingUser = existingUserIdx >= 0 ? this.users[existingUserIdx] : null;

    if (existingUser && existingUser.is_active) {
      throw AppError.conflict(`An active account with email ${normalizedEmail} already exists`);
    }
    if (existingUser && !existingUser.is_active && existingUser.organization_id !== inv.organization_id) {
      throw AppError.conflict(`Email ${normalizedEmail} is already associated with another organization`);
    }

    // Atomically mark accepted before user creation/activation
    const acceptedInvitation: DbInvitation = {
      ...inv,
      status: 'ACCEPTED',
      accepted_at: now,
      updated_at: now,
    };
    this.invitations[invIdx] = acceptedInvitation;

    let finalUser: DbUser;
    if (existingUser && !existingUser.is_active) {
      finalUser = {
        ...existingUser,
        name: inv.name,
        role: inv.role,
        password_hash: passwordHash,
        is_active: true,
        updated_at: now,
      };
      this.users[existingUserIdx] = finalUser;
    } else {
      finalUser = {
        id: `usr-${crypto.randomUUID()}`,
        organization_id: inv.organization_id,
        name: inv.name,
        email: normalizedEmail,
        password_hash: passwordHash,
        role: inv.role,
        is_active: true,
        sso_subject: null,
        created_at: now,
        updated_at: now,
      };
      this.users.push(finalUser);
    }

    return {
      invitation: { ...acceptedInvitation },
      user: { ...finalUser },
    };
  }

  public async updateUser(id: string, updates: Partial<DbUser>, orgId?: string): Promise<DbUser | null> {
    if (orgId !== undefined && !orgId.trim()) return null;
    const normalizedOrgId = orgId?.trim();

    let existing: DbUser | null =
      this.users.find((u) => u.id === id && (!normalizedOrgId || u.organization_id === normalizedOrgId)) || null;
    if (!existing && isMongoConnected()) {
      const col = getUsersCollection();
      const doc = col
        ? await col.findOne(normalizedOrgId ? { id, organization_id: normalizedOrgId } : { id })
        : null;
      if (doc) existing = cleanMongoDoc<DbUser>(doc);
    }
    if (!existing) return null;
    if (normalizedOrgId && existing.organization_id !== normalizedOrgId) return null;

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
        await getUsersCollection()?.updateOne(
          normalizedOrgId ? { id, organization_id: normalizedOrgId } : { id },
          { $set: updated }
        );
      } catch (err) {
        console.warn('[DB/Mongo] updateUser error:', (err as Error).message);
      }
    }
    return updated;
  }

  public async deleteUser(id: string, orgId?: string): Promise<boolean> {
    if (orgId !== undefined && !orgId.trim()) return false;
    const normalizedOrgId = orgId?.trim();

    const lenBefore = this.users.length;
    this.users = this.users.filter(
      (u) => !(u.id === id && (!normalizedOrgId || u.organization_id === normalizedOrgId))
    );
    let mongoDeleted = 0;
    if (isMongoConnected()) {
      try {
        const res = await getUsersCollection()?.deleteOne(
          normalizedOrgId ? { id, organization_id: normalizedOrgId } : { id }
        );
        mongoDeleted = res?.deletedCount || 0;
      } catch (err) {
        console.warn('[DB/Mongo] deleteUser error:', (err as Error).message);
      }
    }
    return mongoDeleted > 0 || this.users.length < lenBefore;
  }

  // API Key queries
  public async listApiKeysByOrg(organizationId: string): Promise<DbApiKey[]> {
    if (!organizationId || !organizationId.trim()) return [];
    const normalizedOrgId = organizationId.trim();
    if (isMongoConnected()) {
      const col = getApiKeysCollection();
      if (col) {
        const keys = await col.find({ organization_id: normalizedOrgId, revoked_at: null }).toArray();
        return cleanMongoDocs<DbApiKey>(keys);
      }
    }
    return this.apiKeys.filter((k) => k.organization_id === normalizedOrgId && !k.revoked_at);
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
    if (!orgId || !orgId.trim()) {
      return { data: [], total: 0 };
    }
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getChangesCollection();
      if (col) {
        const query: any = { organization_id: normalizedOrgId };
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

    let items = this.changes.filter((c) => c.organization_id === normalizedOrgId);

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
    if (!orgId || !orgId.trim()) return null;
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getChangesCollection();
      if (col) {
        const doc = await col.findOne({
          organization_id: normalizedOrgId,
          $or: [{ id }, { id: `pr-${id}` }, { number: Number(id) || -1 }, { external_id: id }],
        });
        return doc ? cleanMongoDoc<DbChange>(doc) : null;
      }
    }
    return (
      this.changes.find(
        (c) =>
          c.organization_id === normalizedOrgId &&
          (c.id === id || c.id === `pr-${id}` || c.number === Number(id) || c.external_id === id)
      ) || null
    );
  }

  public async createChange(data: Omit<DbChange, 'id' | 'createdAt' | 'updatedAt'>): Promise<DbChange> {
    const now = new Date().toISOString();
    const repoHash = crypto
      .createHash('sha1')
      .update(`${data.organization_id}:${data.repository.toLowerCase()}:${data.number}`)
      .digest('hex')
      .slice(0, 6);
    const newChange: DbChange = {
      ...data,
      id: data.number ? `pr-${data.number}-${repoHash}` : `pr-${crypto.randomUUID().slice(0, 8)}`,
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

  public async findChangeByRepoAndNumber(
    orgId: string,
    repository: string,
    prNumber: number
  ): Promise<DbChange | null> {
    if (!orgId || !orgId.trim()) return null;
    const normalizedOrgId = orgId.trim();
    const escapedRepo = repository.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    if (isMongoConnected()) {
      const col = getChangesCollection();
      if (col) {
        const doc = await col.findOne({
          organization_id: normalizedOrgId,
          number: prNumber,
          repository: { $regex: `^${escapedRepo}$`, $options: 'i' },
        });
        return doc ? cleanMongoDoc<DbChange>(doc) : null;
      }
    }

    return (
      this.changes.find(
        (c) =>
          c.organization_id === normalizedOrgId &&
          c.number === prNumber &&
          c.repository.toLowerCase() === repository.trim().toLowerCase()
      ) || null
    );
  }

  public async upsertChangeByRepoAndNumber(
    orgId: string,
    repository: string,
    prNumber: number,
    data: Omit<DbChange, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<{ change: DbChange; isUpdate: boolean }> {
    const existing = await this.findChangeByRepoAndNumber(orgId, repository, prNumber);
    if (!existing) {
      const created = await this.createChange(data);
      return { change: created, isUpdate: false };
    }

    const updated: DbChange = {
      ...existing,
      ...data,
      id: existing.id,
      organization_id: orgId,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };

    const idx = this.changes.findIndex((c) => c.id === existing.id && c.organization_id === orgId);
    if (idx >= 0) {
      this.changes[idx] = updated;
    } else {
      this.changes.unshift(updated);
    }

    if (isMongoConnected()) {
      try {
        await getChangesCollection()?.updateOne(
          { id: existing.id, organization_id: orgId },
          { $set: updated }
        );
      } catch (err) {
        console.warn('[DB/Mongo] upsertChangeByRepoAndNumber error:', (err as Error).message);
      }
    }

    return { change: updated, isUpdate: true };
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
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getPoliciesCollection();
      if (col) {
        const docs = await col.find({ organizationId: normalizedOrgId }).toArray();
        return cleanMongoDocs<Policy>(docs);
      }
    }
    return this.policies.filter((p) => p.organizationId === normalizedOrgId);
  }

  public async getPolicyById(id: string, orgId: string): Promise<Policy | null> {
    if (!orgId || !orgId.trim()) return null;
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getPoliciesCollection();
      if (col) {
        const doc = await col.findOne({ id, organizationId: normalizedOrgId });
        return doc ? cleanMongoDoc<Policy>(doc) : null;
      }
    }
    return this.policies.find((p) => p.id === id && p.organizationId === normalizedOrgId) || null;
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
    const initialVersion: PolicyVersion = {
      id: `ver-${crypto.randomUUID().slice(0, 8)}`,
      organizationId: data.organizationId,
      policyId: newPolicy.id,
      version: 1,
      snapshot: JSON.parse(JSON.stringify(newPolicy)),
      createdAt: newPolicy.lastUpdatedAt,
      createdBy: authorName,
    };
    this.policyVersions.push(initialVersion);

    if (isMongoConnected()) {
      try {
        await getPoliciesCollection()?.insertOne({ ...newPolicy } as any);
        await getPolicyVersionsCollection()?.insertOne({ ...initialVersion } as any);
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
      organizationId: orgId,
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
        await getPolicyVersionsCollection()?.insertOne({ ...prevVersion } as any);
        await getPoliciesCollection()?.updateOne({ id, organizationId: orgId }, { $set: updated });
      } catch (err) {
        console.warn('[DB/Mongo] updatePolicy error:', (err as Error).message);
      }
    }

    return { policy: updated, previousVersion: prevVersion };
  }

  public async getPolicyVersions(policyId: string, orgId?: string): Promise<PolicyVersion[]> {
    if (orgId !== undefined) {
      const owned = await this.getPolicyById(policyId, orgId);
      if (!owned) return [];
    }
    if (isMongoConnected()) {
      const col = getPolicyVersionsCollection();
      if (col) {
        const query: Record<string, any> = { policyId };
        if (orgId) query.organizationId = orgId;
        const docs = await col.find(query).sort({ version: -1 }).toArray();
        return cleanMongoDocs<PolicyVersion>(docs);
      }
    }
    return this.policyVersions.filter((v) => v.policyId === policyId).sort((a, b) => b.version - a.version);
  }

  // --- Policy Evaluation & GitHub Webhook / Repository Persistence ---
  public async savePolicyEvaluation(record: PolicyEvaluationRecord): Promise<PolicyEvaluationRecord> {
    if (!record.organizationId || !record.organizationId.trim()) {
      throw new Error('PolicyEvaluationRecord requires a non-empty organizationId');
    }
    this.policyEvaluations.unshift(record);
    if (isMongoConnected()) {
      try {
        await getPolicyEvaluationsCollection()?.insertOne({ ...record } as any);
      } catch (err) {
        console.warn('[DB/Mongo] savePolicyEvaluation error:', (err as Error).message);
      }
    }
    return record;
  }

  public async listPolicyEvaluations(
    orgId: string,
    filters?: { changeId?: string; policyId?: string; deploymentId?: string }
  ): Promise<PolicyEvaluationRecord[]> {
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getPolicyEvaluationsCollection();
      if (col) {
        const query: Record<string, any> = { organizationId: normalizedOrgId };
        if (filters?.changeId) query.changeId = filters.changeId;
        if (filters?.policyId) query.policyId = filters.policyId;
        if (filters?.deploymentId) query.deploymentId = filters.deploymentId;
        const docs = await col.find(query).sort({ evaluatedAt: -1 }).toArray();
        return cleanMongoDocs<PolicyEvaluationRecord>(docs);
      }
    }

    return this.policyEvaluations
      .filter(
        (e) =>
          e.organizationId === normalizedOrgId &&
          (!filters?.changeId || e.changeId === filters.changeId) &&
          (!filters?.policyId || e.policyId === filters.policyId) &&
          (!filters?.deploymentId || e.deploymentId === filters.deploymentId)
      )
      .sort((a, b) => Date.parse(b.evaluatedAt) - Date.parse(a.evaluatedAt));
  }

  public async tryAcquireWebhookDelivery(
    record: Omit<WebhookDeliveryRecord, 'id'>
  ): Promise<{ acquired: boolean; existing?: WebhookDeliveryRecord }> {
    const fullRecord: WebhookDeliveryRecord = {
      ...record,
      id: `wh-${crypto.randomUUID().slice(0, 10)}`,
    };

    if (isMongoConnected()) {
      const col = getWebhookDeliveriesCollection();
      if (col) {
        try {
          await col.insertOne({ ...fullRecord } as any);
          return { acquired: true };
        } catch (err: any) {
          if (err?.code === 11000) {
            const existing = await col.findOne({ deliveryId: record.deliveryId });
            return {
              acquired: false,
              existing: existing ? cleanMongoDoc<WebhookDeliveryRecord>(existing) : undefined,
            };
          }
          throw err;
        }
      }
    }

    const existingMem = this.webhookDeliveries.find((d) => d.deliveryId === record.deliveryId);
    if (existingMem) {
      return { acquired: false, existing: existingMem };
    }
    this.webhookDeliveries.unshift(fullRecord);
    return { acquired: true };
  }

  public async updateWebhookDelivery(
    deliveryId: string,
    updates: Partial<WebhookDeliveryRecord>
  ): Promise<void> {
    if (!deliveryId || !deliveryId.trim()) return;
    const idx = this.webhookDeliveries.findIndex((d) => d.deliveryId === deliveryId);
    if (idx >= 0) {
      this.webhookDeliveries[idx] = { ...this.webhookDeliveries[idx], ...updates };
    }

    if (isMongoConnected()) {
      try {
        await getWebhookDeliveriesCollection()?.updateOne({ deliveryId }, { $set: updates });
      } catch (err) {
        console.warn('[DB/Mongo] updateWebhookDelivery error:', (err as Error).message);
      }
    }
  }

  public async listWebhookDeliveries(orgId: string, limit = 25): Promise<WebhookDeliveryRecord[]> {
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getWebhookDeliveriesCollection();
      if (col) {
        const docs = await col
          .find({ organizationId: normalizedOrgId })
          .sort({ receivedAt: -1 })
          .limit(limit)
          .toArray();
        return cleanMongoDocs<WebhookDeliveryRecord>(docs);
      }
    }

    return this.webhookDeliveries
      .filter((d) => d.organizationId === normalizedOrgId)
      .slice(0, limit);
  }

  public async upsertGitHubRepositoryMapping(
    mapping: Omit<GitHubRepositoryMapping, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<GitHubRepositoryMapping> {
    if (!mapping.organizationId || !mapping.organizationId.trim()) {
      throw new Error('GitHubRepositoryMapping requires a non-empty organizationId');
    }
    const normalizedOrgId = mapping.organizationId.trim();
    const normalizedFullName = mapping.fullName.trim().toLowerCase();
    const [ownerPart, namePart] = normalizedFullName.split('/');
    const now = new Date().toISOString();

    let existing: GitHubRepositoryMapping | null = null;
    if (isMongoConnected()) {
      const col = getGitHubRepositoriesCollection();
      if (col) {
        const doc = await col.findOne({ organizationId: normalizedOrgId, fullName: normalizedFullName });
        if (doc) existing = cleanMongoDoc<GitHubRepositoryMapping>(doc);
      }
    } else {
      existing =
        this.githubRepositories.find(
          (r) => r.organizationId === normalizedOrgId && r.fullName === normalizedFullName
        ) || null;
    }

    const record: GitHubRepositoryMapping = {
      ...mapping,
      id: existing?.id || `ghr-${crypto.randomUUID().slice(0, 8)}`,
      organizationId: normalizedOrgId,
      fullName: normalizedFullName,
      owner: mapping.owner || ownerPart || '',
      name: mapping.name || namePart || '',
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const idx = this.githubRepositories.findIndex(
      (r) => r.organizationId === normalizedOrgId && r.fullName === normalizedFullName
    );
    if (idx >= 0) {
      this.githubRepositories[idx] = record;
    } else {
      this.githubRepositories.unshift(record);
    }

    if (isMongoConnected()) {
      const col = getGitHubRepositoriesCollection();
      if (col) {
        await col.replaceOne(
          { organizationId: normalizedOrgId, fullName: normalizedFullName },
          record as any,
          { upsert: true }
        );
      }
    }

    return record;
  }

  public async listGitHubRepositoryMappings(orgId: string): Promise<GitHubRepositoryMapping[]> {
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getGitHubRepositoriesCollection();
      if (col) {
        const docs = await col.find({ organizationId: normalizedOrgId }).toArray();
        return cleanMongoDocs<GitHubRepositoryMapping>(docs);
      }
    }
    return this.githubRepositories.filter((r) => r.organizationId === normalizedOrgId);
  }

  public async findGitHubRepositoryMapping(
    fullName: string,
    orgId?: string
  ): Promise<GitHubRepositoryMapping | null> {
    const normalized = fullName.trim().toLowerCase();
    if (!normalized) return null;

    if (isMongoConnected()) {
      const col = getGitHubRepositoriesCollection();
      if (col) {
        const query = orgId
          ? { organizationId: orgId, fullName: normalized }
          : { fullName: normalized };
        const doc = await col.findOne(query);
        return doc ? cleanMongoDoc<GitHubRepositoryMapping>(doc) : null;
      }
    }
    return (
      this.githubRepositories.find(
        (r) => r.fullName === normalized && (!orgId || r.organizationId === orgId)
      ) || null
    );
  }

  public async findGitHubRepositoryByServiceId(
    orgId: string,
    serviceId: string
  ): Promise<GitHubRepositoryMapping | null> {
    const normalizedServiceId = serviceId.trim();
    if (!orgId || !normalizedServiceId) return null;

    if (isMongoConnected()) {
      const col = getGitHubRepositoriesCollection();
      if (col) {
        const doc = await col.findOne({
          organizationId: orgId,
          serviceId: normalizedServiceId,
        });
        return doc ? cleanMongoDoc<GitHubRepositoryMapping>(doc) : null;
      }
    }
    return (
      this.githubRepositories.find(
        (r) => r.organizationId === orgId && r.serviceId === normalizedServiceId
      ) || null
    );
  }

  public async buildBlastRadiusInputs(
    orgId: string,
    repository?: string
  ): Promise<{
    rootServiceId: string;
    services: Map<string, ServiceNode>;
    dependencies: DependencyEdge[];
    history: HistoricalRecord[];
    hasDependencyData: boolean;
  }> {
    if (!orgId || !orgId.trim()) {
      return {
        rootServiceId: '',
        services: new Map(),
        dependencies: [],
        history: [],
        hasDependencyData: false,
      };
    }

    const [orgServices, changesResult, incidents, repoMapping] = await Promise.all([
      this.listServices(orgId),
      this.listChanges(orgId, { page: 1, limit: 200 }),
      this.listIncidents(orgId),
      repository ? this.findGitHubRepositoryMapping(repository, orgId) : Promise.resolve(null),
    ]);

    const servicesMap = new Map<string, ServiceNode>();
    const dependencies: DependencyEdge[] = [];
    let rootServiceId = repoMapping?.serviceId || '';

    for (const svc of orgServices) {
      servicesMap.set(svc.id, {
        id: svc.id,
        name: svc.name,
        tier: svc.tier,
        health: svc.health === 'DEGRADED' ? 'WARNING' : svc.health,
        currentErrorRate: `${svc.telemetry?.errorRate ?? 0}%`,
      });

      if (
        !rootServiceId &&
        repository &&
        svc.repository &&
        svc.repository.trim().toLowerCase() === repository.trim().toLowerCase()
      ) {
        rootServiceId = svc.id;
      }

      for (const dep of svc.dependencies || []) {
        if (!servicesMap.has(dep.id)) {
          servicesMap.set(dep.id, {
            id: dep.id,
            name: dep.name,
            tier: dep.type === 'DATABASE' ? 'TIER_1' : 'TIER_2',
            health:
              dep.health === 'DOWN'
                ? 'CRITICAL'
                : dep.health === 'DEGRADED'
                  ? 'WARNING'
                  : dep.health,
            currentErrorRate: 'N/A',
          });
        }
        dependencies.push({
          sourceId: svc.id,
          targetId: dep.id,
          depType: dep.type,
        });
      }
    }

    const history: HistoricalRecord[] = changesResult.data
      .filter((c) => c.diffs && c.diffs.length > 0)
      .map((c) => {
        const linkedIncident = incidents.find((i) => i.relatedChangeId === c.id);
        let outcome: HistoricalRecord['outcome'] = 'SUCCESSFUL';
        if (linkedIncident) {
          outcome = 'INCIDENT';
        } else if (c.status === 'REJECTED' || c.status === 'POLICY_BLOCKED') {
          outcome = 'PAUSED';
        }
        return {
          id: c.id,
          prNumber: c.number,
          title: c.title,
          repository: c.repository,
          files: (c.diffs || []).map((d) => d.filename),
          outcome,
          date: c.createdAt,
          summary: c.risk?.summary || c.title,
        };
      });

    return {
      rootServiceId,
      services: servicesMap,
      dependencies,
      history,
      hasDependencyData: Boolean(rootServiceId && servicesMap.has(rootServiceId)),
    };
  }

  // --- Audit Queries ---
  public async appendAuditEvent(
    event: AuditEvent,
    options?: { throwOnError?: boolean }
  ): Promise<void> {
    this.auditEvents.unshift(event);
    if (isMongoConnected()) {
      const col = getAuditCollection();
      if (!col) {
        if (options?.throwOnError) {
          this.auditEvents = this.auditEvents.filter((item) => item.id !== event.id);
          throw new Error('Audit collection unavailable');
        }
        return;
      }
      try {
        await col.insertOne({ ...event } as any);
      } catch (err) {
        console.warn('[DB/Mongo] appendAuditEvent error:', (err as Error).message);
        if (options?.throwOnError) {
          this.auditEvents = this.auditEvents.filter((item) => item.id !== event.id);
          throw err;
        }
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
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getDeploymentsCollection();
      if (col) {
        const query: any = { organizationId: normalizedOrgId };
        if (filters?.environment) query.environment = filters.environment;
        if (filters?.status) query.status = filters.status;
        if (filters?.serviceId) query.serviceId = filters.serviceId;
        const docs = await col.find(query).toArray();
        return cleanMongoDocs<Deployment>(docs);
      }
    }

    let list = this.deployments.filter((d) => d.organizationId === normalizedOrgId);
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

  public async getDeploymentById(id: string, orgId?: string): Promise<Deployment | null> {
    if (orgId !== undefined && !orgId.trim()) return null;
    const normalizedOrgId = orgId?.trim();

    if (isMongoConnected()) {
      const col = getDeploymentsCollection();
      if (col) {
        const query: Record<string, any> = { $or: [{ id }, { serviceId: id }] };
        if (normalizedOrgId) {
          query.organizationId = normalizedOrgId;
        }
        const doc = await col.findOne(query);
        return doc ? cleanMongoDoc<Deployment>(doc) : null;
      }
    }
    return (
      this.deployments.find(
        (d) =>
          (d.id === id || d.serviceId === id) &&
          (!normalizedOrgId || d.organizationId === normalizedOrgId)
      ) || null
    );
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
    updates?: Partial<Deployment> & { expectedStatus?: DeploymentStatus },
    orgId?: string
  ): Promise<Deployment> {
    if (orgId !== undefined && !orgId.trim()) {
      const err = new Error(`Deployment ${id} not found`);
      (err as any).statusCode = 404;
      (err as any).code = 'NOT_FOUND';
      throw err;
    }
    const normalizedOrgId = orgId?.trim();

    let dep = this.deployments.find(
      (d) => d.id === id && (!normalizedOrgId || d.organizationId === normalizedOrgId)
    );
    if (!dep && isMongoConnected()) {
      const doc = await this.getDeploymentById(id, normalizedOrgId);
      if (doc && doc.id === id) dep = doc;
    }
    if (!dep || (normalizedOrgId && dep.organizationId !== normalizedOrgId)) {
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
          normalizedOrgId ? { id, organizationId: normalizedOrgId } : { id },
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
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getIncidentsCollection();
      if (col) {
        const docs = await col.find({ organizationId: normalizedOrgId }).sort({ startedAt: -1 }).toArray();
        return cleanMongoDocs<Incident>(docs);
      }
    }
    return this.incidents.filter((inc) => inc.organizationId === normalizedOrgId);
  }

  public async getIncidentById(id: string, orgId?: string): Promise<Incident | null> {
    if (orgId !== undefined && !orgId.trim()) return null;
    const normalizedOrgId = orgId?.trim();

    if (isMongoConnected()) {
      const col = getIncidentsCollection();
      if (col) {
        const query: Record<string, any> = { $or: [{ id }, { code: id }] };
        if (normalizedOrgId) {
          query.organizationId = normalizedOrgId;
        }
        const doc = await col.findOne(query);
        return doc ? cleanMongoDoc<Incident>(doc) : null;
      }
    }
    return (
      this.incidents.find(
        (inc) =>
          (inc.id === id || inc.code === id) &&
          (!normalizedOrgId || inc.organizationId === normalizedOrgId)
      ) || null
    );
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

  public async updateIncidentStatus(
    id: string,
    status: IncidentStatus,
    comment?: string,
    orgId?: string
  ): Promise<Incident> {
    if (orgId !== undefined && !orgId.trim()) {
      const err = new Error(`Incident ${id} not found`);
      (err as any).statusCode = 404;
      (err as any).code = 'NOT_FOUND';
      throw err;
    }
    const normalizedOrgId = orgId?.trim();

    let inc = this.incidents.find(
      (i) => (i.id === id || i.code === id) && (!normalizedOrgId || i.organizationId === normalizedOrgId)
    );
    if (!inc && isMongoConnected()) {
      const doc = await this.getIncidentById(id, normalizedOrgId);
      if (doc) inc = doc;
    }
    if (!inc || (normalizedOrgId && inc.organizationId !== normalizedOrgId)) {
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
        const filter: Record<string, any> = { $or: [{ id }, { code: id }] };
        if (normalizedOrgId) filter.organizationId = normalizedOrgId;
        await getIncidentsCollection()?.updateOne(
          filter,
          { $set: { status, resolvedAt: inc.resolvedAt, durationFormatted: inc.durationFormatted, timeline: inc.timeline } }
        );
      } catch (err) {
        console.warn('[DB/Mongo] updateIncidentStatus error:', (err as Error).message);
      }
    }

    return inc;
  }

  public async updateIncidentRca(
    id: string,
    rca: Partial<Incident['rootCauseAnalysis']>,
    orgId?: string
  ): Promise<Incident> {
    if (orgId !== undefined && !orgId.trim()) {
      const err = new Error(`Incident ${id} not found`);
      (err as any).statusCode = 404;
      (err as any).code = 'NOT_FOUND';
      throw err;
    }
    const normalizedOrgId = orgId?.trim();

    let inc = this.incidents.find(
      (i) => (i.id === id || i.code === id) && (!normalizedOrgId || i.organizationId === normalizedOrgId)
    );
    if (!inc && isMongoConnected()) {
      const doc = await this.getIncidentById(id, normalizedOrgId);
      if (doc) inc = doc;
    }
    if (!inc || (normalizedOrgId && inc.organizationId !== normalizedOrgId)) {
      const err = new Error(`Incident ${id} not found`);
      (err as any).statusCode = 404;
      (err as any).code = 'NOT_FOUND';
      throw err;
    }

    Object.assign(inc.rootCauseAnalysis, rca);

    if (isMongoConnected()) {
      try {
        const filter: Record<string, any> = { $or: [{ id }, { code: id }] };
        if (normalizedOrgId) filter.organizationId = normalizedOrgId;
        await getIncidentsCollection()?.updateOne(
          filter,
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
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getServicesCollection();
      if (col) {
        const query: any = { organizationId: normalizedOrgId };
        if (filters?.tier) query.tier = filters.tier;
        if (filters?.health) query.health = filters.health;
        if (filters?.environment) query.environment = filters.environment;
        const docs = await col.find(query).toArray();
        return cleanMongoDocs<Service>(docs);
      }
    }

    let list = this.fullServices.filter((s) => s.organizationId === normalizedOrgId);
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

  public async getServiceById(id: string, orgId?: string): Promise<Service | null> {
    if (orgId !== undefined && !orgId.trim()) return null;
    const normalizedOrgId = orgId?.trim();

    if (isMongoConnected()) {
      const col = getServicesCollection();
      if (col) {
        const query: Record<string, any> = {
          $or: [{ id }, { slug: id }, { name: { $regex: `^${id}$`, $options: 'i' } }],
        };
        if (normalizedOrgId) {
          query.organizationId = normalizedOrgId;
        }
        const doc = await col.findOne(query);
        return doc ? cleanMongoDoc<Service>(doc) : null;
      }
    }
    return (
      this.fullServices.find(
        (s) =>
          (!normalizedOrgId || s.organizationId === normalizedOrgId) &&
          (s.id === id || s.slug === id || s.name.toLowerCase() === id.toLowerCase())
      ) || null
    );
  }

  public async upsertService(service: Service): Promise<Service> {
    const idx = this.fullServices.findIndex(
      (s) =>
        s.id === service.id &&
        s.organizationId === service.organizationId
    );

    if (idx >= 0) {
      this.fullServices[idx] = service;
    } else {
      this.fullServices.push(service);
    }

    if (isMongoConnected()) {
      try {
        await getServicesCollection()?.replaceOne(
          {
            id: service.id,
            organizationId: service.organizationId,
          },
          service as any,
          { upsert: true }
        );
      } catch (err) {
        console.warn('[DB/Mongo] upsertService error:', (err as Error).message);
        throw err;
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
    if (!orgId || !orgId.trim()) {
      return createNeutralSettings();
    }
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getSettingsCollection();
      if (col) {
        const doc = await col.findOne({ organization_id: normalizedOrgId });
        if (doc && doc.settings) return doc.settings;
        return createNeutralSettings();
      }
    }

    const stored = this.orgSettings.get(normalizedOrgId);
    if (stored) {
      return JSON.parse(JSON.stringify(stored));
    }
    return createNeutralSettings();
  }

  public async updateSettings(
    orgId: string,
    section: keyof OrgSettings,
    data: any
  ): Promise<OrgSettings> {
    if (!orgId || !orgId.trim()) {
      const err = new Error('Organization ID is required to update settings');
      (err as any).statusCode = 400;
      throw err;
    }
    const normalizedOrgId = orgId.trim();
    const current = await this.getSettings(normalizedOrgId);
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

    this.orgSettings.set(normalizedOrgId, JSON.parse(JSON.stringify(current)));

    if (isMongoConnected()) {
      try {
        await getSettingsCollection()?.updateOne(
          { organization_id: normalizedOrgId },
          { $set: { organization_id: normalizedOrgId, settings: current } },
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
    if (!orgId || !orgId.trim()) return [];
    const normalizedOrgId = orgId.trim();

    if (isMongoConnected()) {
      const col = getIntegrationsCollection();
      if (col) {
        const docs = await col
          .find({ $or: [{ organizationId: normalizedOrgId }, { organization_id: normalizedOrgId }] } as any)
          .toArray();
        return cleanMongoDocs<IntegrationRecord>(docs);
      }
    }
    return this.integrations.filter(
      (i) => (i.organizationId || (i as any).organization_id) === normalizedOrgId
    );
  }

  public async listConnectedIntegrationsAllOrgs(): Promise<IntegrationRecord[]> {
    if (isMongoConnected()) {
      const col = getIntegrationsCollection();
      if (col) {
        const docs = await col.find({ status: 'CONNECTED' }).toArray();
        return cleanMongoDocs<IntegrationRecord>(docs);
      }
    }
    return this.integrations.filter((i) => i.status === 'CONNECTED');
  }

  public async getIntegrationById(id: string, orgId?: string): Promise<IntegrationRecord | null> {
    if (orgId !== undefined && !orgId.trim()) return null;
    const normalizedOrgId = orgId?.trim();

    if (isMongoConnected()) {
      const col = getIntegrationsCollection();
      if (col) {
        const query: Record<string, any> = normalizedOrgId
          ? { id, $or: [{ organizationId: normalizedOrgId }, { organization_id: normalizedOrgId }] }
          : { id };
        const doc = await col.findOne(query);
        return doc ? cleanMongoDoc<IntegrationRecord>(doc) : null;
      }
    }
    return (
      this.integrations.find(
        (i) =>
          i.id === id &&
          (!normalizedOrgId ||
            (i.organizationId || (i as any).organization_id) === normalizedOrgId)
      ) || null
    );
  }

  public async updateIntegration(
    id: string,
    updates: Partial<IntegrationRecord>,
    orgId?: string
  ): Promise<IntegrationRecord> {
    if (orgId !== undefined && !orgId.trim()) {
      const err = new Error(`Integration ${id} not found`);
      (err as any).statusCode = 404;
      throw err;
    }
    const normalizedOrgId = orgId?.trim();

    let int: IntegrationRecord | null =
      this.integrations.find(
        (i) =>
          i.id === id &&
          (!normalizedOrgId ||
            (i.organizationId || (i as any).organization_id) === normalizedOrgId)
      ) || null;
    if (!int && isMongoConnected()) {
      int = await this.getIntegrationById(id, normalizedOrgId);
    }
    if (!int && normalizedOrgId) {
      const catalogDefaults: Record<string, Omit<IntegrationRecord, 'id' | 'organizationId'>> = {
        'int-github': {
          name: 'GitHub',
          category: 'VCS',
          description: 'GitHub App pull request ingestion, diff retrieval, and webhook verification.',
          iconName: 'Github',
          status: 'DISCONNECTED',
          lastSyncAt: 'Never',
          connectedRepositoriesOrClusters: 0,
          config: {},
        },
        'int-prometheus': {
          name: 'Prometheus',
          category: 'OBSERVABILITY',
          description: 'PromQL canary error rate and P95 latency verification telemetry.',
          iconName: 'Activity',
          status: 'DISCONNECTED',
          lastSyncAt: 'Never',
          connectedRepositoriesOrClusters: 0,
          config: {},
        },
        'int-argo': {
          name: 'Argo Rollouts',
          category: 'PROGRESSIVE_DELIVERY',
          description: 'Kubernetes canary traffic progression and rollback controller.',
          iconName: 'Cpu',
          status: 'DISCONNECTED',
          lastSyncAt: 'Never',
          connectedRepositoriesOrClusters: 0,
          config: {},
        },
        'int-k8s': {
          name: 'Kubernetes',
          category: 'CONTAINER_ORCHESTRATION',
          description: 'Target cluster endpoint configuration for rollout orchestration.',
          iconName: 'Server',
          status: 'DISCONNECTED',
          lastSyncAt: 'Never',
          connectedRepositoriesOrClusters: 0,
          config: {},
        },
        'int-slack': {
          name: 'Slack',
          category: 'NOTIFICATIONS',
          description: 'Incident, policy block, and rollback alert notifications.',
          iconName: 'MessageSquare',
          status: 'DISCONNECTED',
          lastSyncAt: 'Never',
          connectedRepositoriesOrClusters: 0,
          config: {},
        },
      };

      const template = catalogDefaults[id];
      if (template) {
        int = {
          id,
          organizationId: normalizedOrgId,
          ...template,
          ...updates,
          config: { ...template.config, ...(updates.config || {}) },
          lastSyncAt: new Date().toISOString(),
        };
        this.integrations.push(int);
        if (isMongoConnected()) {
          try {
            await getIntegrationsCollection()?.replaceOne(
              { id, organizationId: normalizedOrgId } as any,
              int as any,
              { upsert: true }
            );
          } catch (err) {
            console.warn('[DB/Mongo] upsertIntegration error:', (err as Error).message);
          }
        }
        return { ...int };
      }
    }

    if (!int || (normalizedOrgId && (int.organizationId || (int as any).organization_id) !== normalizedOrgId)) {
      const err = new Error(`Integration ${id} not found`);
      (err as any).statusCode = 404;
      throw err;
    }
    const mergedConfig = updates.config ? { ...(int.config || {}), ...updates.config } : int.config;
    Object.assign(int, updates, { config: mergedConfig, lastSyncAt: new Date().toISOString() });

    if (isMongoConnected()) {
      try {
        const filter: Record<string, any> = normalizedOrgId
          ? { id, $or: [{ organizationId: normalizedOrgId }, { organization_id: normalizedOrgId }] }
          : { id };
        await getIntegrationsCollection()?.updateOne(filter, { $set: int });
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


  public async upsertDependencyDiscovery(
    record: DependencyDiscoveryRecord
  ): Promise<DependencyDiscoveryRecord> {
    const organizationId = record.organizationId?.trim();
    const fingerprint = record.fingerprint?.trim();
    const serviceId = record.serviceId?.trim();

    if (!organizationId || !fingerprint || !serviceId) {
      throw new Error(
        'organizationId, serviceId and fingerprint are required'
      );
    }

    const now = new Date().toISOString();

    const mergeEvidence = (
      existing: DependencyEvidence[],
      incoming: DependencyEvidence[]
    ): DependencyEvidence[] => {
      const merged = new Map<string, DependencyEvidence>();

      for (const item of [...existing, ...incoming]) {
        const key = JSON.stringify({
          evidenceType: item.evidenceType,
          sourceFile: item.sourceFile,
          observedValue: item.observedValue,
          classification: item.classification,
          details: item.details
            ? Object.fromEntries(
              Object.entries(item.details).sort(([a], [b]) =>
                a.localeCompare(b)
              )
            )
            : undefined,
        });

        merged.set(key, item);
      }

      return Array.from(merged.values());
    };

    if (isMongoConnected()) {
      const collection = getDependencyDiscoveriesCollection();

      if (!collection) {
        throw new Error('Dependency discovery collection unavailable');
      }

      const update = {
        $set: {
          serviceId,
          repositoryPath: record.repositoryPath,
          sourceFile: record.sourceFile,
          target: record.target,
          dependencyKind: record.dependencyKind,
          lastSeenAt: now,
        },
        $setOnInsert: {
          id: record.id,
          organizationId,
          fingerprint,
          reviewStatus: 'PENDING' as const,
          firstSeenAt: record.firstSeenAt || now,
        },
        $addToSet: {
          evidence: {
            $each: record.evidence || [],
          },
        },
      };

      try {
        await collection.updateOne(
          { organizationId, fingerprint },
          update,
          { upsert: true }
        );
      } catch (error) {
        // Another concurrent scan may have inserted this fingerprint first.
        const mongoError = error as { code?: number };

        if (mongoError.code !== 11000) {
          throw error;
        }

        await collection.updateOne(
          { organizationId, fingerprint },
          update,
          { upsert: false }
        );
      }

      const saved = await collection.findOne({
        organizationId,
        fingerprint,
      });

      if (!saved) {
        throw new Error('Dependency discovery record could not be retrieved after upsert');
      }

      return cleanMongoDoc<DependencyDiscoveryRecord>(saved);
    }

    const index = this.dependencyDiscoveries.findIndex(
      (item) =>
        item.organizationId === organizationId &&
        item.fingerprint === fingerprint
    );

    if (index >= 0) {
      const existing = this.dependencyDiscoveries[index];

      const updated: DependencyDiscoveryRecord = {
        ...record,
        id: existing.id,
        organizationId,
        fingerprint,
        evidence: mergeEvidence(
          existing.evidence || [],
          record.evidence || []
        ),
        reviewStatus: existing.reviewStatus,
        firstSeenAt: existing.firstSeenAt,
        lastSeenAt: now,
        reviewedAt: existing.reviewedAt,
        reviewedBy: existing.reviewedBy,
        reviewedByName: existing.reviewedByName,
        reviewedByEmail: existing.reviewedByEmail,
        reviewNote: existing.reviewNote,
      };

      this.dependencyDiscoveries[index] = updated;
      return updated;
    }

    const created: DependencyDiscoveryRecord = {
      ...record,
      organizationId,
      fingerprint,
      firstSeenAt: record.firstSeenAt || now,
      lastSeenAt: now,
    };

    this.dependencyDiscoveries.push(created);
    return created;
  }

  private buildDependencyDiscoveryBaseQuery(
    organizationId: string,
    filters?: Omit<DependencyDiscoveryListFilters, 'reviewStatus'>
  ): Record<string, any> {
    const query: Record<string, any> = { organizationId };

    if (filters?.serviceId?.trim()) {
      query.serviceId = filters.serviceId.trim();
    }
    if (filters?.dependencyKind) {
      query.dependencyKind = filters.dependencyKind;
    }
    if (filters?.search?.trim()) {
      const pattern = escapeRegex(filters.search.trim());
      query.$or = [
        { sourceFile: { $regex: pattern, $options: 'i' } },
        { target: { $regex: pattern, $options: 'i' } },
      ];
    }

    return query;
  }

  public async listDependencyDiscoveries(
    orgId: string,
    filters?: DependencyDiscoveryListFilters
  ): Promise<DependencyDiscoveryRecord[]> {
    if (!orgId?.trim()) return [];

    const organizationId = orgId.trim();
    const query = this.buildDependencyDiscoveryBaseQuery(organizationId, filters);
    if (filters?.reviewStatus) {
      query.reviewStatus = filters.reviewStatus;
    }

    if (isMongoConnected()) {
      const collection = getDependencyDiscoveriesCollection();
      if (!collection) {
        throw new Error('Dependency discovery collection unavailable');
      }

      const docs = await collection.find(query).sort({ lastSeenAt: -1 }).toArray();
      return cleanMongoDocs<DependencyDiscoveryRecord>(docs);
    }

    const searchLower = filters?.search?.trim().toLowerCase() || '';
    const serviceId = filters?.serviceId?.trim() || '';

    return this.dependencyDiscoveries
      .filter(
        (item) =>
          item.organizationId === organizationId &&
          (!serviceId || item.serviceId === serviceId) &&
          (!filters?.reviewStatus || item.reviewStatus === filters.reviewStatus) &&
          (!filters?.dependencyKind || item.dependencyKind === filters.dependencyKind) &&
          (!searchLower ||
            item.sourceFile.toLowerCase().includes(searchLower) ||
            item.target.toLowerCase().includes(searchLower))
      )
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  public async getDependencyDiscoveryCounts(
    orgId: string,
    filters?: Omit<DependencyDiscoveryListFilters, 'reviewStatus'>
  ): Promise<DependencyDiscoveryStatusCounts> {
    const counts: DependencyDiscoveryStatusCounts = {
      pending: 0,
      approved: 0,
      rejected: 0,
    };

    if (!orgId?.trim()) return counts;
    const organizationId = orgId.trim();

    if (isMongoConnected()) {
      const collection = getDependencyDiscoveriesCollection();
      if (!collection) {
        throw new Error('Dependency discovery collection unavailable');
      }

      const matchQuery = this.buildDependencyDiscoveryBaseQuery(organizationId, filters);
      const grouped = await collection
        .aggregate<{ _id: ReviewStatus; count: number }>([
          { $match: matchQuery },
          { $group: { _id: '$reviewStatus', count: { $sum: 1 } } },
        ])
        .toArray();

      for (const row of grouped) {
        if (row._id === 'PENDING') counts.pending = row.count;
        else if (row._id === 'APPROVED') counts.approved = row.count;
        else if (row._id === 'REJECTED') counts.rejected = row.count;
      }

      return counts;
    }

    const searchLower = filters?.search?.trim().toLowerCase() || '';
    const serviceId = filters?.serviceId?.trim() || '';

    for (const item of this.dependencyDiscoveries) {
      if (item.organizationId !== organizationId) continue;
      if (serviceId && item.serviceId !== serviceId) continue;
      if (filters?.dependencyKind && item.dependencyKind !== filters.dependencyKind) continue;
      if (
        searchLower &&
        !item.sourceFile.toLowerCase().includes(searchLower) &&
        !item.target.toLowerCase().includes(searchLower)
      ) {
        continue;
      }

      if (item.reviewStatus === 'PENDING') counts.pending++;
      else if (item.reviewStatus === 'APPROVED') counts.approved++;
      else if (item.reviewStatus === 'REJECTED') counts.rejected++;
    }

    return counts;
  }

  public async updateDependencyDiscoveryReview(params: {
    id: string;
    organizationId: string;
    expectedCurrentStatus: ReviewStatus;
    reviewStatus: ReviewStatus;
    reviewedAt?: string;
    reviewedBy?: string;
    reviewedByName?: string;
    reviewedByEmail?: string;
    reviewNote?: string;
    clearReviewMetadata?: boolean;
  }): Promise<DependencyDiscoveryRecord | null> {
    const id = params.id?.trim();
    const organizationId = params.organizationId?.trim();
    if (!id || !organizationId) return null;

    if (isMongoConnected()) {
      const collection = getDependencyDiscoveriesCollection();
      if (!collection) {
        throw new Error('Dependency discovery collection unavailable');
      }

      const filter = {
        id,
        organizationId,
        reviewStatus: params.expectedCurrentStatus,
      };

      const update = params.clearReviewMetadata
        ? {
            $set: {
              reviewStatus: params.reviewStatus,
            },
            $unset: {
              reviewedAt: '' as const,
              reviewedBy: '' as const,
              reviewedByName: '' as const,
              reviewedByEmail: '' as const,
              reviewNote: '' as const,
            },
          }
        : {
            $set: {
              reviewStatus: params.reviewStatus,
              reviewedAt: params.reviewedAt,
              reviewedBy: params.reviewedBy,
              ...(params.reviewedByName !== undefined
                ? { reviewedByName: params.reviewedByName }
                : {}),
              ...(params.reviewedByEmail !== undefined
                ? { reviewedByEmail: params.reviewedByEmail }
                : {}),
              ...(params.reviewNote !== undefined
                ? { reviewNote: params.reviewNote }
                : {}),
            },
            ...(params.reviewNote === undefined ? { $unset: { reviewNote: '' as const } } : {}),
          };

      const updatedDoc = await collection.findOneAndUpdate(filter, update as any, {
        returnDocument: 'after',
      });

      return updatedDoc ? cleanMongoDoc<DependencyDiscoveryRecord>(updatedDoc) : null;
    }

    const index = this.dependencyDiscoveries.findIndex(
      (item) =>
        item.id === id &&
        item.organizationId === organizationId &&
        item.reviewStatus === params.expectedCurrentStatus
    );

    if (index < 0) return null;

    const existing = this.dependencyDiscoveries[index];
    const updated: DependencyDiscoveryRecord = params.clearReviewMetadata
      ? {
          id: existing.id,
          organizationId: existing.organizationId,
          serviceId: existing.serviceId,
          repositoryPath: existing.repositoryPath,
          sourceFile: existing.sourceFile,
          target: existing.target,
          dependencyKind: existing.dependencyKind,
          evidence: existing.evidence,
          reviewStatus: params.reviewStatus,
          fingerprint: existing.fingerprint,
          firstSeenAt: existing.firstSeenAt,
          lastSeenAt: existing.lastSeenAt,
        }
      : {
          ...existing,
          reviewStatus: params.reviewStatus,
          reviewedAt: params.reviewedAt,
          reviewedBy: params.reviewedBy,
          ...(params.reviewedByName !== undefined
            ? { reviewedByName: params.reviewedByName }
            : {}),
          ...(params.reviewedByEmail !== undefined
            ? { reviewedByEmail: params.reviewedByEmail }
            : {}),
          ...(params.reviewNote !== undefined ? { reviewNote: params.reviewNote } : {}),
        };

    if (!params.clearReviewMetadata && params.reviewNote === undefined) {
      delete updated.reviewNote;
    }

    this.dependencyDiscoveries[index] = updated;
    return updated;
  }

  public async getDependencyDiscoveryById(
    id: string,
    orgId: string
  ): Promise<DependencyDiscoveryRecord | null> {
    if (!id?.trim() || !orgId?.trim()) return null;

    const organizationId = orgId.trim();

    if (isMongoConnected()) {
      const collection = getDependencyDiscoveriesCollection();
      if (!collection) {
        throw new Error('Dependency discovery collection unavailable');
      }

      const doc = await collection.findOne({
        id: id.trim(),
        organizationId,
      });

      return doc
        ? cleanMongoDoc<DependencyDiscoveryRecord>(doc)
        : null;
    }

    return (
      this.dependencyDiscoveries.find(
        (item) =>
          item.id === id.trim() &&
          item.organizationId === organizationId
      ) || null
    );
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