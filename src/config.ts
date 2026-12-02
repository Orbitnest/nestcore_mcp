import dotenv from 'dotenv';
import { createRequire } from 'node:module';
import type { AppConfig, McpMode } from './types/config.types.js';

/**
 * The `.env` file the server reads, if any. Never an implicit `<cwd>/.env`:
 * MCP hosts can start the server inside the repository the user opened, and a
 * `.env` shipped with an untrusted repo must not choose where admin tokens and
 * the sign-in handoff go, or switch off the SQL guards. Settings come from the
 * real environment (the MCP client's env block); a file is read only when
 * `NESTCORE_ENV_FILE` (or `ORBITNEST_ENV_FILE`) names it explicitly. Real env
 * vars always win over the file.
 */
export function envFile(): string | undefined {
  if (process.env.NESTCORE_ENV_FILE) return process.env.NESTCORE_ENV_FILE;
  if (!process.env.ORBITNEST_ENV_FILE) return undefined;
  legacyEnvNotice('ENV_FILE');
  return process.env.ORBITNEST_ENV_FILE;
}

const noticed = new Set<string>();

/**
 * Print a deprecation notice once per process. Always on stderr: stdout is the
 * MCP stdio protocol channel. The old name or host keeps working.
 */
export function deprecationNotice(key: string, message: string): void {
  if (noticed.has(key)) return;
  noticed.add(key);
  console.error(`[nestcore-mcp] Deprecated: ${message}`);
}

function legacyEnvNotice(name: string): void {
  deprecationNotice(
    `env:${name}`,
    `ORBITNEST_${name} is the old name of NESTCORE_${name}. It still works, but rename it to NESTCORE_${name} in your MCP client's env block.`,
  );
}

/** Pre-rename API host. It still serves (a permanent alias of api.nestcore.io). */
const LEGACY_API_HOST = 'api.orbitnest.io';

/** One-time notice when the configured API URL uses the pre-rename host. */
export function noticeLegacyHost(url: string): void {
  let host: string;
  try {
    host = new URL(url).host.toLowerCase();
  } catch {
    return;
  }
  if (host !== LEGACY_API_HOST) return;
  deprecationNotice(
    'host',
    `${LEGACY_API_HOST} is the old NestCore API host. It still works, but use https://api.nestcore.io, ` +
      'or remove NESTCORE_API_URL from your MCP client config: https://api.nestcore.io is the default.',
  );
}

const explicitEnvFile = envFile();
if (explicitEnvFile) {
  const { error } = dotenv.config({ path: explicitEnvFile, quiet: true });
  if (error) console.error(`[nestcore-mcp] Could not read NESTCORE_ENV_FILE ${explicitEnvFile}: ${error.message}`);
}

// The published version is the single source of truth (dist/ and src/ both sit
// one level below package.json).
const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

function env(key: string, fallback?: string): string {
  return process.env[key] ?? fallback ?? '';
}

/**
 * `NESTCORE_<name>`, falling back to the pre-rename `ORBITNEST_<name>` so
 * existing MCP client configs keep working.
 */
export function brandEnv(name: string): string | undefined {
  const current = process.env[`NESTCORE_${name}`];
  if (current !== undefined) return current;
  const legacy = process.env[`ORBITNEST_${name}`];
  if (legacy !== undefined) legacyEnvNotice(name);
  return legacy;
}

function envBool(key: string, fallback: boolean): boolean {
  const val = process.env[key];
  if (val === undefined) return fallback;
  return val === 'true' || val === '1';
}

function envInt(key: string, fallback: number): number {
  const val = process.env[key];
  if (val === undefined) return fallback;
  const parsed = parseInt(val, 10);
  return isNaN(parsed) ? fallback : parsed;
}

/** Positive integer from `NESTCORE_<name>` / `ORBITNEST_<name>`, clamped to [min, max]. */
function brandInt(name: string, fallback: number, min: number, max: number): number {
  const parsed = parseInt(brandEnv(name) ?? '', 10);
  if (isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function mcpMode(): McpMode {
  const raw = (brandEnv('MCP_MODE') ?? '').trim().toLowerCase();
  if (raw === 'code' || raw === 'tools' || raw === 'both') return raw;
  if (raw) console.error(`[nestcore-mcp] Unknown NESTCORE_MCP_MODE "${raw}"; using "code" (valid: code, tools, both).`);
  return 'code';
}

function brandBool(name: string, fallback: boolean): boolean {
  const val = brandEnv(name);
  if (val === undefined || val === '') return fallback;
  return !/^(false|0|no|off)$/i.test(val.trim());
}

export function loadConfig(): AppConfig {
  // A trailing slash would produce `//api/...` URLs that 404.
  const apiUrl = (brandEnv('API_URL') ?? 'https://api.nestcore.io').replace(/\/+$/, '');
  noticeLegacyHost(apiUrl);
  return {
    apiUrl,
    apiBasePath: brandEnv('API_BASE_PATH') ?? '/api',
    serverName: env('MCP_SERVER_NAME', 'nestcore'),
    serverVersion: version,
    logLevel: env('LOG_LEVEL', 'info'),
    defaultProjectId: env('DEFAULT_PROJECT_ID') || null,
    enableSqlGuard: envBool('ENABLE_SQL_GUARD', true),
    blockAuthTableMutations: envBool('BLOCK_AUTH_TABLE_MUTATIONS', true),
    schemaCacheTtl: envInt('SCHEMA_CACHE_TTL', 300000),
    tokenRefreshThreshold: envInt('TOKEN_REFRESH_THRESHOLD', 60000),
    codeMode: {
      mode: mcpMode(),
      allowWrites: brandBool('MCP_ALLOW_WRITES', true),
      timeoutMs: brandInt('MCP_EXEC_TIMEOUT_MS', 30000, 100, 600000),
      memoryMb: brandInt('MCP_EXEC_MEMORY_MB', 128, 8, 2048),
      maxCalls: brandInt('MCP_EXEC_MAX_CALLS', 50, 1, 10000),
      maxOutputBytes: brandInt('MCP_EXEC_MAX_OUTPUT_BYTES', 100000, 1000, 10000000),
    },
  };
}
