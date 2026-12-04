import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ApiRepository, ApiError, validateBaseUrl } from '../src/api.js';
import { createStaticServer } from '../scripts/serve.mjs';

const memory = () => { const map = new Map(); return { getItem: key => map.get(key) || null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) }; };
const user = { id: 'u1', name: 'Test Teacher', email: 'test@skola.cz', role: 'teacher' };
const report = { id: 'ZAV-1', title: 'Test projector', location: '204', description: 'Not working today.', category: 'equipment', priority: 'high', status: 'new', version: 1, reporter: user, assignedTo: null, photoUrl: null, createdAt: '2026-12-04T12:00:00Z', openedAt: '2026-12-04T12:00:00Z', updatedAt: '2026-12-04T12:00:00Z', history: [] };

async function listen(server) { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${server.address().port}`; }

test('REST adapter exchanges real HTTP requests, multipart photo and optimistic version header', async t => {
  const received = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    received.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() });
    res.setHeader('Content-Type', 'application/json');
    const body = req.url.endsWith('/auth/login') ? { user, accessToken: 'test-token' } : req.url.endsWith('/auth/me') ? { user } : req.method === 'GET' && req.url.endsWith('/reports') ? { items: [report] } : { report };
    res.end(JSON.stringify(body));
  });
  const base = await listen(server); t.after(() => new Promise(resolve => server.close(resolve)));
  const repo = new ApiRepository(`${base}/api/v1`, fetch, memory());
  assert.deepEqual(await repo.login(user.email, 'secret'), user);
  assert.equal((await repo.currentUser()).id, 'u1');
  assert.equal((await repo.list()).length, 1);
  assert.equal((await repo.get('ZAV-1')).id, 'ZAV-1');
  await repo.create({ title: 'Projector', description: 'Photo attached', location: '204', category: 'equipment', priority: 'normal' }, new File(['image'], 'photo.png', { type: 'image/png' }));
  await repo.changeStatus(report, 'in_progress', 'Přebírám.');
  assert.equal(received[1].headers.authorization, 'Bearer test-token');
  assert.match(received[4].headers['content-type'], /^multipart\/form-data; boundary=/);
  assert.match(received[4].body, /filename="photo.png"/);
  assert.equal(received[5].headers['if-match'], '"1"');
  assert.deepEqual(JSON.parse(received[5].body), { status: 'in_progress', note: 'Přebírám.' });
  await repo.logout(); assert.equal(repo.token, null);
});
test('expired auth clears token, conflicts and validation remain actionable', async () => {
  const store = memory(); store.setItem('skolni-zavady-token:http://localhost:3000/api/v1', 'expired');
  const repo = new ApiRepository('http://localhost:3000/api/v1', async () => new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED' } }), { status: 401 }), store);
  await assert.rejects(repo.currentUser(), error => error instanceof ApiError && error.status === 401);
  assert.equal(repo.token, null); assert.equal(store.getItem(repo.tokenKey), null);
  repo.fetcher = async () => new Response(JSON.stringify({ error: { code: 'VERSION_CONFLICT' } }), { status: 412 });
  await assert.rejects(repo.changeStatus(report, 'in_progress', ''), error => error.status === 412);
  repo.fetcher = async () => new Response(JSON.stringify({ error: { code: 'VALIDATION_ERROR', fields: { title: 'Too short' } } }), { status: 422 });
  await assert.rejects(repo.create({}, null), error => error.fields.title === 'Too short');
});
test('malformed data, duplicate IDs, HTML errors, network failure and unsafe base addresses are rejected', async () => {
  const repo = new ApiRepository('http://localhost:3000/api/v1', async () => new Response(JSON.stringify({ items: [report, report] })), memory());
  await assert.rejects(repo.list(), error => error.code === 'INVALID_RESPONSE');
  repo.fetcher = async () => new Response('<html>Wrong server</html>', { status: 502 });
  await assert.rejects(repo.list(), error => error.code === 'INVALID_RESPONSE');
  repo.fetcher = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(repo.list(), error => error.code === 'NETWORK');
  for (const url of ['javascript:alert(1)', 'https://user:pass@example.com', 'https://example.com/api?key=secret', 'http://school.example/api']) assert.throws(() => validateBaseUrl(url));
  assert.equal(validateBaseUrl('https://school.example/api/v1/'), 'https://school.example/api/v1');
});
test('static server serves frontend, rejects mutations and does not expose local files', async t => {
  const server = createStaticServer(); const base = await listen(server);
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal((await fetch(base)).status, 200);
  assert.match((await fetch(`${base}/src/app.js`)).headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${base}/package.json`)).status, 404);
  assert.equal((await fetch(`${base}/api/v1/reports`)).status, 404);
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
});
