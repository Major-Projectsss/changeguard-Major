import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isNodeTestRunner =
  process.execArgv.includes('--test') ||
  process.argv.some((arg) => arg.includes('.test.'));

const preDotenvNodeEnv = process.env.NODE_ENV;
const preDotenvTestRuntime =
  process.env.CG_TEST_MODE === 'true' ||
  preDotenvNodeEnv === 'test' ||
  isNodeTestRunner;
const hadExplicitDemoSeed = Object.prototype.hasOwnProperty.call(
  process.env,
  'ENABLE_DEMO_SEED'
);

// Works both from backend/src/config (tsx) and backend/dist/config (compiled JS)
const backendEnvPath = path.resolve(__dirname, '../../.env');
dotenv.config({ path: backendEnvPath });

// Prevent development .env ENABLE_DEMO_SEED from leaking into isolated tests or explicit production runs
if ((preDotenvTestRuntime || preDotenvNodeEnv === 'production') && !hadExplicitDemoSeed) {
  delete process.env.ENABLE_DEMO_SEED;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const isTestRuntime =
  process.env.CG_TEST_MODE === 'true' ||
  process.env.NODE_ENV === 'test' ||
  isNodeTestRunner;

const defaultDbName = process.env.MONGODB_DB_NAME || 'changeguard';
const testDbName = process.env.MONGODB_TEST_DB_NAME || `${defaultDbName}_test`;

export const config = {
  port: parsePositiveInt(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: isTestRuntime ? 'test' : process.env.NODE_ENV || 'development',
  isTestRuntime,
  enableDemoSeed: process.env.ENABLE_DEMO_SEED === 'true',
  jwtSecret: process.env.JWT_SECRET || 'changeguard_super_secret_jwt_key_at_least_32_characters_long',
  databaseUrl: process.env.DATABASE_URL || '',
  mongodbUri: isTestRuntime
    ? process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017/changeguard_test'
    : process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/changeguard',
  mongodbDbName: isTestRuntime ? testDbName : defaultDbName,
  mongodbServerSelectionTimeoutMs: parsePositiveInt(
    process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    10000
  ),
  mongodbConnectTimeoutMs: parsePositiveInt(process.env.MONGODB_CONNECT_TIMEOUT_MS, 10000),
  mongodbMaxPoolSize: parsePositiveInt(process.env.MONGODB_MAX_POOL_SIZE, 20),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  frontendUrl: (process.env.FRONTEND_URL || process.env.CORS_ORIGIN || 'http://localhost:5173').replace(/\/+$/, ''),
  rateLimitMax: parsePositiveInt(process.env.RATE_LIMIT_MAX, 100),
  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60000),
  githubAppId: (process.env.GITHUB_APP_ID || '').trim(),
  githubInstallationId: (process.env.GITHUB_INSTALLATION_ID || '').trim(),
  githubWebhookSecret: process.env.GITHUB_WEBHOOK_SECRET || '',
  githubAppPrivateKey: process.env.GITHUB_APP_PRIVATE_KEY || '',
  githubAppPrivateKeyPath: (process.env.GITHUB_APP_PRIVATE_KEY_PATH || '').trim(),
  githubApiBaseUrl: (process.env.GITHUB_API_BASE_URL || 'https://api.github.com').replace(/\/+$/, ''),
  kubernetesKubeconfig: (process.env.KUBECONFIG || '').trim(),
  kubernetesContext: (process.env.KUBERNETES_CONTEXT || '').trim(),
  argoRolloutsNamespace: (process.env.ARGO_ROLLOUTS_NAMESPACE || 'changeguard').trim(),
};
