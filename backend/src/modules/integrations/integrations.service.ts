import { db } from '../../db/index.js';
import { AppError } from '../../errors/AppError.js';
import { AuditWriter } from '../../services/auditWriter.js';
import { githubAppClient } from '../../services/githubAppClient.js';
import { prometheusClient } from '../../services/prometheusClient.js';
import { argoClient } from '../../services/argoClient.js';
import { IntegrationsRepository } from './integrations.repository.js';
import { IntegrationItem, TestIntegrationResult } from './integrations.types.js';

export class IntegrationsService {
  public static async listIntegrations(orgId: string): Promise<IntegrationItem[]> {
    const integrations = await IntegrationsRepository.list(orgId);
    return Promise.all(integrations.map(async integration => {
      try {
        const result = await this.testIntegration(integration.id, orgId);
        return { ...integration, connectionHealth: result.mode || result.status,
          healthMessage: result.message, healthCheckedAt: new Date().toISOString() };
      } catch (error) {
        return { ...integration, connectionHealth: 'UNAVAILABLE_ERROR',
          healthMessage: (error as Error).message, healthCheckedAt: new Date().toISOString() };
      }
    }));
  }

  public static async updateIntegration(
    id: string,
    updates: Partial<IntegrationItem>,
    user: { id: string; name: string; email: string; organizationId: string }
  ): Promise<IntegrationItem> {
    const updated = await IntegrationsRepository.update(id, updates, user.organizationId);

    // Sync explicit GitHub repository mapping in MongoDB when a VCS/GitHub integration specifies a repository
    if (
      (updated.id === 'int-github' || updated.category === 'VCS') &&
      typeof updated.config?.repository === 'string' &&
      updated.config.repository.includes('/')
    ) {
      const repoFull = updated.config.repository.trim();
      const [owner, name] = repoFull.split('/');
      await db.upsertGitHubRepositoryMapping({
        organizationId: user.organizationId,
        fullName: repoFull.toLowerCase(),
        owner: owner.trim(),
        name: name.trim(),
        installationId: updated.config?.installationId
          ? String(updated.config.installationId).trim()
          : undefined,
        defaultBranch: String(updated.config?.branch || 'main').trim(),
        environment: 'PRODUCTION',
        webhookActive: updated.config?.webhookEnabled ?? true,
      });
    }

    await AuditWriter.record({
      organizationId: user.organizationId,
      actor: { id: user.id, name: user.name, type: 'USER', email: user.email },
      action: 'INTEGRATION_CONFIGURED',
      actionTitle: `Updated integration: ${updated.name}`,
      resource: { type: 'INTEGRATION', id: updated.id, name: updated.name },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `Updated integration ${updated.name} configuration parameters.`,
    });

    return updated;
  }

  public static async testIntegration(id: string, orgId?: string): Promise<TestIntegrationResult> {
    const integration = await IntegrationsRepository.findById(id, orgId);
    if (!integration) {
      throw AppError.notFound(`Integration ${id}`);
    }

    if (integration.id === 'int-github' || integration.category === 'VCS') {
      const installId = integration.config?.installationId
        ? String(integration.config.installationId).trim()
        : undefined;
      const expectedRepo =
        typeof integration.config?.repository === 'string'
          ? integration.config.repository.trim()
          : undefined;

      let resolvedInstallId = installId;
      if (!resolvedInstallId && expectedRepo && expectedRepo.includes('/')) {
        const [owner, repo] = expectedRepo.split('/');
        resolvedInstallId = await githubAppClient.resolveInstallationIdForRepository(owner, repo);
      }

      const verification = await githubAppClient.verifyInstallation(resolvedInstallId, expectedRepo);
      return {
        connected: verification.connected,
        status: verification.connected ? 'CONNECTED' : verification.mode,
        latencyMs: 0,
        mode:
          verification.mode === 'LIVE_VERIFIED'
            ? 'LIVE_VERIFIED'
            : 'UNAVAILABLE_UNCONFIGURED',
        message: verification.message,
      };
    }

    if (integration.category === 'OBSERVABILITY' || integration.id === 'int-prometheus') {
      const endpoint =
        typeof integration.config?.endpoint === 'string' ? integration.config.endpoint.trim() : '';
      if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
        return {
          connected: false,
          status: 'UNAVAILABLE_UNCONFIGURED',
          latencyMs: 0,
          mode: 'UNAVAILABLE_UNCONFIGURED',
          message: 'Prometheus endpoint URL is not configured.',
        };
      }
      const res = await prometheusClient.testEndpoint(endpoint);
      return {
        connected: res.connected,
        status: res.connected ? 'CONNECTED' : 'ERROR',
        latencyMs: res.latencyMs,
        mode: res.connected ? 'LIVE_VERIFIED' : 'UNAVAILABLE_UNCONFIGURED',
        message: res.message,
      };
    }

    if (integration.category === 'PROGRESSIVE_DELIVERY' || integration.category === 'CONTAINER_ORCHESTRATION') {
      const result = await argoClient.verifyConnection();
      return {
        connected: result.connected,
        status: result.connected ? 'CONNECTED' : 'ERROR',
        latencyMs: 0,
        mode: result.mode,
        message: result.message,
      };
    }

    if (integration.status === 'DISCONNECTED') {
      return {
        connected: false,
        status: integration.status,
        latencyMs: 0,
        mode: 'UNAVAILABLE_UNCONFIGURED',
        message: `${integration.name} is disconnected and has no active configuration.`,
      };
    }

    if (integration.status === 'ERROR') {
      return {
        connected: false,
        status: integration.status,
        latencyMs: 0,
        mode: 'UNAVAILABLE_UNCONFIGURED',
        message: `${integration.name} is in an ERROR state. Verify endpoint configuration and credentials.`,
      };
    }

    return {
      connected: false,
      status: 'UNAVAILABLE_SIMULATED',
      latencyMs: 0,
      mode: 'UNAVAILABLE_SIMULATED',
      message: `Live connectivity probing for ${integration.name} is unavailable/simulated in this deployment; no external connection check was performed.`,
    };
  }
}
