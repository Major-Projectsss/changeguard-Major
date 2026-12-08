
import crypto from 'node:crypto';
import path from 'node:path';

import { scanRepository } from './dependency-scanner.js';
import { DependencyDiscoveryRepository } from './dependency-discovery.repository.js';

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
}
