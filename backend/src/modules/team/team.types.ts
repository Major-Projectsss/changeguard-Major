import { User, UserRole } from '../../types/shared.js';

export interface InviteMemberBody {
  email: string;
  name: string;
  role: UserRole;
}

export interface UpdateRoleBody {
  role: UserRole;
}

export interface AcceptInvitationBody {
  token: string;
  password: string;
  confirmPassword: string;
}

export interface ValidateInvitationQuery {
  token?: string;
}

export interface InvitationSummary {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
  expiresAt: string;
}

export interface ValidateInvitationResult {
  valid: boolean;
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED' | 'INVALID' | 'UNUSABLE';
  code?: string;
  message: string;
  invitation?: {
    name: string;
    email: string;
    role: UserRole;
    organizationName: string;
    expiresAt: string;
  };
}

export type TeamMember = User;
