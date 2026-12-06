import { ApiKey, CreateApiKeyResponse, PermissionAction } from '../../types/shared.js';

export interface CreateApiKeyBody {
  name: string;
  scopes?: PermissionAction[];
}

export type MaskedApiKey = ApiKey;
export type CreatedApiKeyResult = CreateApiKeyResponse;