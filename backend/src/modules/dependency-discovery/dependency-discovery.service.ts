
import crypto from 'node:crypto';
import path from 'node:path';

import { db } from '../../db/index.js';
import { AppError } from '../../errors/AppError.js';
import { AuditWriter } from '../../services/auditWriter.js';
import { githubAppClient } from '../../services/githubAppClient.js';
import { ServicesRepository } from '../services/services.repository.js';
import { DependencyDiscoveryRepository } from './dependency-discovery.repository.js';
import {
  DiscoveredDependency,
  isScannableSourceFile,
  ScannableSourceFile,
  scanRepository,
  scanSourceFiles,
} from './dependency-scanner.js';

import type {
  DependencyDiscoveryListFilters,
  DependencyDiscoveryListResult,
  DependencyDiscoveryRecord,
  DependencyDiscoveryScanResult,
  ReviewDependencyInput,
  ScanRegisteredServiceInput,
} from './dependency-discovery.types.js';

const MAX_BLOB_SIZE_BYTES = 1024 * 1024; // 1 MiB per source file
const BLOB_FETCH_CONCURRENCY = 8;

interface ParsedGitHubRepo {
  owner: string;
  repo: string;
  fullName: string;
}

function parseGitHubRepository(rawRepository: string): ParsedGitHubRepo {
  const trimmed = rawRepository.trim();
  const stripped = trimmed
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = stripped
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (parts.length !== 2) {
    throw AppError.badRequest(
      `Service repository '${rawRepository}' must be in GitHub 'owner/repo' format`
    );
  }

  const [owner, repo] = parts;
  return {
    owner,
    repo,
    fullName: `${owner}/${repo}`.toLowerCase(),
  };
}

export class DependencyDiscoveryService {
  private static async persistScanResult(params: {
    organizationId: string;
    serviceId: string;
    repositoryPath: string;
    scannedFiles: number;
    dependencies: DiscoveredDependency[];
    initialErrors?: string[];
    source?: 'LOCAL' | 'GITHUB';
    repository?: string;
    branch?: string;
    truncated?: boolean;
    evidenceDetails?: Record<string, unknown>;
  }): Promise<DependencyDiscoveryScanResult> {
    const {
      organizationId,
      serviceId,
      repositoryPath,
      scannedFiles,
      dependencies,
      initialErrors = [],
      source,
      repository,
      branch,
      truncated,
      evidenceDetails,
    } = params;

    const existingRecords = await DependencyDiscoveryRepository.list(
      organizationId,
      { serviceId }
    );

    const existingFingerprints = new Set(
      existingRecords.map((record) => record.fingerprint)
    );

    let findingsCreated = 0;
    let findingsUpdated = 0;
    const errors = [...initialErrors];

    for (const dependency of dependencies) {
      const normalizedSource = dependency.sourceFile.split(path.sep).join('/');
      const normalizedTarget = dependency.target;

      const fingerprint = crypto
        .createHash('sha256')
        .update([
          organizationId,
          serviceId,
          normalizedSource,
          dependency.kind,
          normalizedTarget,
        ].join('|'))
        .digest('hex');

      const wasExisting = existingFingerprints.has(fingerprint);
      const now = new Date().toISOString();

      const record: DependencyDiscoveryRecord = {
        id: crypto.randomUUID(),
        organizationId,
        serviceId,
        repositoryPath,
        sourceFile: normalizedSource,
        target: normalizedTarget,
        dependencyKind: dependency.kind,
        evidence: [
          {
            evidenceType: 'SOURCE_IMPORT',
            sourceFile: normalizedSource,
            observedValue: normalizedTarget,
            classification: 'INFERRED',
            details: {
              scannerConfidence: dependency.confidence,
              ...(evidenceDetails || {}),
            },
          },
        ],
        reviewStatus: 'PENDING',
        fingerprint,
        firstSeenAt: now,
        lastSeenAt: now,
      };

      await DependencyDiscoveryRepository.upsert(record);

      if (wasExisting) {
        findingsUpdated++;
      } else {
        findingsCreated++;
        existingFingerprints.add(fingerprint);
      }
    }

    return {
      organizationId,
      serviceId,
      repositoryPath,
      scannedFiles,
      findingsCreated,
      findingsUpdated,
      errors,
      ...(source ? { source } : {}),
      ...(repository ? { repository } : {}),
      ...(branch ? { branch } : {}),
      ...(truncated !== undefined ? { truncated } : {}),
    };
  }

