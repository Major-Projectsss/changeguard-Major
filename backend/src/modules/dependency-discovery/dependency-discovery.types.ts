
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
}

export interface DependencyDiscoveryScanResult {
  organizationId: string;
  serviceId: string;
  repositoryPath: string;
  scannedFiles: number;
  findingsCreated: number;
  findingsUpdated: number;
  errors: string[];
}
