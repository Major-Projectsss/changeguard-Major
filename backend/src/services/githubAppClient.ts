import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { SqlHazardDetector } from './sqlHazardDetector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRootDir = path.resolve(__dirname, '../..');

export interface GitHubChangedFile {
  sha?: string;
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
  previous_filename?: string;
}

export interface GitHubPullRequestMetadata {
  id: number;
  number: number;
  title: string;
  body?: string | null;
  state: 'open' | 'closed';
  merged?: boolean;
  html_url: string;
  created_at: string;
  updated_at: string;
  closed_at?: string | null;
  merged_at?: string | null;
  user: {
    login: string;
    name?: string;
    avatar_url?: string;
    type?: string;
  };
  head: {
    ref: string;
    sha: string;
    repo?: { full_name: string } | null;
  };
  base: {
    ref: string;
    sha?: string;
    repo?: { full_name: string } | null;
  };
  additions?: number;
  deletions?: number;
  changed_files?: number;
  commits?: number;
}

export interface GitHubCommitItem {
  sha: string;
  commit: {
    message: string;
    author?: {
      name?: string;
      email?: string;
      date?: string;
    };
  };
  author?: {
    login?: string;
    avatar_url?: string;
  } | null;
}

export interface GitHubRepositoryMetadata {
  id: number;
  full_name: string;
  name: string;
  private: boolean;
  default_branch: string;
  html_url: string;
  description?: string | null;
}

export interface GitHubTreeEntry {
  path: string;
  mode?: string;
  type: 'blob' | 'tree' | 'commit' | string;
  sha: string;
  size?: number;
  url?: string;
}

export interface GitHubTreeResponse {
  sha: string;
  url?: string;
  truncated: boolean;
  tree: GitHubTreeEntry[];
}

export interface GitHubBlobResponse {
  sha: string;
  size?: number;
  content: string;
  encoding: string;
}

export interface ParsedDiffFile {
  filename: string;
  status: 'MODIFIED' | 'ADDED' | 'DELETED';
  additions: number;
  deletions: number;
  riskHighlights: string[];
  chunks: Array<{
    header: string;
    lines: Array<{
      type: 'context' | 'add' | 'delete';
      text: string;
    }>;
  }>;
}

export interface GitHubPullRequestContext {
  repository: GitHubRepositoryMetadata;
  pullRequest: GitHubPullRequestMetadata;
  files: GitHubChangedFile[];
  commits: GitHubCommitItem[];
  diffs: ParsedDiffFile[];
}

export interface GitHubInstallationVerifyResult {
  connected: boolean;
  mode: 'LIVE_VERIFIED' | 'UNAVAILABLE_UNCONFIGURED' | 'ERROR';
  installationId?: string;
  accessibleRepositoriesCount?: number;
  repositories?: string[];
  repositoryAccessible?: boolean;
  message: string;
}

interface CachedInstallationToken {
  token: string;
  expiresAtMs: number;
}

export type FetchLike = typeof fetch;

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const parts = linkHeader.split(',');
  for (const part of parts) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/i);
    if (match && match[1]) {
      return match[1];
    }
  }
  return null;
}

export function parseGitHubPatchToDiffFile(file: GitHubChangedFile): ParsedDiffFile {
  let status: ParsedDiffFile['status'] = 'MODIFIED';
  if (file.status === 'added') status = 'ADDED';
  else if (file.status === 'removed') status = 'DELETED';

  const chunks: ParsedDiffFile['chunks'] = [];
  const riskHighlights: string[] = [];

  if (file.patch) {
    const rawLines = file.patch.split('\n');
    let currentChunk: ParsedDiffFile['chunks'][number] | null = null;

    for (const line of rawLines) {
      if (line.startsWith('@@')) {
        if (currentChunk) chunks.push(currentChunk);
        currentChunk = { header: line, lines: [] };
        continue;
      }
      if (!currentChunk) {
        currentChunk = { header: '@@ -0,0 +0,0 @@', lines: [] };
      }

      if (line.startsWith('+') && !line.startsWith('+++')) {
        currentChunk.lines.push({ type: 'add', text: line });
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        currentChunk.lines.push({ type: 'delete', text: line });
      } else {
        currentChunk.lines.push({ type: 'context', text: line });
      }
    }
    if (currentChunk) chunks.push(currentChunk);
  }

  if (/\.sql$|\/migrations\//i.test(file.filename)) {
    const addedSql = chunks
      .flatMap((c) => c.lines)
      .filter((l) => l.type === 'add')
      .map((l) => l.text.slice(1))
      .join('\n');
    const sqlAnalysis = SqlHazardDetector.analyzeSql(addedSql || file.patch || '');
    for (const hazard of sqlAnalysis.hazards) {
      riskHighlights.push(`${hazard.severity}: ${hazard.statement}`);
    }
  }

  if (/\b(auth|secrets|cert|ssl|crypto|token|jwt|rbac|credentials)\b/i.test(file.filename)) {
    riskHighlights.push('Security/Auth sensitive path modified');
  }

  return {
    filename: file.filename,
    status,
    additions: file.additions,
    deletions: file.deletions,
    riskHighlights,
    chunks,
  };
}

