import { ROLE_PERMISSIONS, PermissionAction } from '../../types/shared.js';
import { CreateApiKeyBody } from './api-keys.types.js';

const ALL_VALID_SCOPES = new Set<PermissionAction>(ROLE_PERMISSIONS.ADMIN);

export class ApiKeyValidator {
  public static validateCreate(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as CreateApiKeyBody;
    if (!body || !body.name || typeof body.name !== 'string' || !body.name.trim()) {
      return { valid: false, errors: ['API key name is required'] };
    }

    if (body.scopes !== undefined) {
      if (!Array.isArray(body.scopes) || body.scopes.length === 0) {
        return { valid: false, errors: ['scopes must be a non-empty array of valid permissions'] };
      }
      const invalid = body.scopes.filter(
        (s) => typeof s !== 'string' || !ALL_VALID_SCOPES.has(s as PermissionAction)
      );
      if (invalid.length > 0) {
        return { valid: false, errors: [`Invalid API key scopes: ${invalid.join(', ')}`] };
      }
    }

    return { valid: true };
  }
}