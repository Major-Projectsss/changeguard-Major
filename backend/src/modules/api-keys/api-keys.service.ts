import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { AppError } from '../../errors/AppError.js';
import { PermissionAction, ROLE_PERMISSIONS, UserRole } from '../../types/shared.js';
import { ApiKeyRepository } from './api-keys.repository.js';
import { MaskedApiKey, CreatedApiKeyResult } from './api-keys.types.js';

const DEFAULT_API_KEY_SCOPES: PermissionAction[] = ['VIEW'];

export class ApiKeyService {
  public static async listKeys(organizationId: string): Promise<MaskedApiKey[]> {
    const keys = await ApiKeyRepository.listByOrg(organizationId);
    return keys.map((k) => ({
      id: k.id,
      organizationId: k.organization_id,
      userId: k.user_id || undefined,
      name: k.name,
      keyPrefix: `${k.key_prefix}...`,
      scopes: k.scopes && k.scopes.length > 0 ? k.scopes : DEFAULT_API_KEY_SCOPES,
      lastUsedAt: k.last_used_at || undefined,
      revokedAt: k.revoked_at || undefined,
      createdAt: k.created_at,
    }));
  }

  public static async createKey(
    organizationId: string,
    userId: string,
    name: string,
    requestedScopes?: PermissionAction[],
    creatorRole?: UserRole
  ): Promise<CreatedApiKeyResult> {
    if (!name) {
      throw AppError.badRequest('API key name is required');
    }

    const baseScopes: PermissionAction[] =
      requestedScopes && requestedScopes.length > 0
        ? Array.from(new Set(requestedScopes))
        : DEFAULT_API_KEY_SCOPES;

    const allowedByRole = creatorRole ? new Set(ROLE_PERMISSIONS[creatorRole]) : null;
    const effectiveScopes = baseScopes.filter(
      (scope) => scope !== 'MANAGE_TEAM' && (!allowedByRole || allowedByRole.has(scope))
    );

    if (effectiveScopes.length === 0) {
      throw AppError.badRequest('API key must have at least one permitted non-administrative scope');
    }

    const rawToken = `cg_live_${crypto.randomBytes(24).toString('hex')}`;
    const keyPrefix = rawToken.slice(0, 12);
    const keyHash = await bcrypt.hash(rawToken, 10);

    const created = await ApiKeyRepository.create({
      organization_id: organizationId,
      user_id: userId,
      name,
      key_hash: keyHash,
      key_prefix: keyPrefix,
      scopes: effectiveScopes,
    });

    return {
      key: {
        id: created.id,
        organizationId: created.organization_id,
        name: created.name,
        keyPrefix: `${keyPrefix}...`,
        scopes: effectiveScopes,
        createdAt: created.created_at,
      },
      secret: rawToken,
    };
  }

  public static async revokeKey(id: string, organizationId: string): Promise<void> {
    const revoked = await ApiKeyRepository.revoke(id, organizationId);
    if (!revoked) {
      throw AppError.notFound(`API key ${id} or already revoked`);
    }
  }
}