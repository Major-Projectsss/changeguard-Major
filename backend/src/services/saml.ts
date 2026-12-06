import { db, DbUser } from '../db/index.js';

export interface SamlProfile {
  nameID: string;
  email: string;
  displayName: string;
  roles?: string[];
}

export class SamlService {
  // SAML assertion parser & SSO identity provisioner
  public static async processSamlResponse(
    samlResponseEncoded: string,
    orgId?: string
  ): Promise<{ user: DbUser; isNewUser: boolean }> {
    let email = '';
    let name = '';

    try {
      const decoded = Buffer.from(samlResponseEncoded, 'base64').toString('utf8');
      const emailMatch = decoded.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/);
      if (emailMatch) {
        email = emailMatch[1].toLowerCase();
      }
      const nameMatch =
        decoded.match(/<(?:[^:>]+:)?DisplayName[^>]*>([^<]+)<\/(?:[^:>]+:)?DisplayName>/i) ||
        decoded.match(/displayName["']?\s*[:=]\s*["']?([^"'\n<]+)/i);
      if (nameMatch && nameMatch[1].trim()) {
        name = nameMatch[1].trim();
      }
    } catch {
      throw new Error('Malformed SAML response payload');
    }

    if (!email) {
      throw new Error('SAML response does not contain a valid user email');
    }

    const derivedName = name || email.split('@')[0];

    let existing = await db.findUserByEmail(email);
    let isNewUser = false;

    if (!existing) {
      const resolvedOrgId =
        (orgId && orgId.trim()) ||
        db.organizations[0]?.id ||
        'default-org';

      existing = await db.createUser({
        organization_id: resolvedOrgId,
        name: derivedName,
        email,
        password_hash: null,
        role: 'DEVELOPER',
        is_active: true,
        sso_subject: `saml_${email}`,
      });
      isNewUser = true;
    }

    return { user: existing, isNewUser };
  }
}