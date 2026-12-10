import { FastifyPluginAsync } from 'fastify';
import { authenticate, requireRole } from '../../middleware/auth.middleware.js';
import { DependencyDiscoveryController } from './dependency-discovery.controller.js';

const REVIEW_ALLOWED_ROLES = [
  'ADMIN',
  'PLATFORM_ENGINEER',
  'APPROVER',
  'SRE',
] as const;

export const dependencyDiscoveryRoutes: FastifyPluginAsync = async (fastify) => {
  fastify.post(
    '/api/v1/services/:id/dependencies/discover',
    {
      preHandler: [
        authenticate,
        requireRole(['ADMIN', 'PLATFORM_ENGINEER', 'SRE']),
      ],
    },
    DependencyDiscoveryController.discoverForService as any
  );

  fastify.get(
    '/api/v1/services/:id/dependencies/discovered',
    { preHandler: [authenticate] },
    DependencyDiscoveryController.listForService as any
  );

  fastify.get(
    '/api/v1/dependencies/discovered',
    { preHandler: [authenticate] },
    DependencyDiscoveryController.listAll as any
  );

  fastify.get(
    '/api/v1/dependencies/discovered/:id',
    { preHandler: [authenticate] },
    DependencyDiscoveryController.getById as any
  );

  fastify.post(
    '/api/v1/dependencies/discovered/:id/approve',
    {
      preHandler: [
        authenticate,
        requireRole([...REVIEW_ALLOWED_ROLES]),
      ],
    },
    DependencyDiscoveryController.approve as any
  );

  fastify.post(
    '/api/v1/dependencies/discovered/:id/reject',
    {
      preHandler: [
        authenticate,
        requireRole([...REVIEW_ALLOWED_ROLES]),
      ],
    },
    DependencyDiscoveryController.reject as any
  );
};
