
import { db } from '../../db/index.js';
import type {
  DependencyDiscoveryListFilters,
  DependencyDiscoveryRecord,
  DependencyDiscoveryStatusCounts,
  ReviewStatus,
} from './dependency-discovery.types.js';

export class DependencyDiscoveryRepository {
  static async upsert(
    record: DependencyDiscoveryRecord
  ): Promise<DependencyDiscoveryRecord> {
    return db.upsertDependencyDiscovery(record);
  }

  static async list(
    organizationId: string,
    filters?: DependencyDiscoveryListFilters
  ): Promise<DependencyDiscoveryRecord[]> {
    return db.listDependencyDiscoveries(organizationId, filters);
  }

  static async counts(
    organizationId: string,
    filters?: Omit<DependencyDiscoveryListFilters, 'reviewStatus'>
  ): Promise<DependencyDiscoveryStatusCounts> {
    return db.getDependencyDiscoveryCounts(organizationId, filters);
  }

  static async findById(
    id: string,
    organizationId: string
  ): Promise<DependencyDiscoveryRecord | null> {
    return db.getDependencyDiscoveryById(id, organizationId);
  }

  static async updateReviewStatus(params: {
    id: string;
    organizationId: string;
    expectedCurrentStatus: ReviewStatus;
    reviewStatus: ReviewStatus;
    reviewedAt?: string;
    reviewedBy?: string;
    reviewedByName?: string;
    reviewedByEmail?: string;
    reviewNote?: string;
    clearReviewMetadata?: boolean;
  }): Promise<DependencyDiscoveryRecord | null> {
    return db.updateDependencyDiscoveryReview(params);
  }
}
