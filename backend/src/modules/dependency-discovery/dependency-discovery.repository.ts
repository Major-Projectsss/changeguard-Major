
import { db } from '../../db/index.js';
import type { DependencyDiscoveryRecord } from './dependency-discovery.types.js';

export class DependencyDiscoveryRepository {
  static async upsert(
    record: DependencyDiscoveryRecord
  ): Promise<DependencyDiscoveryRecord> {
    return db.upsertDependencyDiscovery(record);
  }

  static async list(
    organizationId: string,
    filters?: {
      serviceId?: string;
      reviewStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
    }
  ): Promise<DependencyDiscoveryRecord[]> {
    return db.listDependencyDiscoveries(organizationId, filters);
  }

  static async findById(
    id: string,
    organizationId: string
  ): Promise<DependencyDiscoveryRecord | null> {
    return db.getDependencyDiscoveryById(id, organizationId);
  }

  static async review(
    id: string,
    organizationId: string,
    status: 'APPROVED' | 'REJECTED',
    reviewedBy: string
  ): Promise<DependencyDiscoveryRecord | null> {
    return db.reviewDependencyDiscovery(
      id,
      organizationId,
      status,
      reviewedBy
    );
  }
}
