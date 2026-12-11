import { MongoClient, Db, Collection } from 'mongodb';
import { databaseConfig } from '../config/database.js';
import { config } from '../config/env.js';
import type {
  AuditEvent,
  Deployment,
  Incident,
  Service,
  Policy,
  PolicyVersion,
  PolicyEvaluationRecord,
  OrgSettings,
  IntegrationRecord,
  GitHubRepositoryMapping,
  WebhookDeliveryRecord,
} from '../types/shared.js';
import type {
  DbUser,
  DbApiKey,
  DbChange,
  DbOrganization,
  DbInvitation,
} from './index.js';
import type { DependencyDiscoveryRecord } from '../modules/dependency-discovery/dependency-discovery.types.js';

let client: MongoClient | null = null;
let db: Db | null = null;
let isConnected = false;
let isConnecting = false;

export function isStrictMongoRequired(): boolean {
  // Normal development and production must never report successful writes from
  // the process-local fallback store. Tests remain isolated and may use it.
  return !config.isTestRuntime;
}

export function sanitizeMongoErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/mongodb(?:\+srv)?:\/\/[^\s'"]+/gi, '[REDACTED_MONGODB_URI]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}:\d{1,5}\b/g, '[REDACTED_HOST]');
}

export async function connectMongo(): Promise<Db | null> {
  if (db && isConnected) {
    return db;
  }
  if (isConnecting) {
    return null;
  }

  isConnecting = true;
  try {
    const uri = databaseConfig.uri;
    const dbName = databaseConfig.dbName;

    client = new MongoClient(uri, {
      serverSelectionTimeoutMS: databaseConfig.serverSelectionTimeoutMS,
      connectTimeoutMS: databaseConfig.connectTimeoutMS,
      maxPoolSize: databaseConfig.maxPoolSize,
    });

    await client.connect();
    db = client.db(dbName);
    isConnected = true;
    console.log(`[MongoDB] Connected to database '${dbName}'.`);

    // Ensure indexes for fast lookups & unique constraints
    await initializeIndexes(db);

    return db;
  } catch (err) {
    isConnected = false;
    db = null;
    if (client) {
      try {
        await client.close();
      } catch {
        // ignore close errors on failed connect
      }
      client = null;
    }

    const safeMessage = sanitizeMongoErrorMessage(err);

    if (isStrictMongoRequired()) {
      const fatalErr = new Error(
        `[MongoDB] Fatal connection error for database '${databaseConfig.dbName}' in production Live API mode: ${safeMessage}`
      );
      console.error(fatalErr.message);
      throw fatalErr;
    }

    console.warn(
      `[MongoDB] Direct connection to database '${databaseConfig.dbName}' unavailable (${safeMessage}). Using active in-memory document store.`
    );
    return null;
  } finally {
    isConnecting = false;
  }
}

async function initializeIndexes(database: Db): Promise<void> {
  try {
    // 1. Audit Logs (fast forensic timeline, org scoping & filtering)
    await database.collection('audit_logs').createIndexes([
      { key: { organizationId: 1, timestamp: -1 }, name: 'idx_audit_org_timestamp' },
      { key: { timestamp: -1 }, name: 'idx_audit_timestamp' },
      { key: { 'resource.id': 1 }, name: 'idx_audit_resource_id' },
      { key: { action: 1 }, name: 'idx_audit_action' },
      { key: { source: 1 }, name: 'idx_audit_source' },
    ]);

    // 2. Incidents (lookups by ID, code, status)
    await database.collection('incidents').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_incidents_id' },
      { key: { code: 1 }, name: 'idx_incidents_code' },
      { key: { status: 1 }, name: 'idx_incidents_status' },
      { key: { startedAt: -1 }, name: 'idx_incidents_started' },
    ]);

    // 3. Deployments (progressive rollout & active monitoring)
    await database.collection('deployments').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_deployments_id' },
      { key: { serviceId: 1 }, name: 'idx_deployments_service_id' },
      { key: { status: 1 }, name: 'idx_deployments_status' },
    ]);

    // 4. Services (microservice catalog & SLAs)
    await database.collection('services').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_services_id' },
      { key: { slug: 1 }, name: 'idx_services_slug' },
      { key: { tier: 1 }, name: 'idx_services_tier' },
    ]);

    // 5. Policies (release guardrails)
    await database.collection('policies').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_policies_id' },
      { key: { status: 1 }, name: 'idx_policies_status' },
    ]);

    // 6. Changes (PR & commit risk intelligence)
    await database.collection('changes').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_changes_id' },
      { key: { number: 1 }, name: 'idx_changes_number' },
      { key: { status: 1 }, name: 'idx_changes_status' },
      {
        key: { organization_id: 1, repositoryKey: 1, number: 1 },
        unique: true,
        name: 'idx_changes_org_repository_pr',
        partialFilterExpression: { repositoryKey: { $type: 'string' } },
      },
    ]);

    // 7. Integrations (third-party connectors)
    await database.collection('integrations').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_integrations_id' },
      { key: { status: 1 }, name: 'idx_integrations_status' },
    ]);

    // 8. Settings (organization-scoped configuration)
    await database.collection('settings').createIndexes([
      { key: { organization_id: 1 }, unique: true, name: 'idx_settings_org_id' },
    ]);

    // 9. Users & RBAC
    await database.collection('users').createIndexes([
      { key: { email: 1 }, unique: true, name: 'idx_users_email' },
      { key: { id: 1 }, unique: true, name: 'idx_users_id' },
    ]);

    // 10. Team Invitations
    await database.collection('team_invitations').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_team_invitation_id' },
      { key: { token_hash: 1 }, unique: true, name: 'idx_team_invitation_token_hash' },
      {
        key: { organization_id: 1, email: 1, status: 1 },
        name: 'idx_team_invitation_org_email_status',
      },
      { key: { expires_at: 1 }, name: 'idx_team_invitation_expiry' },
    ]);

    // 10. API Keys
    await database.collection('api_keys').createIndexes([
      { key: { key_prefix: 1, key_hash: 1 }, name: 'idx_api_keys_lookup' },
      { key: { id: 1 }, unique: true, name: 'idx_api_keys_id' },
    ]);

    // 11. Persistent Webhook Deliveries (idempotency & auditability)
    await database.collection('webhook_deliveries').createIndexes([
      { key: { deliveryId: 1 }, unique: true, name: 'idx_webhook_delivery_id' },
      { key: { organizationId: 1, receivedAt: -1 }, name: 'idx_webhook_org_received' },
    ]);

    // 12. GitHub Repository Mappings
    await database.collection('github_repositories').createIndexes([
      { key: { organizationId: 1, fullName: 1 }, unique: true, name: 'idx_gh_repo_org_name' },
      { key: { fullName: 1 }, name: 'idx_gh_repo_fullname' },
    ]);

    // 13. Policy Versions
    await database.collection('policy_versions').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_policy_versions_id' },
      { key: { organizationId: 1, policyId: 1, version: -1 }, name: 'idx_policy_versions_org_pol' },
    ]);

    // 14. Policy Evaluations
    await database.collection('policy_evaluations').createIndexes([
      { key: { id: 1 }, unique: true, name: 'idx_policy_eval_id' },
      { key: { organizationId: 1, changeId: 1, evaluatedAt: -1 }, name: 'idx_policy_eval_org_change' },
    ]);

    // 15. Dependency Discovery (tenant isolation, idempotency and review)
    await database.collection('dependency_discoveries').createIndexes([
      {
        key: { organizationId: 1, fingerprint: 1 },
        unique: true,
        name: 'idx_dependency_discovery_org_fingerprint',
      },
      {
        key: { organizationId: 1, serviceId: 1, reviewStatus: 1 },
        name: 'idx_dependency_discovery_org_service_review',
      },
      {
        key: { organizationId: 1, lastSeenAt: -1 },
        name: 'idx_dependency_discovery_org_last_seen',
      },
    ]);
  } catch (err) {
    console.warn('[MongoDB] Index creation warning:', sanitizeMongoErrorMessage(err));
  }
}
export function isMongoConnected(): boolean {
  return isConnected && db !== null;
}

