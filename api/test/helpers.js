import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { loadConfig, PROJECT_ROOT } from '../src/config.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/services/authService.js';

export const CLIENT_ORIGIN = 'http://127.0.0.1:5173';

// ---- OpenAPI contract validation -------------------------------------------------
const openapi = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'docs', 'openapi.json'), 'utf8'));
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(openapi, 'openapi.json');

const ptr = (s) => s.replace(/~/g, '~0').replace(/\//g, '~1');

/** Asserts that `body` matches the documented response schema of the operation. */
export function assertContract(method, route, status, body) {
  const op = openapi.paths[route]?.[method.toLowerCase()];
  if (!op) throw new Error(`No operation ${method} ${route} in openapi.json`);
  const response = op.responses[String(status)];
  if (!response) throw new Error(`Status ${status} is not documented for ${method} ${route}`);
  const schemaRef = response.content?.['application/json']?.schema;
  if (!schemaRef) {
    if (body !== undefined && body !== '') throw new Error(`${method} ${route} ${status} must have no body`);
    return;
  }
  const id = `openapi.json#/paths/${ptr(route)}/${method.toLowerCase()}/responses/${status}/content/${ptr('application/json')}/schema`;
  const validate = ajv.getSchema(id);
  if (!validate(body)) {
    throw new Error(`${method} ${route} ${status} violates contract: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(body)}`);
  }
}

// ---- Test server ------------------------------------------------------------------
export async function startServer({ dir, ...overrides } = {}) {
  const dataDir = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'zavady-test-'));
  const config = loadConfig({
    dbPath: path.join(dataDir, 'db.sqlite'),
    photoDir: path.join(dataDir, 'photos'),
    corsOrigins: [CLIENT_ORIGIN],
    publicApiBaseUrl: '',
    authRateLimitMax: 1000,
    ...overrides,
  });
  const instance = createApp(config, { log: false });
  const server = await new Promise((resolve) => {
    const s = instance.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1/`;

  async function call(method, route, { token, json, form, headers = {} } = {}) {
    const init = { method, headers: { ...headers } };
    if (token) init.headers.Authorization = `Bearer ${token}`;
    if (json !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof json === 'string' ? json : JSON.stringify(json);
    }
    if (form) init.body = form;
    const res = await fetch(new URL(route.replace(/^\//, ''), base), init);
    const text = await res.text();
    let body = text;
    if ((res.headers.get('content-type') || '').includes('application/json')) body = JSON.parse(text);
    return { status: res.status, headers: res.headers, body };
  }

  return {
    base,
    config,
    dataDir,
    db: instance.db,
    call,
    async createStaff({ email, name = 'Technik Test', role = 'caretaker', password = 'technik-heslo-123' }) {
      instance.db
        .prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(crypto.randomUUID(), email, name, await hashPassword(password), role, new Date().toISOString());
      const res = await call('POST', '/auth/login', { json: { email, password } });
      return res.body;
    },
    async stop() {
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
      instance.close();
    },
  };
}

export function reportForm(fields = {}, photo) {
  const form = new FormData();
  const data = {
    title: 'Nefunkční projektor',
    location: 'Učebna 204',
    description: 'Projektor po zapnutí bliká a obraz po chvíli zmizí.',
    category: 'equipment',
    priority: 'high',
    ...fields,
  };
  for (const [k, v] of Object.entries(data)) if (v !== undefined) form.append(k, v);
  if (photo) form.append('photo', new Blob([photo.bytes], { type: photo.type }), photo.name);
  return form;
}