export class GitHubAppClient {
  private tokenCache = new Map<string, CachedInstallationToken>();
  private inFlightTokens = new Map<string, Promise<string>>();
  private cachedPrivateKey: string | null = null;
  private fetchImpl: FetchLike;

  constructor(fetchImpl: FetchLike = globalThis.fetch) {
    this.fetchImpl = fetchImpl;
  }

  public setFetchImpl(fetchImpl: FetchLike): void {
    this.fetchImpl = fetchImpl;
  }

  public clearCache(): void {
    this.tokenCache.clear();
    this.inFlightTokens.clear();
    this.cachedPrivateKey = null;
  }

  public isConfigured(overrideInstallationId?: string): boolean {
    const appId = config.githubAppId || process.env.GITHUB_APP_ID || '';
    const installId =
      overrideInstallationId ||
      config.githubInstallationId ||
      process.env.GITHUB_INSTALLATION_ID ||
      '';
    const hasKey = Boolean(
      (config.githubAppPrivateKey || process.env.GITHUB_APP_PRIVATE_KEY || '').trim() ||
        (config.githubAppPrivateKeyPath || process.env.GITHUB_APP_PRIVATE_KEY_PATH || '').trim()
    );
    return Boolean(appId && installId && hasKey);
  }

  private resolvePrivateKey(): string {
    if (this.cachedPrivateKey) {
      return this.cachedPrivateKey;
    }

    const inlineKey = (config.githubAppPrivateKey || process.env.GITHUB_APP_PRIVATE_KEY || '').trim();
    if (inlineKey) {
      const normalized = inlineKey.replace(/\\n/g, '\n');
      if (!normalized.includes('PRIVATE KEY')) {
        throw new AppError(500, 'GITHUB_CONFIG_INVALID', 'Configured GitHub App private key format is invalid');
      }
      this.cachedPrivateKey = normalized;
      return normalized;
    }

    const rawPath = (config.githubAppPrivateKeyPath || process.env.GITHUB_APP_PRIVATE_KEY_PATH || '').trim();
    if (!rawPath) {
      throw new AppError(
        503,
        'GITHUB_NOT_CONFIGURED',
        'GitHub App credentials are not configured (missing private key)'
      );
    }

    const candidates = path.isAbsolute(rawPath)
      ? [rawPath]
      : [
          path.resolve(backendRootDir, rawPath),
          path.resolve(process.cwd(), rawPath),
        ];

    const existingPath = candidates.find((p) => fs.existsSync(p));
    if (!existingPath) {
      throw new AppError(
        500,
        'GITHUB_CONFIG_INVALID',
        'Configured GITHUB_APP_PRIVATE_KEY_PATH file does not exist'
      );
    }

    const content = fs.readFileSync(existingPath, 'utf8').trim();
    if (!content.includes('PRIVATE KEY')) {
      throw new AppError(500, 'GITHUB_CONFIG_INVALID', 'GitHub App private key file does not contain a valid PEM key');
    }

    this.cachedPrivateKey = content;
    return content;
  }

