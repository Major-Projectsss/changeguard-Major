import { User, UserRole } from '../types/auth';
import { apiClient } from './apiClient';

export interface InviteMemberPayload {
  email: string;
  name: string;
  role: UserRole;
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

export interface AcceptInvitationPayload {
  token: string;
  password: string;
  confirmPassword: string;
}

class TeamService {
  async listMembers(): Promise<User[]> {
    return apiClient.get<User[]>('/team');
  }

  async inviteMember(payload: InviteMemberPayload): Promise<InvitationSummary> {
    return apiClient.post<InvitationSummary>('/team/invite', payload);
  }

  async validateInvitation(token: string): Promise<ValidateInvitationResult> {
    return apiClient.get<ValidateInvitationResult>('/team/validate-invitation', { params: { token } });
  }

  async acceptInvitation(payload: AcceptInvitationPayload): Promise<User> {
    return apiClient.post<User>('/team/accept-invitation', payload);
  }

  async resendInvitation(invitationId: string): Promise<InvitationSummary> {
    return apiClient.post<InvitationSummary>(`/team/invitations/${encodeURIComponent(invitationId)}/resend`);
  }

  async updateMemberRole(userId: string, role: UserRole): Promise<User> {
    return apiClient.patch<User>(`/team/${encodeURIComponent(userId)}`, { role });
  }

  async removeMember(userId: string): Promise<void> {
    await apiClient.delete(`/team/${encodeURIComponent(userId)}`);
  }
}

export const teamService = new TeamService();
