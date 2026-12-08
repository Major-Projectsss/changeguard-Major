
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { db } from '../db/index.js';
import {
  getDependencyDiscoveriesCollection,
  isMongoConnected,
} from '../db/mongo.js';

import type {
  DependencyDiscoveryRecord,
} from '../modules/dependency-discovery/dependency-discovery.types.js';

describe('Dependency Discovery Persistence', () => {
  const organizationA = `test-org-${randomUUID()}`;
  const organizationB = `test-org-${randomUUID()}`;

  const serviceId = `test-service-${randomUUID()}`;
  const fingerprint = `test-fingerprint-${randomUUID()}`;

  const initialRecord: DependencyDiscoveryRecord = {
    id: randomUUID(),
    organizationId: organizationA,
    serviceId,
    repositoryPath: 'test/repository',
    sourceFile: 'src/database.ts',
    target: 'mongodb',
    dependencyKind: 'DATABASE',
    evidence: [
      {
        evidenceType: 'DATABASE_CLIENT',
        sourceFile: 'src/database.ts',
        observedValue: 'MongoClient',
        classification: 'INFERRED',
      },
    ],
    reviewStatus: 'PENDING',
    fingerprint,
    firstSeenAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };

  after(async () => {
    if (isMongoConnected()) {
      await getDependencyDiscoveriesCollection()?.deleteMany({
        organizationId: { $in: [organizationA, organizationB] },
      });
    }

    db.dependencyDiscoveries = db.dependencyDiscoveries.filter(
      (record) =>
        record.organizationId !== organizationA &&
        record.organizationId !== organizationB
    );
  });

  it('creates a new dependency discovery record', async () => {
    const created = await db.upsertDependencyDiscovery(initialRecord);

    assert.equal(created.id, initialRecord.id);
    assert.equal(created.organizationId, organizationA);
    assert.equal(created.reviewStatus, 'PENDING');
    assert.equal(created.evidence.length, 1);
  });

  it('updates an existing finding without creating a duplicate', async () => {
    const updated = await db.upsertDependencyDiscovery({
      ...initialRecord,
      id: randomUUID(),
      evidence: [
        {
          evidenceType: 'DATABASE_CONFIG',
          sourceFile: '.env.example',
          observedValue: 'MONGODB_URI',
          classification: 'CONFIGURED',
        },
      ],
    });

    assert.equal(updated.id, initialRecord.id);
    assert.equal(updated.evidence.length, 2);

    const records = await db.listDependencyDiscoveries(organizationA);

    assert.equal(
      records.filter((record) => record.fingerprint === fingerprint).length,
      1
    );
  });

  it('deduplicates identical evidence but retains changed evidence', async () => {
    const originalEvidence = initialRecord.evidence[0];

    const updated = await db.upsertDependencyDiscovery({
      ...initialRecord,
      id: randomUUID(),
      evidence: [
        originalEvidence,
        {
          ...originalEvidence,
          classification: 'CONFIGURED',
          details: { detectionMethod: 'client-config' },
        },
        {
          ...originalEvidence,
          classification: 'CONFIGURED',
          details: { detectionMethod: 'driver-config' },
        },
      ],
    });

    const matchingEvidence = updated.evidence.filter(
      (item) =>
        item.evidenceType === originalEvidence.evidenceType &&
        item.sourceFile === originalEvidence.sourceFile &&
        item.observedValue === originalEvidence.observedValue
    );

    assert.equal(matchingEvidence.length, 3);

    assert.equal(
      matchingEvidence.filter(
        (item) => item.classification === 'INFERRED'
      ).length,
      1
    );

    assert.equal(
      matchingEvidence.filter(
        (item) => item.classification === 'CONFIGURED'
      ).length,
      2
    );
  });

  it('preserves an existing approval decision during rescanning', async () => {
    if (isMongoConnected()) {
      await getDependencyDiscoveriesCollection()?.updateOne(
        { organizationId: organizationA, fingerprint },
        {
          $set: {
            reviewStatus: 'APPROVED',
            reviewedAt: new Date().toISOString(),
            reviewedBy: 'test-reviewer',
          },
        }
      );
    } else {
      const record = db.dependencyDiscoveries.find(
        (item) =>
          item.organizationId === organizationA &&
          item.fingerprint === fingerprint
      );

      assert.ok(record);
      record.reviewStatus = 'APPROVED';
      record.reviewedAt = new Date().toISOString();
      record.reviewedBy = 'test-reviewer';
    }

    const rescanned = await db.upsertDependencyDiscovery({
      ...initialRecord,
      id: randomUUID(),
    });

    assert.equal(rescanned.reviewStatus, 'APPROVED');
    assert.equal(rescanned.id, initialRecord.id);
    assert.ok(rescanned.reviewedAt);
    assert.equal(rescanned.reviewedBy, 'test-reviewer');
  });

  it('isolates discovery records between organizations', async () => {
    const otherOrganizationRecord: DependencyDiscoveryRecord = {
      ...initialRecord,
      id: randomUUID(),
      organizationId: organizationB,
    };

    await db.upsertDependencyDiscovery(otherOrganizationRecord);

    const organizationARecords =
      await db.listDependencyDiscoveries(organizationA);

    assert.ok(
      organizationARecords.every(
        (record) => record.organizationId === organizationA
      )
    );

    const crossTenantLookup = await db.getDependencyDiscoveryById(
      otherOrganizationRecord.id,
      organizationA
    );

    assert.equal(crossTenantLookup, null);
  });
});
