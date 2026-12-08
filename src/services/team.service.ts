import { User, UserRole } from '../types/auth';
import { apiClient } from './apiClient';
import { isLiveMode } from '../utils/dataSource';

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

const DEMO_MEMBERS: User[] = [
  {
    id: 'usr-1',
    organizationId: 'org-acme-primary-01',
    name: 'Alex Morgan',
    email: 'platform@acme.corp',
    role: 'PLATFORM_ENGINEER',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'usr-2',
    organizationId: 'org-acme-primary-01',
    name: 'Elena Rostova',
    email: 'sre@acme.corp',
    role: 'SRE',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'usr-3',
    organizationId: 'org-acme-primary-01',
    name: 'David Chen',
    email: 'developer@acme.corp',
    role: 'DEVELOPER',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'usr-4',
    organizationId: 'org-acme-primary-01',
    name: 'Kavita Patel',
    email: 'admin@acme.corp',
    role: 'ADMIN',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'usr-5',
    organizationId: 'org-acme-primary-01',
    name: 'Marcus Vance',
    email: 'approver@acme.corp',
    role: 'APPROVER',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

class TeamService {
  private demoMembers: User[] = [...DEMO_MEMBERS];

  async listMembers(): Promise<User[]> {
    if (isLiveMode()) {
      return apiClient.get<User[]>('/team');
    }
    return Promise.resolve([...this.demoMembers]);
  }

  async inviteMember(payload: InviteMemberPayload): Promise<InvitationSummary | User> {
    if (isLiveMode()) {
      return apiClient.post<InvitationSummary>('/team/invite', payload);
    }

    const member: User = {
      id: `usr-${Date.now()}`,
      organizationId: 'org-acme-primary-01',
      name: payload.name,
      email: payload.email,
      role: payload.role,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.demoMembers.push(member);
    return Promise.resolve(member);
  }

  async validateInvitation(token: string): Promise<ValidateInvitationResult> {
    return apiClient.get<ValidateInvitationResult>('/team/validate-invitation', {
      params: { token },
    });
  }

  async acceptInvitation(payload: AcceptInvitationPayload): Promise<User> {
    return apiClient.post<User>('/team/accept-invitation', payload);
  }

  async resendInvitation(invitationId: string): Promise<InvitationSummary> {
    return apiClient.post<InvitationSummary>(
      `/team/invitations/${encodeURIComponent(invitationId)}/resend`
    );
  }

  async updateMemberRole(userId: string, role: UserRole): Promise<User> {
    if (isLiveMode()) {
      return apiClient.patch<User>(`/team/${encodeURIComponent(userId)}`, { role });
    }

    const idx = this.demoMembers.findIndex(m => m.id === userId);
    if (idx === -1) {
      throw new Error(`Member "${userId}" not found in demo data.`);
    }
    this.demoMembers[idx] = {
      ...this.demoMembers[idx],
      role,
      updatedAt: new Date().toISOString(),
    };
    return Promise.resolve(this.demoMembers[idx]);
  }

  async removeMember(userId: string): Promise<void> {
    if (isLiveMode()) {
      await apiClient.delete(`/team/${encodeURIComponent(userId)}`);
      return;
    }

    this.demoMembers = this.demoMembers.filter(m => m.id !== userId);
  }
}

export const teamService = new TeamService();
