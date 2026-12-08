import bcrypt from 'bcryptjs';
import '@fastify/jwt';
import { FastifyReply, FastifyRequest } from 'fastify';
import { db } from '../db/index.js';
import { AppError } from '../errors/AppError.js';
import { PermissionAction, ROLE_PERMISSIONS, UserRole } from '../types/shared.js';
import type { RequestUser } from '../types/fastify.d.js';

export type { RequestUser };

const PLATFORM_SCOPES = new Set<PermissionAction>([
  'MANAGE_POLICIES',
  'MANAGE_INTEGRATIONS',
  'EXPORT_AUDIT_LOG',
  'MANAGE_AI_SETTINGS',
]);

const SRE_SCOPES = new Set<PermissionAction>([
  'PROMOTE_DEPLOYMENT',
  'PAUSE_DEPLOYMENT',
  'ROLLBACK_DEPLOYMENT',
  'VIEW_AUDIT_LOG',
]);

function deriveNonAdminRoleFromScopes(scopes: readonly PermissionAction[]): Exclude<UserRole, 'ADMIN'> {
  if (scopes.some((s) => PLATFORM_SCOPES.has(s))) {
    return 'PLATFORM_ENGINEER';
  }
  if (scopes.some((s) => SRE_SCOPES.has(s))) {
    return 'SRE';
  }
  if (scopes.includes('APPROVE_POLICY')) {
    return 'APPROVER';
  }
  return 'DEVELOPER';
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  // 1. Check for X-API-Key header
  const apiKeyHeader = request.headers['x-api-key'] as string | undefined;
  if (apiKeyHeader) {
    if (apiKeyHeader.length < 12) {
      throw new AppError(401, 'INVALID_API_KEY', 'API key provided is invalid');
    }
    const prefix = apiKeyHeader.slice(0, 12);
    const keyRecord = await db.findApiKeyByPrefix(prefix);
    if (!keyRecord || keyRecord.revoked_at) {
      throw new AppError(401, 'INVALID_API_KEY', 'API key not found or revoked');
    }

    const match = await bcrypt.compare(apiKeyHeader, keyRecord.key_hash);
    if (!match) {
      throw new AppError(401, 'INVALID_API_KEY', 'API key authentication failed');
    }

    const rawScopes: PermissionAction[] =
      keyRecord.scopes && keyRecord.scopes.length > 0 ? keyRecord.scopes : ['VIEW'];

    let effectiveScopes = rawScopes.filter((s) => s !== 'MANAGE_TEAM');
    if (keyRecord.user_id) {
      const owner = await db.findUserById(keyRecord.user_id);
      if (!owner || !owner.is_active) {
        throw new AppError(401, 'INVALID_API_KEY', 'API key owner account is inactive or missing');
      }
      const ownerPermissions = new Set(ROLE_PERMISSIONS[owner.role] || []);
      effectiveScopes = effectiveScopes.filter((s) => ownerPermissions.has(s));
    }

    if (effectiveScopes.length === 0) {
      throw new AppError(403, 'FORBIDDEN', 'API key holds no active permitted scopes');
    }

    await db.updateApiKeyLastUsed(keyRecord.id);

    request.user = {
      id: keyRecord.user_id || `api-key:${keyRecord.id}`,
      organizationId: keyRecord.organization_id,
      name: keyRecord.name,
      email: 'api-key@changeguard.internal',
      role: deriveNonAdminRoleFromScopes(effectiveScopes),
      permissions: effectiveScopes,
      isApiKey: true,
    };
    return;
  }

  // 2. Check for Authorization: Bearer <jwt>
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or malformed Authorization header');
  }

  try {
    const decoded = await request.jwtVerify<{
      userId: string;
      email: string;
      role: RequestUser['role'];
      organizationId: string;
      name: string;
    }>();

    if (!decoded?.userId || typeof decoded.userId !== 'string') {
      throw new AppError(401, 'INVALID_TOKEN', 'Session token payload is invalid');
    }

    const user = await db.findUserById(decoded.userId);
    if (!user || !user.is_active) {
      throw new AppError(401, 'UNAUTHORIZED', 'User not found or account deactivated');
    }

    if (decoded.organizationId && decoded.organizationId !== user.organization_id) {
      throw new AppError(401, 'INVALID_TOKEN', 'Session token organization mismatch');
    }

    request.user = {
      id: user.id,
      organizationId: user.organization_id,
      name: user.name,
      email: user.email,
      role: user.role,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'INVALID_TOKEN', 'Session token is invalid or expired');
  }
}

export function requireRole(allowedRoles: UserRole[]) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    if (request.user.isApiKey && request.user.role === 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'API keys cannot assume ADMIN role');
    }

    if (!allowedRoles.includes(request.user.role)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `User role '${request.user.role}' lacks necessary permission. Required roles: ${allowedRoles.join(', ')}`
      );
    }

    if (request.user.isApiKey && request.user.permissions) {
      const keyPerms = new Set(request.user.permissions);
      const rolePermittedActions = allowedRoles
        .filter((r) => r !== 'ADMIN')
        .flatMap((r) => ROLE_PERMISSIONS[r] || [])
        .filter((action) => action !== 'VIEW');

      if (rolePermittedActions.length > 0 && !rolePermittedActions.some((a) => keyPerms.has(a))) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'API key scopes do not permit access to this resource'
        );
      }
    }
  };
}

export function requirePermission(action: PermissionAction) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    if (!request.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const permissions = request.user.permissions ?? ROLE_PERMISSIONS[request.user.role] ?? [];
    if (!permissions.includes(action)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Action '${action}' is not permitted for current credentials`
      );
    }
  };
}