import 'fastify';
import '@fastify/jwt';
import type { PermissionAction } from './shared.js';

export interface RequestUser {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'PLATFORM_ENGINEER' | 'SRE' | 'DEVELOPER' | 'APPROVER';
  permissions?: readonly PermissionAction[];
  isApiKey?: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: RequestUser;
    id: string;
    rawBody?: Buffer;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: {
      userId: string;
      email: string;
      role: RequestUser['role'];
      organizationId: string;
      name: string;
    };
    user: RequestUser;
  }
}