  static async scanServiceRepository(input: {
    organizationId: string;
    serviceId: string;
    repositoryPath: string;
  }): Promise<DependencyDiscoveryScanResult> {
    const organizationId = input.organizationId?.trim();
    const serviceId = input.serviceId?.trim();
    const repositoryPath = input.repositoryPath?.trim();

    if (!organizationId || !serviceId || !repositoryPath) {
      throw new Error(
        'organizationId, serviceId and repositoryPath are required'
      );
    }

    const scan = await scanRepository(repositoryPath);

    return this.persistScanResult({
      organizationId,
      serviceId,
      repositoryPath: scan.repositoryPath,
      scannedFiles: scan.scannedFiles,
      dependencies: scan.dependencies,
      initialErrors: scan.errors,
      source: 'LOCAL',
    });
  }

  static async scanRegisteredService(
    input: ScanRegisteredServiceInput,
    actor?: { id: string; name: string; email?: string }
  ): Promise<DependencyDiscoveryScanResult> {
    const organizationId = input.organizationId?.trim();
    const serviceId = input.serviceId?.trim();

    if (!organizationId || !serviceId) {
      throw AppError.badRequest('organizationId and serviceId are required');
    }

    const service = await ServicesRepository.findById(serviceId, organizationId);
    if (!service) {
      throw AppError.notFound(`Service ${serviceId} in organization`);
    }

    const mappingByService = await db.findGitHubRepositoryByServiceId(
      organizationId,
      service.id
    );
    const rawRepository = service.repository?.trim() || mappingByService?.fullName;

    if (!rawRepository) {
      throw AppError.badRequest(
        `Service '${service.id}' does not have a GitHub repository configured`
      );
    }

    const parsedRepo = parseGitHubRepository(rawRepository);
    const repoMapping =
      (mappingByService &&
        mappingByService.fullName === parsedRepo.fullName &&
        mappingByService) ||
      (await db.findGitHubRepositoryMapping(parsedRepo.fullName, organizationId));

    if (repoMapping && repoMapping.organizationId !== organizationId) {
      throw AppError.notFound(`GitHub repository mapping for ${parsedRepo.fullName}`);
    }

    const resolvedInstallationId =
      await githubAppClient.resolveInstallationIdForRepository(
        parsedRepo.owner,
        parsedRepo.repo,
        input.installationId?.trim() || repoMapping?.installationId
      );

    const repoMeta = await githubAppClient.getRepository(
      parsedRepo.owner,
      parsedRepo.repo,
      resolvedInstallationId
    );

    const targetBranch =
      input.branch?.trim() ||
      repoMeta.default_branch?.trim() ||
      repoMapping?.defaultBranch?.trim() ||
      'main';

    const treeResponse = await githubAppClient.getRepositoryTree(
      parsedRepo.owner,
      parsedRepo.repo,
      targetBranch,
      resolvedInstallationId
    );

    const initialErrors: string[] = [];
    if (treeResponse.truncated) {
      initialErrors.push(
        `GitHub git tree for ${parsedRepo.fullName}@${targetBranch} was truncated by the GitHub API; results may be incomplete`
      );
    }

    const scannableEntries = treeResponse.tree.filter((entry) => {
      if (entry.type !== 'blob' || !entry.path || !entry.sha) {
        return false;
      }
      if (!isScannableSourceFile(entry.path)) {
        return false;
      }
      if (typeof entry.size === 'number' && entry.size > MAX_BLOB_SIZE_BYTES) {
        initialErrors.push(
          `Skipped ${entry.path}: file size ${entry.size} bytes exceeds ${MAX_BLOB_SIZE_BYTES} byte limit`
        );
        return false;
      }
      return true;
    });

    const sourceFiles: ScannableSourceFile[] = new Array(scannableEntries.length);
    let cursor = 0;
    const workerCount = Math.min(BLOB_FETCH_CONCURRENCY, scannableEntries.length);

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < scannableEntries.length) {
          const currentIndex = cursor++;
          const entry = scannableEntries[currentIndex];
          const content = await githubAppClient.getBlobContent(
            parsedRepo.owner,
            parsedRepo.repo,
            entry.sha,
            resolvedInstallationId
          );
          sourceFiles[currentIndex] = {
            path: entry.path,
            content,
          };
        }
      })
    );

    const scanned = scanSourceFiles(sourceFiles);
    const repositoryLabel = `github://${parsedRepo.fullName}@${targetBranch}`;

    const result = await this.persistScanResult({
      organizationId,
      serviceId: service.id,
      repositoryPath: repositoryLabel,
      scannedFiles: scanned.scannedFiles,
      dependencies: scanned.dependencies,
      initialErrors,
      source: 'GITHUB',
      repository: parsedRepo.fullName,
      branch: targetBranch,
      truncated: treeResponse.truncated,
      evidenceDetails: {
        source: 'GITHUB',
        repository: parsedRepo.fullName,
        branch: targetBranch,
      },
    });

    await AuditWriter.record({
      organizationId,
      actor: actor
        ? {
            id: actor.id,
            name: actor.name,
            type: 'USER',
            email: actor.email,
          }
        : {
            id: 'system',
            name: 'ChangeGuard Discovery',
            type: 'SYSTEM',
          },
      action: 'DEPENDENCY_DISCOVERY_SCAN',
      actionTitle: `Discovered dependencies for service ${service.name} from ${parsedRepo.fullName}`,
      resource: {
        type: 'SERVICE',
        id: service.id,
        name: service.name,
      },
      result: result.truncated ? 'WARNING' : 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `Scanned ${result.scannedFiles} files from ${parsedRepo.fullName}@${targetBranch} (${result.findingsCreated} created, ${result.findingsUpdated} updated)`,
      metadata: {
        repository: parsedRepo.fullName,
        branch: targetBranch,
        scannedFiles: result.scannedFiles,
        findingsCreated: result.findingsCreated,
        findingsUpdated: result.findingsUpdated,
        truncated: Boolean(result.truncated),
      },
    });

    return result;
  }

  static async listByService(
    organizationId: string,
    serviceId: string,
    filters?: Omit<DependencyDiscoveryListFilters, 'serviceId'>
  ): Promise<DependencyDiscoveryListResult> {
    const normalizedOrgId = organizationId?.trim();
    const normalizedServiceId = serviceId?.trim();

    if (!normalizedOrgId || !normalizedServiceId) {
      throw AppError.badRequest('organizationId and serviceId are required');
    }

    const service = await ServicesRepository.findById(
      normalizedServiceId,
      normalizedOrgId
    );
    if (!service) {
      throw AppError.notFound(`Service ${normalizedServiceId} in organization`);
    }

    const listFilters: DependencyDiscoveryListFilters = {
      serviceId: service.id,
      reviewStatus: filters?.reviewStatus,
      dependencyKind: filters?.dependencyKind,
      search: filters?.search,
    };
    const countFilters: Omit<DependencyDiscoveryListFilters, 'reviewStatus'> = {
      serviceId: service.id,
      dependencyKind: filters?.dependencyKind,
      search: filters?.search,
    };

    const [records, counts] = await Promise.all([
      DependencyDiscoveryRepository.list(normalizedOrgId, listFilters),
      DependencyDiscoveryRepository.counts(normalizedOrgId, countFilters),
    ]);

    return { records, counts };
  }

  static async listDiscoveredDependencies(
    organizationId: string,
    filters?: DependencyDiscoveryListFilters
  ): Promise<DependencyDiscoveryListResult> {
    const normalizedOrgId = organizationId?.trim();
    if (!normalizedOrgId) {
      throw AppError.badRequest('organizationId is required');
    }

    const normalizedServiceId = filters?.serviceId?.trim() || undefined;
    const listFilters: DependencyDiscoveryListFilters = {
      serviceId: normalizedServiceId,
      reviewStatus: filters?.reviewStatus,
      dependencyKind: filters?.dependencyKind,
      search: filters?.search,
    };
    const countFilters: Omit<DependencyDiscoveryListFilters, 'reviewStatus'> = {
      serviceId: normalizedServiceId,
      dependencyKind: filters?.dependencyKind,
      search: filters?.search,
    };

    const [records, counts] = await Promise.all([
      DependencyDiscoveryRepository.list(normalizedOrgId, listFilters),
      DependencyDiscoveryRepository.counts(normalizedOrgId, countFilters),
    ]);

    return { records, counts };
  }

  static async getById(
    organizationId: string,
    discoveryId: string
  ): Promise<DependencyDiscoveryRecord> {
    const normalizedOrgId = organizationId?.trim();
    const normalizedId = discoveryId?.trim();

    if (!normalizedOrgId || !normalizedId) {
      throw AppError.badRequest('organizationId and discoveryId are required');
    }

    const record = await DependencyDiscoveryRepository.findById(
      normalizedId,
      normalizedOrgId
    );
    if (!record) {
      throw AppError.notFound(`Discovered dependency ${normalizedId}`);
    }

    return record;
  }

  static async reviewDependency(
    input: ReviewDependencyInput
  ): Promise<DependencyDiscoveryRecord> {
    const normalizedOrgId = input.organizationId?.trim();
    const normalizedId = input.discoveryId?.trim();
    const actorId = input.actor?.id?.trim();
    const actorName = input.actor?.name?.trim();
    const actorEmail = input.actor?.email?.trim() || undefined;

    if (!normalizedOrgId || !normalizedId) {
      throw AppError.badRequest('organizationId and discoveryId are required');
    }
    if (!actorId || !actorName) {
      throw AppError.badRequest('Authenticated reviewer identity is required');
    }
    if (input.decision !== 'APPROVED' && input.decision !== 'REJECTED') {
      throw AppError.badRequest('Review decision must be APPROVED or REJECTED');
    }

    let normalizedNote: string | undefined;
    if (input.note !== undefined) {
      if (typeof input.note !== 'string') {
        throw AppError.badRequest('Review note must be a string');
      }
      const trimmed = input.note.trim();
      if (trimmed.length > 500) {
        throw AppError.badRequest('Review note must not exceed 500 characters');
      }
      if (trimmed.length > 0) {
        normalizedNote = trimmed;
      }
    }

    const reviewedAt = new Date().toISOString();
    const updated = await DependencyDiscoveryRepository.updateReviewStatus({
      id: normalizedId,
      organizationId: normalizedOrgId,
      expectedCurrentStatus: 'PENDING',
      reviewStatus: input.decision,
      reviewedAt,
      reviewedBy: actorId,
      reviewedByName: actorName,
      reviewedByEmail: actorEmail,
      reviewNote: normalizedNote,
    });

    if (!updated) {
      const existing = await DependencyDiscoveryRepository.findById(
        normalizedId,
        normalizedOrgId
      );
      if (!existing) {
        throw AppError.notFound(`Discovered dependency ${normalizedId}`);
      }
      throw AppError.conflict(
        `Discovered dependency '${normalizedId}' has already been ${existing.reviewStatus} and cannot be overwritten`
      );
    }

    const service = await ServicesRepository.findById(
      updated.serviceId,
      normalizedOrgId
    );
    const action =
      input.decision === 'APPROVED'
        ? 'DEPENDENCY_DISCOVERY_APPROVED'
        : 'DEPENDENCY_DISCOVERY_REJECTED';

    try {
      await AuditWriter.record(
        {
          organizationId: normalizedOrgId,
          actor: {
            id: actorId,
            name: actorName,
            type: 'USER',
            email: actorEmail,
          },
          action,
          actionTitle: `${input.decision === 'APPROVED' ? 'Approved' : 'Rejected'} discovered dependency ${updated.target}`,
          resource: {
            type: 'SERVICE',
            id: updated.serviceId,
            name: service?.name || updated.serviceId,
          },
          result: 'SUCCESS',
          source: 'WEB_CONSOLE',
          details: `${input.decision} ${updated.dependencyKind} dependency '${updated.target}' from ${updated.sourceFile}${normalizedNote ? ` (note: ${normalizedNote})` : ''}`,
          metadata: {
            discoveryId: updated.id,
            serviceId: updated.serviceId,
            sourceFile: updated.sourceFile,
            target: updated.target,
            dependencyKind: updated.dependencyKind,
            previousStatus: 'PENDING',
            reviewStatus: updated.reviewStatus,
            reviewedAt: updated.reviewedAt,
            reviewedBy: updated.reviewedBy,
            ...(normalizedNote ? { reviewNote: normalizedNote } : {}),
          },
        },
        { strict: true }
      );
    } catch (auditError) {
      let rollbackSucceeded = false;
      try {
        const rolledBack = await DependencyDiscoveryRepository.updateReviewStatus({
          id: normalizedId,
          organizationId: normalizedOrgId,
          expectedCurrentStatus: input.decision,
          reviewStatus: 'PENDING',
          clearReviewMetadata: true,
        });
        rollbackSucceeded = Boolean(rolledBack);
      } catch {
        rollbackSucceeded = false;
      }

      const detail =
        auditError instanceof Error ? auditError.message : String(auditError);

      if (rollbackSucceeded) {
        throw AppError.internal(
          `Audit logging failed after dependency review; review change was rolled back (${detail})`,
          {
            consistencyStatus: 'ROLLED_BACK',
            discoveryId: updated.id,
            rollbackSucceeded: true,
          }
        );
      }

      throw AppError.internal(
        `Consistency failure: dependency review updated to ${updated.reviewStatus} in database, but audit logging and rollback both failed (${detail})`,
        {
          consistencyStatus: 'DIVERGED',
          discoveryId: updated.id,
          rollbackSucceeded: false,
        }
      );
    }

    return updated;
  }
}
