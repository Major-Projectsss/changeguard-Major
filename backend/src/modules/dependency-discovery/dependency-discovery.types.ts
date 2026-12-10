
export type DependencyKind =
  | 'INTERNAL_MODULE'
  | 'PACKAGE'
  | 'DATABASE'
  | 'HTTP_SERVICE'
  | 'QUEUE'
  | 'CACHE'
  | 'API_GATEWAY'
  | 'THIRD_PARTY'
  | 'UNKNOWN';

export type EvidenceType =
  | 'SOURCE_IMPORT'
  | 'PACKAGE_MANIFEST'
  | 'DATABASE_CLIENT'
  | 'DATABASE_CONFIG'
  | 'HTTP_CLIENT'
  | 'HTTP_ENDPOINT'
  | 'QUEUE_CLIENT'
  | 'CACHE_CLIENT'
  | 'INFRASTRUCTURE_MANIFEST'
  | 'INTEGRATION_VERIFICATION';

export type EvidenceClassification =
  | 'VERIFIED'
  | 'CONFIGURED'
  | 'INFERRED'
  | 'SIMULATED'
  | 'UNRESOLVED';

export type ReviewStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED';

export interface DependencyEvidence {
  evidenceType: EvidenceType;
  sourceFile: string;
  observedValue: string;
  classification: EvidenceClassification;
  details?: Record<string, string | number | boolean | null>;
}

export interface DependencyDiscoveryRecord {
  id: string;
  organizationId: string;
  serviceId: string;
  repositoryPath: string;

  sourceFile: string;
  target: string;
  dependencyKind: DependencyKind;

  evidence: DependencyEvidence[];
  reviewStatus: ReviewStatus;

  fingerprint: string;

  firstSeenAt: string;
  lastSeenAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedByEmail?: string;
  reviewNote?: string;
}

export interface DependencyDiscoveryListFilters {
  serviceId?: string;
  reviewStatus?: ReviewStatus;
  dependencyKind?: DependencyKind;
  search?: string;
}

export interface DependencyDiscoveryStatusCounts {
  pending: number;
  approved: number;
  rejected: number;
}

export interface DependencyDiscoveryListResult {
  records: DependencyDiscoveryRecord[];
  counts: DependencyDiscoveryStatusCounts;
}

export interface ReviewDependencyInput {
  organizationId: string;
  discoveryId: string;
  decision: 'APPROVED' | 'REJECTED';
  note?: string;
  actor: {
    id: string;
    name: string;
    email?: string;
  };
}

export interface ScanRegisteredServiceInput {
  organizationId: string;
  serviceId: string;
  branch?: string;
  installationId?: string;
}

export interface DependencyDiscoveryScanResult {
  organizationId: string;
  serviceId: string;
  repositoryPath: string;
  scannedFiles: number;
  findingsCreated: number;
  findingsUpdated: number;
  errors: string[];
  source?: 'LOCAL' | 'GITHUB';
  repository?: string;
  branch?: string;
  truncated?: boolean;
}
