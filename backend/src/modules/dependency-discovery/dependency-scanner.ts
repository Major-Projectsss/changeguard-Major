
import fs from 'node:fs/promises';
import path from 'node:path';

export interface DiscoveredDependency {
    sourceFile: string;
    target: string;
    kind: 'INTERNAL_MODULE' | 'PACKAGE';
    confidence: 'HIGH';
}

export interface DependencyScanResult {
    repositoryPath: string;
    scannedFiles: number;
    dependencies: DiscoveredDependency[];
    errors: string[];
}

const IGNORED_DIRS = new Set([
    'node_modules',
    '.git',
    'dist',
    'build',
    'coverage',
    '.next',
    '.vite',
]);

const SOURCE_EXTENSIONS = new Set([
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
]);

const IMPORT_PATTERN =
    /(?:import\s+(?:[\s\S]*?\s+from\s+)?|export\s+(?:[\s\S]*?\s+from\s+))['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

async function collectFiles(
    directory: string,
    root: string,
    errors: string[]
): Promise<string[]> {
    let entries;

    try {
        entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
        errors.push(`Cannot read ${directory}: ${String(error)}`);
        return [];
    }

    const files: string[] = [];

    for (const entry of entries) {
        const absolute = path.join(directory, entry.name);

        if (entry.isSymbolicLink()) continue;

        if (entry.isDirectory()) {
            if (!IGNORED_DIRS.has(entry.name)) {
                files.push(...await collectFiles(absolute, root, errors));
            }
            continue;
        }

        if (
            entry.isFile() &&
            SOURCE_EXTENSIONS.has(path.extname(entry.name))
        ) {
            files.push(
                path.relative(root, absolute).split(path.sep).join('/')
            );
        }
    }

    return files;
}

function resolveInternalImport(
    sourceFile: string,
    specifier: string,
    knownFiles: Set<string>
): string | null {
    if (!specifier.startsWith('.')) return null;

    const base = path.posix.normalize(
        path.posix.join(path.posix.dirname(sourceFile), specifier)
    );

    const candidates = [
        base,
        ...Array.from(SOURCE_EXTENSIONS).map(ext => base + ext),
        ...Array.from(SOURCE_EXTENSIONS).map(
            ext => path.posix.join(base, `index${ext}`)
        ),
    ];

    return candidates.find(candidate => knownFiles.has(candidate)) ?? null;
}

export async function scanRepository(
    repositoryPath: string
): Promise<DependencyScanResult> {
    const root = path.resolve(repositoryPath);
    const errors: string[] = [];

    const stat = await fs.stat(root);

    if (!stat.isDirectory()) {
        throw new Error('Repository path must be a directory');
    }

    const files = await collectFiles(root, root, errors);
    const knownFiles = new Set(files);
    const dependencies: DiscoveredDependency[] = [];
    const seen = new Set<string>();

    for (const sourceFile of files) {
        let content: string;

        try {
            content = await fs.readFile(
                path.join(root, sourceFile),
                'utf8'
            );
        } catch (error) {
            errors.push(`Cannot read ${sourceFile}: ${String(error)}`);
            continue;
        }

        IMPORT_PATTERN.lastIndex = 0;
        let match: RegExpExecArray | null;

        while ((match = IMPORT_PATTERN.exec(content)) !== null) {
            const specifier = match[1] || match[2] || match[3];

            if (!specifier) continue;

            const internalTarget = resolveInternalImport(
                sourceFile,
                specifier,
                knownFiles
            );

            if (internalTarget) {
                const key = `${sourceFile}->${internalTarget}`;

                if (!seen.has(key)) {
                    seen.add(key);
                    dependencies.push({
                        sourceFile,
                        target: internalTarget,
                        kind: 'INTERNAL_MODULE',
                        confidence: 'HIGH',
                    });
                }

                continue;
            }

            if (specifier.startsWith('.') || specifier.startsWith('/')) {
                continue;
            }

            const packageName = specifier.startsWith('@')
                ? specifier.split('/').slice(0, 2).join('/')
                : specifier.split('/')[0];

            const key = `${sourceFile}->${packageName}`;

            if (!seen.has(key)) {
                seen.add(key);
                dependencies.push({
                    sourceFile,
                    target: packageName,
                    kind: 'PACKAGE',
                    confidence: 'HIGH',
                });
            }
        }
    }

    return {
        repositoryPath: root,
        scannedFiles: files.length,
        dependencies,
        errors,
    };
}
