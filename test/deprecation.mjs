/**
 * OrbitNest → NestCore deprecation notices (run after `npm run build`):
 *   - ORBITNEST_* env vars still work and print a one-time notice naming the
 *     NESTCORE_* replacement
 *   - NESTCORE_* wins over ORBITNEST_* and prints nothing
 *   - an API URL on the old host api.orbitnest.io still works and prints a
 *     one-time notice naming api.nestcore.io
 *   - every notice goes to stderr: stdout is the MCP stdio protocol channel, so
 *     the built server's stdout carries only JSON-RPC messages
 *
 *   npm run build && node test/deprecation.mjs
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ok, passedCount } from './code-mode-helpers.mjs';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nestcore-mcp-deprecation-'));
const home = path.join(tmp, 'home');
fs.mkdirSync(home, { recursive: true });

const cleanEnv = () => {
  const env = { ...process.env, HOME: home, USERPROFILE: home, NESTCORE_NO_BROWSER: '1' };
  for (const k of Object.keys(env)) if (/^(NESTCORE|ORBITNEST)_/.test(k) && k !== 'NESTCORE_NO_BROWSER') delete env[k];
  return env;
};

/** loadConfig() (twice, to prove the notice is one-time) in a fresh process. */
const configWith = (extraEnv = {}) => new Promise((resolve, reject) => {
  const script = `const { loadConfig } = await import(${JSON.stringify(pathToFileURL(path.join(dist, 'config.js')).href)});
loadConfig();
const c = loadConfig();
const { brandEnv } = await import(${JSON.stringify(pathToFileURL(path.join(dist, 'config.js')).href)});
brandEnv('MIGRATIONS_DIR');
console.log(JSON.stringify({ apiUrl: c.apiUrl, apiBasePath: c.apiBasePath, mode: c.codeMode.mode, maxCalls: c.codeMode.maxCalls, migrationsDir: brandEnv('MIGRATIONS_DIR') ?? null }));`;
  execFile(process.execPath, ['--input-type=module', '-e', script], { cwd: tmp, env: { ...cleanEnv(), ...extraEnv } }, (err, stdout, stderr) => {
    if (err) return reject(new Error(`${err.message}\n${stderr}`));
    resolve({ config: JSON.parse(stdout.trim()), stdout, stderr });
  });
});
const count = (text, needle) => text.split(needle).length - 1;

console.log('ORBITNEST_* env vars');
let r = await configWith({
  ORBITNEST_API_URL: 'https://staging.example.com/',
  ORBITNEST_MCP_MODE: 'tools',
  ORBITNEST_MCP_EXEC_MAX_CALLS: '7',
  ORBITNEST_MIGRATIONS_DIR: 'db/migrations',
});
ok('ORBITNEST_API_URL still chooses the API', r.config.apiUrl === 'https://staging.example.com');
ok('ORBITNEST_MCP_MODE still works', r.config.mode === 'tools');
ok('ORBITNEST_MCP_EXEC_MAX_CALLS still works', r.config.maxCalls === 7);
ok('ORBITNEST_MIGRATIONS_DIR still works', r.config.migrationsDir === 'db/migrations');
ok('one notice for ORBITNEST_API_URL naming NESTCORE_API_URL (loadConfig ran twice)',
  count(r.stderr, 'ORBITNEST_API_URL is the old name of NESTCORE_API_URL') === 1);
ok('one notice for ORBITNEST_MCP_MODE', count(r.stderr, 'ORBITNEST_MCP_MODE is the old name of NESTCORE_MCP_MODE') === 1);
ok('one notice for ORBITNEST_MIGRATIONS_DIR (read three times)', count(r.stderr, 'ORBITNEST_MIGRATIONS_DIR is the old name') === 1);
ok('notices are on stderr only; stdout holds just the result', !r.stdout.includes('Deprecated') && r.stdout.trim().split('\n').length === 1);

console.log('NESTCORE_* wins');
r = await configWith({ NESTCORE_API_URL: 'https://api.nestcore.io', ORBITNEST_API_URL: 'https://old.example.com', NESTCORE_MCP_MODE: 'both', ORBITNEST_MCP_MODE: 'tools' });
ok('NESTCORE_API_URL wins', r.config.apiUrl === 'https://api.nestcore.io');
ok('NESTCORE_MCP_MODE wins', r.config.mode === 'both');
ok('no notice when the new name is set', !r.stderr.includes('Deprecated'));

console.log('defaults');
r = await configWith();
ok('no URL configured → https://api.nestcore.io', r.config.apiUrl === 'https://api.nestcore.io');
ok('no notice without legacy names', !r.stderr.includes('Deprecated'));

console.log('old API host');
r = await configWith({ NESTCORE_API_URL: 'https://api.orbitnest.io' });
ok('api.orbitnest.io still used as configured', r.config.apiUrl === 'https://api.orbitnest.io');
ok('one host notice naming api.nestcore.io', count(r.stderr, 'api.orbitnest.io is the old NestCore API host') === 1 && r.stderr.includes('https://api.nestcore.io'));
r = await configWith({ ORBITNEST_API_URL: 'https://API.ORBITNEST.IO/' });
ok('old variable + old host: both notices, once each',
  count(r.stderr, 'ORBITNEST_API_URL is the old name') === 1 && count(r.stderr, 'old NestCore API host') === 1);

console.log('ORBITNEST_ENV_FILE');
const envFile = path.join(tmp, 'mcp.env');
fs.writeFileSync(envFile, 'NESTCORE_API_BASE_PATH=/api/v9\n');
r = await configWith({ ORBITNEST_ENV_FILE: envFile });
ok('ORBITNEST_ENV_FILE is still read', r.config.apiBasePath === '/api/v9');
ok('one notice naming NESTCORE_ENV_FILE', count(r.stderr, 'ORBITNEST_ENV_FILE is the old name of NESTCORE_ENV_FILE') === 1);

console.log('stdio server');
// The built server with legacy settings: its stdout must stay pure JSON-RPC.
const child = spawn(process.execPath, [path.join(dist, 'index.js')], {
  cwd: tmp,
  env: { ...cleanEnv(), ORBITNEST_API_URL: 'https://api.orbitnest.io', ORBITNEST_MCP_MODE: 'code', LOG_LEVEL: 'error' },
  stdio: ['pipe', 'pipe', 'pipe'],
});
let out = '';
let err = '';
child.stdout.on('data', (c) => { out += c; });
child.stderr.on('data', (c) => { err += c; });
child.stdin.write(`${JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'deprecation-test', version: '1.0.0' } },
})}\n`);
const deadline = Date.now() + 15000;
while (!out.includes('"id":1') && Date.now() < deadline) await new Promise((res) => setTimeout(res, 50));
const exited = new Promise((res) => child.once('exit', res));
child.kill();
await exited;
const lines = out.trim().split('\n').filter(Boolean);
ok('the server answers initialize', lines.some((l) => l.includes('"id":1')));
ok('every stdout line is a JSON-RPC message', lines.every((l) => { try { return JSON.parse(l).jsonrpc === '2.0'; } catch { return false; } }));
ok('the notices went to stderr', err.includes('ORBITNEST_API_URL is the old name') && err.includes('old NestCore API host'));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nOK — ${passedCount()} deprecation checks passed.`);
