import { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../../errors/AppError.js';
import { DependencyDiscoveryService } from './dependency-discovery.service.js';
import type {
  DependencyDiscoveryListFilters,
  DependencyKind,
  ReviewStatus,
} from './dependency-discovery.types.js';

const VALID_REVIEW_STATUSES = new Set<ReviewStatus>([
  'PENDING',
  'APPROVED',
  'REJECTED',
]);

const VALID_DEPENDENCY_KINDS = new Set<DependencyKind>([
  'INTERNAL_MODULE',
  'PACKAGE',
  'DATABASE',
  'HTTP_SERVICE',
  'QUEUE',
  'CACHE',
  'API_GATEWAY',
  'THIRD_PARTY',
  'UNKNOWN',
]);

export interface DiscoverServiceDependenciesBody {
  branch?: string;
  installationId?: string;
}

export interface ListDiscoveredDependenciesQuery {
  serviceId?: string;
  reviewStatus?: string;
  dependencyKind?: string;
  search?: string;
}

export interface ReviewDependencyBody {
  note?: unknown;
  reason?: unknown;
}

function parseListFilters(
  query: ListDiscoveredDependenciesQuery | undefined
): DependencyDiscoveryListFilters {
  const filters: DependencyDiscoveryListFilters = {};

  if (query?.serviceId !== undefined) {
    const trimmedServiceId = String(query.serviceId).trim();
    if (trimmedServiceId) {
      filters.serviceId = trimmedServiceId;
    }
  }

  const rawStatus = query?.reviewStatus?.trim().toUpperCase();
  if (rawStatus) {
    if (!VALID_REVIEW_STATUSES.has(rawStatus as ReviewStatus)) {
      throw AppError.badRequest(
        'reviewStatus must be one of PENDING, APPROVED, REJECTED'
      );
    }
    filters.reviewStatus = rawStatus as ReviewStatus;
  }

  const rawKind = query?.dependencyKind?.trim().toUpperCase();
  if (rawKind) {
    if (!VALID_DEPENDENCY_KINDS.has(rawKind as DependencyKind)) {
      throw AppError.badRequest(
        `dependencyKind must be one of ${Array.from(VALID_DEPENDENCY_KINDS).join(', ')}`
      );
    }
    filters.dependencyKind = rawKind as DependencyKind;
  }

  if (query?.search !== undefined) {
    const trimmedSearch = String(query.search).trim();
    if (trimmedSearch.length > 200) {
      throw AppError.badRequest('search query must not exceed 200 characters');
    }
    if (trimmedSearch) {
      filters.search = trimmedSearch;
    }
  }

  return filters;
}

function parseReviewNote(
  body: unknown,
  allowReasonField: boolean
): string | undefined {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw AppError.badRequest('Request body must be a JSON object');
  }

  const payload = body as ReviewDependencyBody;
  if (payload.note !== undefined && payload.note !== null && typeof payload.note !== 'string') {
    throw AppError.badRequest('Review note must be a string');
  }
  if (
    allowReasonField &&
    payload.reason !== undefined &&
    payload.reason !== null &&
    typeof payload.reason !== 'string'
  ) {
    throw AppError.badRequest('Review reason must be a string');
  }

  const raw =
    typeof payload.note === 'string'
      ? payload.note
      : allowReasonField && typeof payload.reason === 'string'
        ? payload.reason
        : undefined;

  if (raw === undefined) {
    return undefined;
  }

  const trimmed = raw.trim();
  if (trimmed.length > 500) {
    throw AppError.badRequest('Review note must not exceed 500 characters');
  }

  return trimmed.length > 0 ? trimmed : undefined;
}

export class DependencyDiscoveryController {
  public static async discoverForService(
    request: FastifyRequest<{
      Params: { id: string };
      Body?: DiscoverServiceDependenciesBody;
    }>,
    reply: FastifyReply
  ) {
    const user = request.user!;
    const body = request.body || {};

    const result = await DependencyDiscoveryService.scanRegisteredService(
      {
        organizationId: user.organizationId,
        serviceId: request.params.id,
        branch: body.branch,
        installationId: body.installationId,
      },
      {
        id: user.id,
        name: user.name,
        email: user.email,
      }
    );

    return reply.status(200).send({ data: result });
  }

  public static async listForService(
    request: FastifyRequest<{
      Params: { id: string };
      Querystring: ListDiscoveredDependenciesQuery;
    }>,
    reply: FastifyReply
  ) {
    const filters = parseListFilters(request.query);
    const result = await DependencyDiscoveryService.listByService(
      request.user!.organizationId,
      request.params.id,
      {
        reviewStatus: filters.reviewStatus,
        dependencyKind: filters.dependencyKind,
        search: filters.search,
      }
    );

    return reply.status(200).send({
      data: result.records,
      meta: {
        total: result.records.length,
        counts: result.counts,
      },
    });
  }

  public static async listAll(
    request: FastifyRequest<{
      Querystring: ListDiscoveredDependenciesQuery;
    }>,
    reply: FastifyReply
  ) {
    const filters = parseListFilters(request.query);
    const result = await DependencyDiscoveryService.listDiscoveredDependencies(
      request.user!.organizationId,
      filters
    );

    return reply.status(200).send({
      data: result.records,
      meta: {
        total: result.records.length,
        counts: result.counts,
      },
    });
  }

  public static async getById(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply
  ) {
    const id = request.params?.id?.trim();
    if (!id) {
      throw AppError.badRequest('Dependency discovery ID is required');
    }

    const record = await DependencyDiscoveryService.getById(
      request.user!.organizationId,
      id
    );

    return reply.status(200).send({ data: record });
  }

  public static async approve(
    request: FastifyRequest<{
      Params: { id: string };
      Body?: ReviewDependencyBody;
    }>,
    reply: FastifyReply
  ) {
    const id = request.params?.id?.trim();
    if (!id) {
      throw AppError.badRequest('Dependency discovery ID is required');
    }

    const note = parseReviewNote(request.body, false);
    const user = request.user!;

    const updated = await DependencyDiscoveryService.reviewDependency({
      organizationId: user.organizationId,
      discoveryId: id,
      decision: 'APPROVED',
      note,
      actor: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    });

    return reply.status(200).send({ data: updated });
  }

  public static async reject(
    request: FastifyRequest<{
      Params: { id: string };
      Body?: ReviewDependencyBody;
    }>,
    reply: FastifyReply
  ) {
    const id = request.params?.id?.trim();
    if (!id) {
      throw AppError.badRequest('Dependency discovery ID is required');
    }

    const note = parseReviewNote(request.body, true);
    const user = request.user!;

    const updated = await DependencyDiscoveryService.reviewDependency({
      organizationId: user.organizationId,
      discoveryId: id,
      decision: 'REJECTED',
      note,
      actor: {
        id: user.id,
        name: user.name,
        email: user.email,
      },
    });

    return reply.status(200).send({ data: updated });
  }
}
