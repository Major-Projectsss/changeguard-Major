
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DependencyDiscoveryService } from './dependency-discovery.service.js';

export class DependencyDiscoveryController {
  static async scan(
    request: FastifyRequest<{
      Body: {
        serviceId: string;
      };
    }>,
    reply: FastifyReply
  ) {
    const { serviceId } = request.body;

    if (!serviceId?.trim()) {
      return reply.status(400).send({
        message: 'serviceId is required',
      });
    }

    // Repository path must come from the registered service.
    // Do not accept an arbitrary filesystem path from the frontend.
  }
  
  static async list(
    request: FastifyRequest<{
      Querystring: {
        serviceId?: string;
        reviewStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
      };
    }>,
    reply: FastifyReply
  ) {
    const { serviceId, reviewStatus } = request.query;

    const data = await DependencyDiscoveryService.listDependencies(
      request.user!.organizationId,
      { serviceId, reviewStatus }
    );

    return reply.status(200).send({ data });
  }

  static async approve(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) {
    const reviewed = await DependencyDiscoveryService.reviewDependency({
      id: request.params.id,
      organizationId: request.user!.organizationId,
      status: 'APPROVED',
      reviewer: {
        id: request.user!.id,
        name: request.user!.name,
        email: request.user!.email,
      },
    });

    return reply.status(200).send({
      message: 'Dependency approved successfully',
      data: reviewed,
    });
  }

  static async reject(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) {
    const reviewed = await DependencyDiscoveryService.reviewDependency({
      id: request.params.id,
      organizationId: request.user!.organizationId,
      status: 'REJECTED',
      reviewer: {
        id: request.user!.id,
        name: request.user!.name,
        email: request.user!.email,
      },
    });

    return reply.status(200).send({
      message: 'Dependency rejected successfully',
      data: reviewed,
    });
  }
}