export function getMongoDb(): Db | null {
  return db;
}

export function getMongoClient(): MongoClient | null {
  return client;
}

export async function closeMongo(): Promise<void> {
  if (client) {
    try {
      await client.close();
    } catch {
      // ignore close errors
    } finally {
      client = null;
      db = null;
      isConnected = false;
    }
  }
}

// Typed Collection Accessors
export function getAuditCollection(): Collection<AuditEvent> | null {
  return db ? db.collection<AuditEvent>('audit_logs') : null;
}
export function getDependencyDiscoveriesCollection(): Collection<DependencyDiscoveryRecord> | null {
  return db ? db.collection<DependencyDiscoveryRecord>('dependency_discoveries') : null;
}

export function getIncidentsCollection(): Collection<Incident> | null {
  return db ? db.collection<Incident>('incidents') : null;
}

export function getDeploymentsCollection(): Collection<Deployment> | null {
  return db ? db.collection<Deployment>('deployments') : null;
}

export function getServicesCollection(): Collection<Service> | null {
  return db ? db.collection<Service>('services') : null;
}

export function getPoliciesCollection(): Collection<Policy> | null {
  return db ? db.collection<Policy>('policies') : null;
}

export function getChangesCollection(): Collection<DbChange> | null {
  return db ? db.collection<DbChange>('changes') : null;
}

export function getIntegrationsCollection(): Collection<IntegrationRecord> | null {
  return db ? db.collection<IntegrationRecord>('integrations') : null;
}

export function getSettingsCollection(): Collection<{ organization_id: string; settings: OrgSettings }> | null {
  return db ? db.collection<{ organization_id: string; settings: OrgSettings }>('settings') : null;
}

export function getUsersCollection(): Collection<DbUser> | null {
  return db ? db.collection<DbUser>('users') : null;
}
export function getInvitationsCollection(): Collection<DbInvitation> | null {
  return db ? db.collection<DbInvitation>('team_invitations') : null;
}

export function getApiKeysCollection(): Collection<DbApiKey> | null {
  return db ? db.collection<DbApiKey>('api_keys') : null;
}

export function getWebhookDeliveriesCollection(): Collection<WebhookDeliveryRecord> | null {
  return db ? db.collection<WebhookDeliveryRecord>('webhook_deliveries') : null;
}

export function getGitHubRepositoriesCollection(): Collection<GitHubRepositoryMapping> | null {
  return db ? db.collection<GitHubRepositoryMapping>('github_repositories') : null;
}

export function getPolicyVersionsCollection(): Collection<PolicyVersion> | null {
  return db ? db.collection<PolicyVersion>('policy_versions') : null;
}

export function getPolicyEvaluationsCollection(): Collection<PolicyEvaluationRecord> | null {
  return db ? db.collection<PolicyEvaluationRecord>('policy_evaluations') : null;
}
