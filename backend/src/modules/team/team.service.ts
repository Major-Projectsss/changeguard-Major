import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from '../../config/env.js';
import { AppError } from '../../errors/AppError.js';
import { ErrorCodes } from '../../errors/error-codes.js';
import { sendEmail } from '../../services/emailService.js';
import { TeamRepository } from './team.repository.js';
import {
  AcceptInvitationBody,
  InvitationSummary,
  InviteMemberBody,
  TeamMember,
  ValidateInvitationResult,
} from './team.types.js';
import { TeamValidator } from './team.validator.js';
import { UserRole } from '../../types/shared.js';
import { DbUser } from '../../db/index.js';

const INVITATION_TTL_MS = 48 * 60 * 60 * 1000;

function hashInvitationToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toTeamMember(u: DbUser): TeamMember {
  return {
    id: u.id,
    organizationId: u.organization_id,
    name: u.name,
    email: u.email,
    role: u.role,
    isActive: u.is_active,
    status: u.is_active ? 'ACTIVE' : 'INACTIVE',
    createdAt: u.created_at,
    updatedAt: u.updated_at,
  };
}

export class TeamService {
  public static async listMembers(
    organizationId: string
  ): Promise<TeamMember[]> {
    const [users, invitations] = await Promise.all([
      TeamRepository.listByOrg(organizationId),
      TeamRepository.listInvitationsByOrg(organizationId),
    ]);

    const members: TeamMember[] = users.map(toTeamMember);
    const memberByEmail = new Map<string, TeamMember>();
    for (const member of members) {
      memberByEmail.set(member.email.trim().toLowerCase(), member);
    }

    const pendingByEmail = new Map<string, TeamMember>();
    const nowMs = Date.now();

    for (const inv of invitations) {
      if (inv.status === 'ACCEPTED' || inv.status === 'REVOKED') {
        continue;
      }
      const normalizedEmail = inv.email.trim().toLowerCase();
      if (!normalizedEmail) continue;

      const isExpired =
        inv.status === 'EXPIRED' || new Date(inv.expires_at).getTime() <= nowMs;
      const invStatus = isExpired ? 'EXPIRED' : 'PENDING';

      const existingMember = memberByEmail.get(normalizedEmail);
      if (existingMember) {
        if (!existingMember.isActive && existingMember.status !== 'PENDING') {
          existingMember.status = invStatus;
          existingMember.invitationId = inv.id;
          existingMember.invitedAt = inv.created_at;
          existingMember.expiresAt = inv.expires_at;
        }
        continue;
      }

      const existingPending = pendingByEmail.get(normalizedEmail);
      if (existingPending) {
        if (existingPending.status === 'EXPIRED' && invStatus === 'PENDING') {
          pendingByEmail.set(normalizedEmail, {
            id: inv.id,
            organizationId: inv.organization_id,
            name: inv.name,
            email: inv.email,
            role: inv.role,
            isActive: false,
            status: invStatus,
            invitationId: inv.id,
            invitedAt: inv.created_at,
            expiresAt: inv.expires_at,
            createdAt: inv.created_at,
            updatedAt: inv.updated_at,
          });
        }
        continue;
      }

      const pendingMember: TeamMember = {
        id: inv.id,
        organizationId: inv.organization_id,
        name: inv.name,
        email: inv.email,
        role: inv.role,
        isActive: false,
        status: invStatus,
        invitationId: inv.id,
        invitedAt: inv.created_at,
        expiresAt: inv.expires_at,
        createdAt: inv.created_at,
        updatedAt: inv.updated_at,
      };
      pendingByEmail.set(normalizedEmail, pendingMember);
    }

    return [...members, ...pendingByEmail.values()];
  }

  public static async inviteMember(
    organizationId: string,
    body: InviteMemberBody,
    invitedBy: string
  ): Promise<InvitationSummary> {
    const { email, name, role } = body;
    const normalizedEmail = email.toLowerCase().trim();
    const trimmedName = name?.trim() || '';

    if (!normalizedEmail || !trimmedName) {
      throw AppError.badRequest('Name and email are required');
    }

    const existing = await TeamRepository.findByEmail(normalizedEmail, true);

    if (existing && existing.is_active) {
      throw AppError.conflict(
        `User with email ${normalizedEmail} already exists`
      );
    }

    if (existing && !existing.is_active && existing.organization_id !== organizationId) {
      throw AppError.conflict(
        `Email ${normalizedEmail} is already associated with another organization`
      );
    }

    // Revoke any older active pending invitations for the same organization and email.
    await TeamRepository.revokePendingInvitations(organizationId, normalizedEmail);

    // Generate a cryptographically secure invitation token.
    const invitationToken = crypto.randomBytes(32).toString('hex');

    // Store only the SHA-256 hash, never the raw token.
    const tokenHash = hashInvitationToken(invitationToken);

    // Invitation expires after 48 hours.
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS).toISOString();
    const invitation = await TeamRepository.createInvitation({
      organization_id: organizationId,
      name: trimmedName,
      email: normalizedEmail,
      role,
      token_hash: tokenHash,
      status: 'PENDING',
      expires_at: expiresAt,
      invited_by: invitedBy,
    });

