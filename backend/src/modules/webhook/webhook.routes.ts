import { FastifyPluginAsync } from 'fastify';
import { WebhookController } from './webhook.controller.js';
import { authenticate, requireRole } from '../../middleware/auth.middleware.js';

export const webhookRoutes: FastifyPluginAsync = async (fastify) => {
  // Capture exact raw HTTP payload bytes for constant-time HMAC-SHA256 verification
  fastify.addContentTypeParser(
    'application/json',
    { parseAs: 'buffer' },
    (_request, body, done) => {
      const rawBuffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
      (_request as any).rawBody = rawBuffer;
      if (rawBuffer.length === 0) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(rawBuffer.toString('utf8')));
      } catch (err) {
        done(err as Error, undefined);
      }
    }
  );

  fastify.post('/api/v1/webhook/github', WebhookController.handleGithubWebhook);

  fastify.get(
    '/api/v1/webhook/deliveries',
    { preHandler: [authenticate] },
    WebhookController.listDeliveries
  );

  fastify.get(
    '/api/v1/github/repositories',
    { preHandler: [authenticate] },
    WebhookController.listRepositories as any
  );

  fastify.post(
    '/api/v1/github/repositories',
    { preHandler: [authenticate, requireRole(['ADMIN', 'PLATFORM_ENGINEER'])] },
    WebhookController.registerRepository as any
  );
};
