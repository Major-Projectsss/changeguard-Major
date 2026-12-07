import { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import { WebhookService } from './webhook.service.js';
import { RegisterGitHubRepoBody } from './webhook.types.js';

export class WebhookController {
  public static async handleGithubWebhook(request: FastifyRequest, reply: FastifyReply) {
    const deliveryId = String(request.headers['x-github-delivery'] || '').trim();
    const signature = String(request.headers['x-hub-signature-256'] || '').trim();
    const event = String(request.headers['x-github-event'] || '').trim() || 'pull_request';
    const webhookSecret = config.githubWebhookSecret || process.env.GITHUB_WEBHOOK_SECRET || '';
    const payload = (request.body as Record<string, any>) || {};
    const repoName =
      typeof payload?.repository?.full_name === 'string' ? payload.repository.full_name.trim() : '';

    if (!webhookSecret) {
      throw new AppError(
        500,
        'WEBHOOK_SECRET_NOT_CONFIGURED',
        'GITHUB_WEBHOOK_SECRET is not configured on the server'
      );
    }

    const rawBody =
      request.rawBody ?? Buffer.from(JSON.stringify(payload), 'utf8');

    try {
      WebhookService.verifySignature(rawBody, signature, webhookSecret);
    } catch (err) {
      await WebhookService.recordRejectedWebhookAudit({
        deliveryId,
        event,
        repoName,
        reason: err instanceof Error ? err.message : 'Invalid webhook signature',
      });
      throw err;
    }

    if (event === 'ping') {
      return reply.status(200).send({
        status: 'ignored',
        event: 'ping',
        deliveryId: deliveryId || undefined,
        message: 'GitHub webhook ping verified',
      });
    }

    if (deliveryId) {
      const acquired = await WebhookService.acquireDelivery({
        deliveryId,
        event,
        action: String(payload?.action || ''),
        repository: repoName,
        prNumber:
          typeof payload?.pull_request?.number === 'number'
            ? payload.pull_request.number
            : typeof payload?.number === 'number'
              ? payload.number
              : undefined,
      });

      if (!acquired) {
        return reply.status(200).send({
          status: 'ignored',
          message: 'Duplicate delivery ID acknowledged',
          deliveryId,
        });
      }
    }

    const result = await WebhookService.processGithubWebhook(event, payload, deliveryId || undefined);
    return reply.status(200).send(result);
  }

  public static async listDeliveries(request: FastifyRequest, reply: FastifyReply) {
    const deliveries = await WebhookService.listDeliveries(request.user!.organizationId);
    return reply.status(200).send({ data: deliveries });
  }

  public static async listRepositories(
    request: FastifyRequest<{ Querystring: { includeInstallationRepos?: string } }>,
    reply: FastifyReply
  ) {
    const includeLive = request.query?.includeInstallationRepos === 'true';
    const data = await WebhookService.listRepositories(request.user!.organizationId, includeLive);
    return reply.status(200).send({ data });
  }

  public static async registerRepository(
    request: FastifyRequest<{ Body: RegisterGitHubRepoBody }>,
    reply: FastifyReply
  ) {
    const mapping = await WebhookService.registerRepository(
      request.user!.organizationId,
      request.body,
      request.user!
    );
    return reply.status(201).send({
      data: mapping,
      message: `Repository ${mapping.fullName} mapped to organization cleanly`,
    });
  }
}