  public generateAppJwt(overrideAppId?: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
    const appId = (overrideAppId || config.githubAppId || process.env.GITHUB_APP_ID || '').trim();
    if (!appId) {
      throw new AppError(503, 'GITHUB_NOT_CONFIGURED', 'GITHUB_APP_ID is not configured');
    }

    const privateKey = this.resolvePrivateKey();
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncode(
      JSON.stringify({
        iat: nowSeconds - 60,
        exp: nowSeconds + 540, // 9 minutes (< 10-minute GitHub App max)
        iss: appId,
      })
    );
    const unsigned = `${header}.${payload}`;

    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    const signature = base64UrlEncode(signer.sign(privateKey));
    return `${unsigned}.${signature}`;
  }

  public async getInstallationToken(
    overrideInstallationId?: string,
    forceRefresh = false
  ): Promise<string> {
    const installationId = (
      overrideInstallationId ||
      config.githubInstallationId ||
      process.env.GITHUB_INSTALLATION_ID ||
      ''
    ).trim();

    if (!installationId) {
      throw new AppError(
        503,
        'GITHUB_NOT_CONFIGURED',
        'GITHUB_INSTALLATION_ID is not configured'
      );
    }

    const nowMs = Date.now();
    if (!forceRefresh) {
      const cached = this.tokenCache.get(installationId);
      if (cached && cached.expiresAtMs - nowMs > 60_000) {
        return cached.token;
      }
    }

    const existingPromise = this.inFlightTokens.get(installationId);
    if (existingPromise && !forceRefresh) {
      return existingPromise;
    }

    const refreshPromise = this.fetchNewInstallationToken(installationId).finally(() => {
      this.inFlightTokens.delete(installationId);
    });
    this.inFlightTokens.set(installationId, refreshPromise);
    return refreshPromise;
  }

