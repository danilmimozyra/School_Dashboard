import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Optional .env in the project root (never committed). Real environment variables win.
const envFile = path.join(PROJECT_ROOT, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

function int(name, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}=${raw}: expected integer ${min}..${max}`);
  }
  return value;
}

// Relative paths are resolved against the project root, not the current working directory.
function dir(name, fallback) {
  const raw = process.env[name] || fallback;
  return path.isAbsolute(raw) ? raw : path.resolve(PROJECT_ROOT, raw);
}

export function loadConfig(overrides = {}) {
  const dataDir = dir('DATA_DIR', 'data');
  const config = {
    host: process.env.HOST || 'localhost',
    port: int('PORT', 3000, { min: 0, max: 65535 }),
    dbPath: process.env.DB_PATH ? dir('DB_PATH') : path.join(dataDir, 'skolni-zavady.sqlite'),
    photoDir: process.env.PHOTO_DIR ? dir('PHOTO_DIR') : path.join(dataDir, 'photos'),
    corsOrigins: (process.env.CORS_ORIGINS || 'http://127.0.0.1:5173')
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    sessionTtlMinutes: int('SESSION_TTL_MINUTES', 60, { max: 60 * 24 * 30 }),
    authRateLimitWindowMinutes: int('AUTH_RATE_LIMIT_WINDOW_MINUTES', 15),
    authRateLimitMax: int('AUTH_RATE_LIMIT_MAX', 20),
    // Optional absolute public origin for photo links, e.g. https://api.example.cz/api/v1/
    // Empty = links relative to the API base ("photos/<file>").
    publicApiBaseUrl: (process.env.PUBLIC_API_BASE_URL || '').trim(),
    maxReports: 2000,
    maxPhotoBytes: 5 * 1024 * 1024,
    ...overrides,
  };
  if (config.publicApiBaseUrl && !config.publicApiBaseUrl.endsWith('/')) {
    config.publicApiBaseUrl += '/';
  }
  return config;
}
