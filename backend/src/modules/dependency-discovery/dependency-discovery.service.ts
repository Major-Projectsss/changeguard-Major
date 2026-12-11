
import crypto from 'node:crypto';
import path from 'node:path';

import { scanRepository } from './dependency-scanner.js';
import { DependencyDiscoveryRepository } from './dependency-discovery.repository.js';
import { AuditWriter } from '../../services/auditWriter.js';
import { AppError } from '../../errors/AppError.js';

import type {
  DependencyDiscoveryRecord,
  DependencyDiscoveryScanResult,
} from './dependency-discovery.types.js';

export class DependencyDiscoveryService {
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

    const existingRecords = await DependencyDiscoveryRepository.list(
      organizationId,
      { serviceId }
    );

    const existingFingerprints = new Set(
      existingRecords.map((record) => record.fingerprint)
    );

    let findingsCreated = 0;
    let findingsUpdated = 0;
    const errors = [...scan.errors];

    for (const dependency of scan.dependencies) {
      const normalizedSource = dependency.sourceFile
        .split(path.sep)
        .join('/');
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
        repositoryPath: scan.repositoryPath,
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
            },
          },
        ],
        reviewStatus: 'PENDING',
        fingerprint,
        firstSeenAt: now,
        lastSeenAt: now,
      };

      try {
        await DependencyDiscoveryRepository.upsert(record);

        if (wasExisting) {
          findingsUpdated++;
        } else {
          findingsCreated++;
          existingFingerprints.add(fingerprint);
        }
      } catch (error) {
        errors.push(
          `Failed to persist ${normalizedSource} -> ${normalizedTarget}: ${String(error)}`
        );
      }
    }

    return {
      organizationId,
      serviceId,
      repositoryPath: scan.repositoryPath,
      scannedFiles: scan.scannedFiles,
      findingsCreated,
      findingsUpdated,
      errors,
    };
  }

  static async listDependencies(
    organizationId: string,
    filters?: {
      serviceId?: string;
      reviewStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
    }
  ) {
    return DependencyDiscoveryRepository.list(organizationId, filters);
  }

  static async reviewDependency(input: {
    id: string;
    organizationId: string;
    status: 'APPROVED' | 'REJECTED';
    reviewer: {
      id: string;
      name: string;
      email: string;
    };
  }) {
    const existing = await DependencyDiscoveryRepository.findById(
      input.id,
      input.organizationId
    );

    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Dependency not found');
    }

    if (existing.reviewStatus !== 'PENDING') {
      throw new AppError(
        409,
        'CONFLICT',
        'Dependency has already been reviewed'
      );
    }

    const reviewed = await DependencyDiscoveryRepository.review(
      input.id,
      input.organizationId,
      input.status,
      input.reviewer.id
    );

    if (!reviewed || reviewed.reviewStatus !== input.status) {
      throw new AppError(
        409,
        'CONFLICT',
        'Dependency review could not be completed'
      );
    }

    await AuditWriter.record({
      organizationId: input.organizationId,
      actor: {
        id: input.reviewer.id,
        name: input.reviewer.name,
        email: input.reviewer.email,
        type: 'USER',
      },
      action:
        input.status === 'APPROVED'
          ? 'DEPENDENCY_APPROVED'
          : 'DEPENDENCY_REJECTED',
      actionTitle: `Dependency ${input.status.toLowerCase()}`,
      resource: {
        type: 'DEPENDENCY',
        id: reviewed.id,
        name: reviewed.target,
      },
      result: 'SUCCESS',
      source: 'WEB_CONSOLE',
      details: `${reviewed.target} was ${input.status.toLowerCase()} by ${input.reviewer.name}.`,
      metadata: {
        serviceId: reviewed.serviceId,
        dependencyKind: reviewed.dependencyKind,
        sourceFile: reviewed.sourceFile,
      },
    });

    return reviewed;
  }
}
