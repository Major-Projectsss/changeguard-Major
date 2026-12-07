import {
  AcceptInvitationBody,
  InviteMemberBody,
  UpdateRoleBody,
  ValidateInvitationQuery,
} from './team.types.js';
import { UserRole } from '../../types/shared.js';

const VALID_ROLES: UserRole[] = ['ADMIN', 'PLATFORM_ENGINEER', 'SRE', 'DEVELOPER', 'APPROVER'];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class TeamValidator {
  public static validateInvite(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as InviteMemberBody;
    const errors: string[] = [];

    if (!body || typeof body !== 'object') {
      return { valid: false, errors: ['Request body must be an object'] };
    }

    if (!body.email || typeof body.email !== 'string' || !EMAIL_REGEX.test(body.email.trim())) {
      errors.push('Valid email is required');
    }

    if (!body.name || typeof body.name !== 'string' || !body.name.trim()) {
      errors.push('Name is required');
    }

    if (!body.role || !VALID_ROLES.includes(body.role)) {
      errors.push(`Role must be one of: ${VALID_ROLES.join(', ')}`);
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  public static validateUpdateRole(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as UpdateRoleBody;
    if (!body || !body.role || !VALID_ROLES.includes(body.role)) {
      return { valid: false, errors: [`Role must be one of: ${VALID_ROLES.join(', ')}`] };
    }
    return { valid: true };
  }

  public static validateTokenQuery(data: unknown): { valid: boolean; errors?: string[] } {
    const query = data as ValidateInvitationQuery;
    if (!query || typeof query.token !== 'string' || !query.token.trim()) {
      return { valid: false, errors: ['Invitation token query parameter is required'] };
    }
    return { valid: true };
  }

  public static validateAcceptInvitation(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as AcceptInvitationBody;
    const errors: string[] = [];

    if (!body || typeof body !== 'object') {
      return { valid: false, errors: ['Request body must be an object'] };
    }

    if (!body.token || typeof body.token !== 'string' || !body.token.trim()) {
      errors.push('Invitation token is required');
    }

    if (typeof body.password !== 'string' || !body.password) {
      errors.push('Password is required');
    }

    if (typeof body.confirmPassword !== 'string' || !body.confirmPassword) {
      errors.push('Password confirmation is required');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  public static validatePasswordStrength(password: string): { valid: boolean; message?: string } {
    if (typeof password !== 'string' || password.length < 8) {
      return { valid: false, message: 'Password must be at least 8 characters long' };
    }
    if (password.length > 128) {
      return { valid: false, message: 'Password must not exceed 128 characters' };
    }
    if (!/[A-Z]/.test(password)) {
      return { valid: false, message: 'Password must include at least one uppercase letter' };
    }
    if (!/[a-z]/.test(password)) {
      return { valid: false, message: 'Password must include at least one lowercase letter' };
    }
    if (!/[0-9]/.test(password)) {
      return { valid: false, message: 'Password must include at least one number' };
    }
    if (!/[^A-Za-z0-9]/.test(password)) {
      return { valid: false, message: 'Password must include at least one special character' };
    }
    return { valid: true };
  }
}