    const [organizationName, inviter] = await Promise.all([
      TeamRepository.getOrganizationName(organizationId),
      TeamRepository.findById(invitedBy),
    ]);

    const acceptUrl = `${config.frontendUrl}/accept-invitation?token=${encodeURIComponent(
      invitationToken
    )}`;

    const safeName = escapeHtml(trimmedName);
    const safeOrgName = escapeHtml(organizationName);
    const safeRole = escapeHtml(role);
    const safeInviter = inviter?.name ? escapeHtml(inviter.name) : null;
    const safeAcceptUrl = escapeHtml(acceptUrl);

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; color: #0f172a; line-height: 1.6;">
        <h2 style="margin-bottom: 12px; color: #0f172a;">You are invited to join ${safeOrgName} on ChangeGuard</h2>
        <p>Hello ${safeName},</p>
        <p>
          ${safeInviter ? `<strong>${safeInviter}</strong> has invited you` : 'You have been invited'}
          to join the <strong>${safeOrgName}</strong> workspace on ChangeGuard with the role
          <strong>${safeRole}</strong>.
        </p>
        <p>Click the button below to set your password and activate your account:</p>
        <p style="margin: 24px 0;">
          <a href="${safeAcceptUrl}" style="display: inline-block; background-color: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; padding: 12px 20px; border-radius: 8px;">
            Accept Invitation
          </a>
        </p>
        <p style="font-size: 13px; color: #475569;">
          Or copy and paste this link into your browser:<br />
          <a href="${safeAcceptUrl}" style="color: #2563eb; word-break: break-all;">${safeAcceptUrl}</a>
        </p>
        <p style="font-size: 13px; color: #475569;">
          This invitation link expires in <strong>48 hours</strong> and can only be used once.
          If you did not expect this invitation, you can safely ignore this email.
        </p>
      </div>
    `;

    try {
      await sendEmail({
        to: normalizedEmail,
        subject: `Invitation to join ${organizationName} on ChangeGuard`,
        html,
      });
    } catch (err) {
      // Do not leave a dangling active invitation when email delivery fails.
      await TeamRepository.updateInvitationStatus(invitation.id, 'REVOKED').catch(() => {});
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to send invitation email';
      throw new AppError(502, ErrorCodes.EMAIL_DELIVERY_FAILED, message);
    }

    return {
      id: invitation.id,
      email: invitation.email,
      name: invitation.name,
      role: invitation.role,
      status: invitation.status,
      expiresAt: invitation.expires_at,
    };
  }

  public static async resendInvitation(
    organizationId: string,
    invitationId: string,
    invitedBy: string
  ): Promise<InvitationSummary> {
    const inv = await TeamRepository.findInvitationById(invitationId);
    if (!inv || inv.organization_id !== organizationId) {
      throw AppError.notFound(`Invitation ${invitationId}`);
    }

    if (inv.status === 'ACCEPTED') {
      throw new AppError(
        409,
        ErrorCodes.INVITATION_ALREADY_ACCEPTED,
        'This invitation has already been accepted'
      );
    }

    if (inv.status === 'REVOKED') {
      throw new AppError(
        410,
        ErrorCodes.INVITATION_REVOKED,
        'This invitation has been revoked'
      );
    }

    return this.inviteMember(
      organizationId,
      {
        email: inv.email,
        name: inv.name,
        role: inv.role,
      },
      invitedBy
    );
  }

  public static async validateInvitation(rawToken: string): Promise<ValidateInvitationResult> {
    const trimmedToken = rawToken.trim();
    if (!trimmedToken) {
      throw AppError.validation('Invitation token is required');
    }

    const tokenHash = hashInvitationToken(trimmedToken);
    const invitation = await TeamRepository.findInvitationByTokenHash(tokenHash);

    if (!invitation) {
      return {
        valid: false,
        status: 'INVALID',
        code: ErrorCodes.INVALID_INVITATION,
        message: 'This invitation link is invalid or does not exist.',
      };
    }

    if (invitation.status === 'ACCEPTED') {
      return {
        valid: false,
        status: 'ACCEPTED',
        code: ErrorCodes.INVITATION_ALREADY_ACCEPTED,
        message: 'This invitation has already been accepted. Please sign in with your password.',
      };
    }

    if (invitation.status === 'REVOKED') {
      return {
        valid: false,
        status: 'REVOKED',
        code: ErrorCodes.INVITATION_REVOKED,
        message: 'This invitation has been revoked. Please contact your administrator for a new invitation.',
      };
    }

    if (invitation.status === 'EXPIRED' || new Date(invitation.expires_at).getTime() <= Date.now()) {
      if (invitation.status === 'PENDING') {
        await TeamRepository.updateInvitationStatus(invitation.id, 'EXPIRED');
      }
      return {
        valid: false,
        status: 'EXPIRED',
        code: ErrorCodes.INVITATION_EXPIRED,
        message: 'This invitation link has expired. Please request a new invitation from your administrator.',
      };
    }

    const existingUser = await TeamRepository.findByEmail(invitation.email, true);
    if (existingUser && existingUser.is_active) {
      return {
        valid: false,
        status: 'UNUSABLE',
        code: ErrorCodes.STATE_CONFLICT,
        message: 'An active account with this email address already exists.',
      };
    }

    if (
      existingUser &&
      !existingUser.is_active &&
      existingUser.organization_id !== invitation.organization_id
    ) {
      return {
        valid: false,
        status: 'UNUSABLE',
        code: ErrorCodes.STATE_CONFLICT,
        message: 'This email address is associated with another organization.',
      };
    }

    const organizationName = await TeamRepository.getOrganizationName(invitation.organization_id);

    return {
      valid: true,
      status: 'PENDING',
      message: 'Invitation is valid.',
      invitation: {
        name: invitation.name,
        email: invitation.email,
        role: invitation.role,
        organizationName,
        expiresAt: invitation.expires_at,
      },
    };
  }

  public static async acceptInvitation(body: AcceptInvitationBody): Promise<TeamMember> {
    const trimmedToken = body.token?.trim();
    if (!trimmedToken) {
      throw AppError.validation('Invitation token is required');
    }

    if (body.password !== body.confirmPassword) {
      throw new AppError(
        400,
        ErrorCodes.PASSWORD_MISMATCH,
        'Password and confirm password do not match'
      );
    }

    const passwordCheck = TeamValidator.validatePasswordStrength(body.password);
    if (!passwordCheck.valid) {
      throw new AppError(
        400,
        ErrorCodes.WEAK_PASSWORD,
        passwordCheck.message || 'Password does not meet security requirements'
      );
    }

    const tokenHash = hashInvitationToken(trimmedToken);
    const existingInvitation = await TeamRepository.findInvitationByTokenHash(tokenHash);

    if (!existingInvitation) {
      throw new AppError(404, ErrorCodes.INVALID_INVITATION, 'Invalid invitation token');
    }

    if (existingInvitation.status === 'ACCEPTED') {
      throw new AppError(
        409,
        ErrorCodes.INVITATION_ALREADY_ACCEPTED,
        'This invitation has already been accepted'
      );
    }

    if (existingInvitation.status === 'REVOKED') {
      throw new AppError(410, ErrorCodes.INVITATION_REVOKED, 'This invitation has been revoked');
    }

    if (
      existingInvitation.status === 'EXPIRED' ||
      new Date(existingInvitation.expires_at).getTime() <= Date.now()
    ) {
      if (existingInvitation.status === 'PENDING') {
        await TeamRepository.updateInvitationStatus(existingInvitation.id, 'EXPIRED');
      }
      throw new AppError(410, ErrorCodes.INVITATION_EXPIRED, 'This invitation has expired');
    }

    const existingUser = await TeamRepository.findByEmail(existingInvitation.email, true);
    if (existingUser && existingUser.is_active) {
      throw AppError.conflict(
        `An active account with email ${existingInvitation.email} already exists`
      );
    }
    if (
      existingUser &&
      !existingUser.is_active &&
      existingUser.organization_id !== existingInvitation.organization_id
    ) {
      throw AppError.conflict(
        `Email ${existingInvitation.email} is already associated with another organization`
      );
    }

    const passwordHash = await bcrypt.hash(body.password, 10);
    const { user } = await TeamRepository.acceptInvitationAtomically(tokenHash, passwordHash);

    return toTeamMember(user);
  }

  public static async updateMemberRole(
    userId: string,
    role: UserRole,
    organizationId?: string
  ): Promise<TeamMember> {
    const updated = await TeamRepository.update(
      userId,
      { role },
      organizationId
    );

    if (updated) {
      return toTeamMember(updated);
    }

    if (organizationId) {
      const updatedInv = await TeamRepository.updateInvitationRole(
        userId,
        role,
        organizationId
      );
      if (updatedInv) {
        return {
          id: updatedInv.id,
          organizationId: updatedInv.organization_id,
          name: updatedInv.name,
          email: updatedInv.email,
          role: updatedInv.role,
          isActive: false,
          status: 'PENDING',
          invitationId: updatedInv.id,
          invitedAt: updatedInv.created_at,
          expiresAt: updatedInv.expires_at,
          createdAt: updatedInv.created_at,
          updatedAt: updatedInv.updated_at,
        };
      }
    }

    throw AppError.notFound(`User ${userId}`);
  }

  public static async removeMember(
    userId: string,
    currentUserId: string,
    organizationId?: string
  ): Promise<void> {
    if (userId === currentUserId) {
      throw AppError.badRequest(
        'Admins cannot remove their own account'
      );
    }

    const deleted = await TeamRepository.delete(
      userId,
      organizationId
    );

    if (deleted) {
      return;
    }

    if (organizationId) {
      const inv = await TeamRepository.findInvitationById(userId);
      if (
        inv &&
        inv.organization_id === organizationId &&
        (inv.status === 'PENDING' || inv.status === 'EXPIRED')
      ) {
        await TeamRepository.updateInvitationStatus(inv.id, 'REVOKED');
        return;
      }
    }

    throw AppError.notFound(`User ${userId}`);
  }
}
