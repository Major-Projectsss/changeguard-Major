
import type { FastifyPluginAsync } from 'fastify';
import { DependencyDiscoveryController } from './dependency-discovery.controller.js';
import {
    authenticate,
    requireRole,
} from '../../middleware/auth.middleware.js';

import type { UserRole } from '../../types/shared.js';

const dependencyReviewRoles: UserRole[] = [
    'ADMIN',
    'PLATFORM_ENGINEER',
    'SRE',
];

export const dependencyDiscoveryRoutes: FastifyPluginAsync = async (fastify) => {
    fastify.get(
        '/api/v1/dependency-discovery',
        {
            preHandler: [authenticate],
        },
        DependencyDiscoveryController.list as any
    );
    fastify.post(
        '/api/v1/dependency-discovery/scan',
        {
            preHandler: [
                authenticate,
                requireRole(dependencyReviewRoles),
            ],
        },
        DependencyDiscoveryController.scan as any
    );

    fastify.post(
        '/api/v1/dependency-discovery/:id/approve',
        {
            preHandler: [
                authenticate,
                requireRole(dependencyReviewRoles),
            ],
        },
        DependencyDiscoveryController.approve as any
    );

    fastify.post(
        '/api/v1/dependency-discovery/:id/reject',
        {
            preHandler: [
                authenticate,
                requireRole(dependencyReviewRoles),
            ],
        },
        DependencyDiscoveryController.reject as any
    );
};
