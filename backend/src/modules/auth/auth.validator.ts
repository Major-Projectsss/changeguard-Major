import { LoginRequestBody, SsoCallbackBody } from './auth.types.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class AuthValidator {
  public static validateLogin(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as LoginRequestBody;
    const errors: string[] = [];

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { valid: false, errors: ['Request body must be an object'] };
    }

    if (typeof body.email !== 'string' || !body.email.trim()) {
      errors.push('Email is required');
    } else if (!EMAIL_REGEX.test(body.email.trim())) {
      errors.push('Valid email is required');
    }

    if (body.ssoToken !== undefined) {
      if (typeof body.ssoToken !== 'string' || !body.ssoToken.trim()) {
        errors.push('ssoToken must be a non-empty string');
      }
    } else if (typeof body.password !== 'string' || body.password.length === 0) {
      errors.push('Password is required when ssoToken is not provided');
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  public static validateSso(data: unknown): { valid: boolean; errors?: string[] } {
    const body = data as SsoCallbackBody;
    if (!body || typeof body !== 'object' || Array.isArray(body) || !body.SAMLResponse || typeof body.SAMLResponse !== 'string') {
      return { valid: false, errors: ['SAMLResponse is required'] };
    }
    return { valid: true };
  }
}
