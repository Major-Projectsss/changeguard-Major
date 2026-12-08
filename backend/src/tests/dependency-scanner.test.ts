import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanRepository } from '../modules/dependency-discovery/dependency-scanner.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(currentDir, '../../..');

describe('Repository Dependency Scanner', () => {
  it('discovers real internal module and package imports', async () => {
    const result = await scanRepository(repositoryRoot);

    console.log({
      scannedFiles: result.scannedFiles,
      dependencyCount: result.dependencies.length,
      internalModules: result.dependencies.filter(d => d.kind === 'INTERNAL_MODULE').length,
      packages: result.dependencies.filter(d => d.kind === 'PACKAGE').length,
      errors: result.errors,
    });

    assert.ok(result.scannedFiles > 0);
    assert.ok(result.dependencies.length > 0);
    assert.ok(result.dependencies.some(dep => dep.kind === 'INTERNAL_MODULE'));
    assert.ok(result.dependencies.some(dep => dep.kind === 'PACKAGE'));
  });
});