  private async fetchNewInstallationToken(installationId: string): Promise<string> {
    const appJwt = this.generateAppJwt();
    const url = `${config.githubApiBaseUrl}/app/installations/${encodeURIComponent(installationId)}/access_tokens`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${appJwt}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'ChangeGuard-SafetyPlane/1.0',
        },
      });
    } catch (err) {
      throw new AppError(
        502,
        'GITHUB_API_UNREACHABLE',
        `Unable to reach GitHub API during installation token exchange: ${(err as Error).message}`
      );
    }

    if (!response.ok) {
      const safeDetail = await this.safeReadErrorMessage(response);
      if (response.status === 401) {
        throw new AppError(502, 'GITHUB_AUTH_FAILED', `GitHub App JWT authentication failed (${safeDetail})`);
      }
      if (response.status === 403) {
        throw new AppError(403, 'GITHUB_FORBIDDEN', `GitHub App installation token denied (${safeDetail})`);
      }
      if (response.status === 404) {
        throw new AppError(
          404,
          'GITHUB_INSTALLATION_NOT_FOUND',
          `GitHub App installation ${installationId} was not found (${safeDetail})`
        );
      }
      throw new AppError(
        502,
        'GITHUB_API_ERROR',
        `GitHub installation token request failed with HTTP ${response.status}: ${safeDetail}`
      );
    }

    const body = (await response.json()) as { token?: string; expires_at?: string };
    if (!body?.token) {
      throw new AppError(502, 'GITHUB_API_ERROR', 'GitHub installation token response did not include a token');
    }

    const expiresAtMs = body.expires_at ? Date.parse(body.expires_at) : Date.now() + 55 * 60_000;
    this.tokenCache.set(installationId, {
      token: body.token,
      expiresAtMs: Number.isNaN(expiresAtMs) ? Date.now() + 55 * 60_000 : expiresAtMs,
    });

    return body.token;
  }

  private async safeReadErrorMessage(response: Response): Promise<string> {
    try {
      const text = await response.text();
      if (!text) return response.statusText || 'unknown error';
      try {
        const parsed = JSON.parse(text) as { message?: string };
        return parsed.message || text.slice(0, 200);
      } catch {
        return text.slice(0, 200);
      }
    } catch {
      return response.statusText || 'unknown error';
    }
  }

  private async requestWithAuth<T>(
    urlOrPath: string,
    installationId?: string
  ): Promise<{ data: T; headers: Headers }> {
    const targetUrl = urlOrPath.startsWith('http')
      ? urlOrPath
      : `${config.githubApiBaseUrl}${urlOrPath.startsWith('/') ? urlOrPath : `/${urlOrPath}`}`;

    let token = await this.getInstallationToken(installationId, false);
    let response = await this.performAuthorizedGet(targetUrl, token);

    if (response.status === 401) {
      // Cached installation token may have been revoked/expired early; refresh once and retry
      this.tokenCache.delete(
        (installationId || config.githubInstallationId || process.env.GITHUB_INSTALLATION_ID || '').trim()
      );
      token = await this.getInstallationToken(installationId, true);
      response = await this.performAuthorizedGet(targetUrl, token);
    }

    if (!response.ok) {
      const detail = await this.safeReadErrorMessage(response);
      const remaining = response.headers.get('x-ratelimit-remaining');
      const resetHeader = response.headers.get('x-ratelimit-reset');

      if (response.status === 401) {
        throw new AppError(502, 'GITHUB_AUTH_FAILED', `GitHub API rejected installation token (${detail})`);
      }
      if (response.status === 429 || (response.status === 403 && remaining === '0')) {
        const resetAt = resetHeader
          ? new Date(Number.parseInt(resetHeader, 10) * 1000).toISOString()
          : 'shortly';
        throw new AppError(
          429,
          'GITHUB_RATE_LIMITED',
          `GitHub API rate limit exceeded; resets at ${resetAt} (${detail})`
        );
      }
      if (response.status === 403) {
        throw new AppError(
          403,
          'GITHUB_FORBIDDEN',
          `GitHub App lacks permission for requested resource (${detail})`
        );
      }
      if (response.status === 404) {
        throw new AppError(404, 'GITHUB_RESOURCE_NOT_FOUND', `GitHub resource not found (${detail})`);
      }
      throw new AppError(
        502,
        'GITHUB_API_ERROR',
        `GitHub API request failed with HTTP ${response.status}: ${detail}`
      );
    }

    const data = (await response.json()) as T;
    return { data, headers: response.headers };
  }

  private async performAuthorizedGet(url: string, token: string): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'ChangeGuard-SafetyPlane/1.0',
        },
      });
    } catch (err) {
      throw new AppError(
        502,
        'GITHUB_API_UNREACHABLE',
        `Unable to reach GitHub API: ${(err as Error).message}`
      );
    }
  }

  private async fetchPaginated<T>(
    initialPath: string,
    installationId?: string,
    maxPages = 30
  ): Promise<T[]> {
    const items: T[] = [];
    let nextUrl: string | null = initialPath;
    let pageCount = 0;

    while (nextUrl && pageCount < maxPages) {
      pageCount++;
      const { data, headers } = await this.requestWithAuth<T[]>(nextUrl, installationId);
      if (Array.isArray(data)) {
        items.push(...data);
      }
      nextUrl = parseNextLinkHeader(headers.get('link'));
    }

    return items;
  }

  public async getRepository(
    owner: string,
    repo: string,
    installationId?: string
  ): Promise<GitHubRepositoryMetadata> {
    const { data } = await this.requestWithAuth<GitHubRepositoryMetadata>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      installationId
    );
    return data;
  }

  public async getRepositoryTree(
    owner: string,
    repo: string,
    ref: string,
    installationId?: string
  ): Promise<GitHubTreeResponse> {
    const { data } = await this.requestWithAuth<GitHubTreeResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      installationId
    );
    return {
      sha: data.sha,
      url: data.url,
      truncated: Boolean(data.truncated),
      tree: Array.isArray(data.tree) ? data.tree : [],
    };
  }

  public async getBlobContent(
    owner: string,
    repo: string,
    sha: string,
    installationId?: string
  ): Promise<string> {
    const { data } = await this.requestWithAuth<GitHubBlobResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`,
      installationId
    );

    if (typeof data.content !== 'string') {
      throw new AppError(
        502,
        'GITHUB_API_ERROR',
        `GitHub blob ${sha} returned no readable content.`
      );
    }

    const encoding = (data.encoding || 'base64').toLowerCase();
    if (encoding === 'base64') {
      return Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8');
    }
    if (encoding === 'utf-8' || encoding === 'utf8') {
      return data.content;
    }

    throw new AppError(
      502,
      'GITHUB_API_ERROR',
      `Unsupported GitHub blob encoding '${data.encoding}' for blob ${sha}.`
    );
  }

  public async resolveInstallationIdForRepository(
    owner: string,
    repo: string,
    explicitInstallationId?: string
  ): Promise<string | undefined> {
    if (explicitInstallationId && explicitInstallationId.trim()) {
      return explicitInstallationId.trim();
    }

    // Try GitHub App JWT endpoint to discover the active installation for this specific repository
    const appId = (config.githubAppId || process.env.GITHUB_APP_ID || '').trim();
    if (appId) {
      try {
        const appJwt = this.generateAppJwt(appId);
        const url = `${config.githubApiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/installation`;
        const response = await this.fetchImpl(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${appJwt}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'ChangeGuard-SafetyPlane/1.0',
          },
        });
        if (response.ok) {
          const payload = (await response.json()) as { id?: number | string };
          if (payload?.id) {
            return String(payload.id);
          }
        }
      } catch {
        // Fall through to configured fallback installation ID
      }
    }

    const fallbackId = (config.githubInstallationId || process.env.GITHUB_INSTALLATION_ID || '').trim();
    return fallbackId || undefined;
  }

  public async listInstallationRepositories(
    installationId?: string
  ): Promise<GitHubRepositoryMetadata[]> {
    const { data } = await this.requestWithAuth<{
      total_count: number;
      repositories: GitHubRepositoryMetadata[];
    }>('/installation/repositories?per_page=100', installationId);
    return data.repositories || [];
  }

  public async fetchPullRequestContext(
    owner: string,
    repo: string,
    prNumber: number,
    installationId?: string
  ): Promise<GitHubPullRequestContext> {
    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);

    const [repository, prRes, files, commits] = await Promise.all([
      this.getRepository(owner, repo, installationId),
      this.requestWithAuth<GitHubPullRequestMetadata>(
        `/repos/${encodedOwner}/${encodedRepo}/pulls/${prNumber}`,
        installationId
      ),
      this.fetchPaginated<GitHubChangedFile>(
        `/repos/${encodedOwner}/${encodedRepo}/pulls/${prNumber}/files?per_page=100`,
        installationId
      ),
      this.fetchPaginated<GitHubCommitItem>(
        `/repos/${encodedOwner}/${encodedRepo}/pulls/${prNumber}/commits?per_page=100`,
        installationId,
        10
      ),
    ]);

    const diffs = files.map(parseGitHubPatchToDiffFile);

    return {
      repository,
      pullRequest: prRes.data,
      files,
      commits,
      diffs,
    };
  }

  public async verifyInstallation(
    installationId?: string,
    expectedRepoFullName?: string
  ): Promise<GitHubInstallationVerifyResult> {
    if (!this.isConfigured(installationId)) {
      return {
        connected: false,
        mode: 'UNAVAILABLE_UNCONFIGURED',
        message: 'GitHub App credentials (App ID, Installation ID, or Private Key) are not configured.',
      };
    }

    try {
      const repos = await this.listInstallationRepositories(installationId);
      const repoNames = repos.map((r) => r.full_name);

      let repositoryAccessible: boolean | undefined;
      if (expectedRepoFullName && expectedRepoFullName.includes('/')) {
        const [owner, repo] = expectedRepoFullName.split('/');
        try {
          await this.getRepository(owner, repo, installationId);
          repositoryAccessible = true;
        } catch {
          repositoryAccessible = false;
        }
      }

      const resolvedInstallId =
        installationId || config.githubInstallationId || process.env.GITHUB_INSTALLATION_ID || '';

      return {
        connected: expectedRepoFullName ? repositoryAccessible !== false : true,
        mode: 'LIVE_VERIFIED',
        installationId: resolvedInstallId,
        accessibleRepositoriesCount: repos.length,
        repositories: repoNames,
        repositoryAccessible,
        message:
          expectedRepoFullName && repositoryAccessible === false
            ? `GitHub App installation authenticated (${repos.length} accessible repo(s)), but repository '${expectedRepoFullName}' is not accessible.`
            : `GitHub App installation authenticated cleanly (${repos.length} accessible repository(ies)).`,
      };
    } catch (err) {
      return {
        connected: false,
        mode: 'ERROR',
        message: err instanceof Error ? err.message : 'GitHub App verification failed',
      };
    }
  }
}

export const githubAppClient = new GitHubAppClient();
