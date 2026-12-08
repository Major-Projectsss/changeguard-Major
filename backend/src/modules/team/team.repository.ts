
import { db, DbUser, DbInvitation } from '../../db/index.js';

export class TeamRepository {
  public static async listByOrg(organizationId: string): Promise<DbUser[]> {
    return db.listUsersByOrg(organizationId);
  }

  public static async findByEmail(email: string, includeInactive = false): Promise<DbUser | null> {
    return db.findUserByEmail(email, includeInactive);
  }

  public static async findById(id: string): Promise<DbUser | null> {
    return db.findUserById(id);
  }

  public static async create(
    data: Omit<DbUser, 'id' | 'created_at' | 'updated_at'>
  ): Promise<DbUser> {
    return db.createUser(data);
  }

  public static async createInvitation(
    data: Omit<DbInvitation, 'id' | 'created_at' | 'updated_at'>
  ): Promise<DbInvitation> {
    return db.createInvitation(data);
  }

  public static async findInvitationByTokenHash(tokenHash: string): Promise<DbInvitation | null> {
    return db.findInvitationByTokenHash(tokenHash);
  }

  public static async findInvitationById(id: string): Promise<DbInvitation | null> {
    return db.findInvitationById(id);
  }

  public static async listInvitationsByOrg(organizationId: string): Promise<DbInvitation[]> {
    return db.listInvitationsByOrg(organizationId);
  }

  public static async updateInvitationStatus(
    id: string,
    status: DbInvitation['status']
  ): Promise<DbInvitation | null> {
    return db.updateInvitationStatus(id, status);
  }

  public static async updateInvitationRole(
    id: string,
    role: DbUser['role'],
    organizationId: string
  ): Promise<DbInvitation | null> {
    return db.updateInvitationRole(id, role, organizationId);
  }

  public static async revokePendingInvitations(organizationId: string, email: string): Promise<number> {
    return db.revokePendingInvitations(organizationId, email);
  }

  public static async acceptInvitationAtomically(
    tokenHash: string,
    passwordHash: string
  ): Promise<{ invitation: DbInvitation; user: DbUser }> {
    return db.acceptInvitationAtomically(tokenHash, passwordHash);
  }

  public static async getOrganizationName(organizationId: string): Promise<string> {
    const [org, settings] = await Promise.all([
      db.getOrganization(organizationId),
      db.getSettings(organizationId),
    ]);
    if (org?.name) return org.name;
    if (settings?.general?.orgName && settings.general.orgName !== 'ChangeGuard Organization') {
      return settings.general.orgName;
    }
    return 'ChangeGuard';
  }

  public static async update(
    id: string,
    updates: Partial<DbUser>,
    orgId?: string
  ): Promise<DbUser | null> {
    return db.updateUser(id, updates, orgId);
  }

  public static async delete(
    id: string,
    orgId?: string
  ): Promise<boolean> {
    return db.deleteUser(id, orgId);
  }
}
