
import fs from 'node:fs/promises';
import path from 'node:path';

export interface DiscoveredDependency {
    sourceFile: string;
    target: string;
    kind: 'INTERNAL_MODULE' | 'PACKAGE';
    confidence: 'HIGH';
}

export interface ScannableSourceFile {
    path: string;
    content: string;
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

export function isScannableSourceFile(filePath: string): boolean {
    const normalized = filePath.split('\\').join('/').replace(/^\/+/, '');
    if (!normalized) return false;

    const segments = normalized.split('/');
    const directories = segments.slice(0, -1);
    if (directories.some((dir) => IGNORED_DIRS.has(dir))) {
        return false;
    }

    const fileName = segments[segments.length - 1];
    if (!fileName) return false;

    return SOURCE_EXTENSIONS.has(path.posix.extname(fileName));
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

export function scanSourceFiles(files: ScannableSourceFile[]): {
    scannedFiles: number;
    dependencies: DiscoveredDependency[];
} {
    const normalizedFiles = files.map((file) => ({
        path: file.path.split('\\').join('/'),
        content: file.content,
    }));
    const knownFiles = new Set(normalizedFiles.map((file) => file.path));
    const dependencies: DiscoveredDependency[] = [];
    const seen = new Set<string>();

    for (const file of normalizedFiles) {
        const sourceFile = file.path;
        IMPORT_PATTERN.lastIndex = 0;
        let match: RegExpExecArray | null;

        while ((match = IMPORT_PATTERN.exec(file.content)) !== null) {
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
        scannedFiles: normalizedFiles.length,
        dependencies,
    };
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
    const sourceFiles: ScannableSourceFile[] = [];

    for (const sourceFile of files) {
        try {
            const content = await fs.readFile(
                path.join(root, sourceFile),
                'utf8'
            );
            sourceFiles.push({ path: sourceFile, content });
        } catch (error) {
            errors.push(`Cannot read ${sourceFile}: ${String(error)}`);
        }
    }

    const scanned = scanSourceFiles(sourceFiles);

    return {
        repositoryPath: root,
        scannedFiles: files.length,
        dependencies: scanned.dependencies,
        errors,
    };
}
