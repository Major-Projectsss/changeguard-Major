export type UserRole = 'ADMIN' | 'PLATFORM_ENGINEER' | 'SRE' | 'DEVELOPER' | 'APPROVER';

export type MemberStatus = 'ACTIVE' | 'INACTIVE' | 'PENDING' | 'EXPIRED';

export interface User {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  status?: MemberStatus;
  invitationId?: string;
  invitedAt?: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LoginResult {
  token: string;
  user: User;
}

export interface CurrentUserResult {
  data: User;
  permissions: string[];
}
