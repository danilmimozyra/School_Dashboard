import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import sharp from 'sharp';
import { PROJECT_ROOT } from '../src/config.js';
import { CLIENT_ORIGIN, assertContract, reportForm, startServer } from './helpers.js';

const png = () => sharp({ create: { width: 64, height: 48, channels: 3, background: '#3366cc' } }).png().toBuffer();
const jpeg = () => sharp({ create: { width: 64, height: 48, channels: 3, background: '#cc6633' } }).jpeg().toBuffer();
const photoFiles = (srv) => fs.readdirSync(srv.config.photoDir);

describe('Školní závady API', () => {
  let srv;
  let teacher; // { accessToken, user }
  let caretaker;
  let otherCaretaker;

  before(async () => {
    srv = await startServer();
  });
  after(() => srv.stop());

  test('empty database: public list returns items: [] without any user or token', async () => {
    const res = await srv.call('GET', '/reports');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { items: [] });
    assertContract('GET', '/reports', 200, res.body);
  });

  describe('registration and login', () => {
    test('register creates a teacher and returns token + full own user', async () => {
      const res = await srv.call('POST', '/auth/register', {
        json: { name: '  Eva Učitelová ', email: ' Eva@Skola.CZ ', password: 'heslo-pro-evu' },
      });
      assert.equal(res.status, 201);
      assertContract('POST', '/auth/register', 201, res.body);
      assert.equal(res.body.user.role, 'teacher');
      assert.equal(res.body.user.name, 'Eva Učitelová');
      assert.equal(res.body.user.email, 'eva@skola.cz');
      assert.match(res.body.accessToken, /^[A-Za-z0-9_-]{43}$/);
      teacher = res.body;
    });

    test('submitted role=admin is rejected and creates no account', async () => {
      const res = await srv.call('POST', '/auth/register', {
        json: { name: 'Hacker', email: 'hack@skola.cz', password: 'hacker-heslo-1', role: 'admin' },
      });
      assert.equal(res.status, 422);
      assertContract('POST', '/auth/register', 422, res.body);
      assert.ok(res.body.error.fields.role);
      const login = await srv.call('POST', '/auth/login', { json: { email: 'hack@skola.cz', password: 'hacker-heslo-1' } });
      assert.equal(login.status, 401);
    });

    test('duplicate e-mail (any letter case) gives 409', async () => {
      const res = await srv.call('POST', '/auth/register', {
        json: { name: 'Eva Druhá', email: 'EVA@skola.cz', password: 'jine-heslo-123' },
      });
      assert.equal(res.status, 409);
      assertContract('POST', '/auth/register', 409, res.body);
    });

    test('validation errors map to form field names', async () => {
      const res = await srv.call('POST', '/auth/register', { json: { name: 'E', email: 'nope', password: 'short' } });
      assert.equal(res.status, 422);
      assert.deepEqual(Object.keys(res.body.error.fields).sort(), ['email', 'name', 'password']);
    });

    test('password is not trimmed', async () => {
      const res = await srv.call('POST', '/auth/register', {
        json: { name: 'Petr Mezera', email: 'petr@skola.cz', password: '  mezery-kolem  ' },
      });
      assert.equal(res.status, 201);
      const bad = await srv.call('POST', '/auth/login', { json: { email: 'petr@skola.cz', password: 'mezery-kolem' } });
      assert.equal(bad.status, 401);
      const good = await srv.call('POST', '/auth/login', { json: { email: 'petr@skola.cz', password: '  mezery-kolem  ' } });
      assert.equal(good.status, 200);
    });

    test('wrong password and unknown account both give the same 401', async () => {
      const wrong = await srv.call('POST', '/auth/login', { json: { email: 'eva@skola.cz', password: 'spatne-heslo' } });
      const unknown = await srv.call('POST', '/auth/login', { json: { email: 'nikdo@skola.cz', password: 'spatne-heslo' } });
      assert.equal(wrong.status, 401);
      assert.equal(unknown.status, 401);
      assert.deepEqual(wrong.body, unknown.body);
      assertContract('POST', '/auth/login', 401, wrong.body);
    });

    test('login returns token and full user; /auth/me resolves it', async () => {
      const res = await srv.call('POST', '/auth/login', { json: { email: 'EVA@skola.cz', password: 'heslo-pro-evu' } });
      assert.equal(res.status, 200);
      assertContract('POST', '/auth/login', 200, res.body);
      const me = await srv.call('GET', '/auth/me', { token: res.body.accessToken });
      assert.equal(me.status, 200);
      assertContract('GET', '/auth/me', 200, me.body);
      assert.deepEqual(me.body.user, teacher.user);
    });

    test('/auth/me without or with a bad token gives 401', async () => {
      assert.equal((await srv.call('GET', '/auth/me')).status, 401);
      const bad = await srv.call('GET', '/auth/me', { token: 'x'.repeat(43) });
      assert.equal(bad.status, 401);
      assertContract('GET', '/auth/me', 401, bad.body);
    });

    test('tokens and password hashes are not stored in plain form', () => {
      const s = srv.db.prepare('SELECT token_hash FROM sessions').all();
      assert.ok(s.every((r) => /^[a-f0-9]{64}$/.test(r.token_hash) && r.token_hash !== teacher.accessToken));
      const u = srv.db.prepare("SELECT password_hash FROM users WHERE email = 'eva@skola.cz'").get();
      assert.match(u.password_hash, /^\$argon2id\$/);
    });
  });

  describe('reports', () => {
    let report; // created without photo
    let photoReport;

    before(async () => {
      caretaker = await srv.createStaff({ email: 'technik@skola.cz', name: 'Karel Technik' });
      otherCaretaker = await srv.createStaff({ email: 'admin@skola.cz', name: 'Alena Admin', role: 'admin' });
    });

    test('creating without a session gives 401', async () => {
      const res = await srv.call('POST', '/reports', { form: reportForm() });
      assert.equal(res.status, 401);
      assertContract('POST', '/reports', 401, res.body);
    });

    test('create ignores client-supplied reporter/status/version and returns full entity', async () => {
      const form = reportForm({ title: '  Nefunkční projektor  ', status: 'resolved', version: '7', reporterId: 'evil' });
      form.append('createdAt', '2000-01-01T00:00:00.000Z');
      const res = await srv.call('POST', '/reports', { token: teacher.accessToken, form });
      assert.equal(res.status, 201);
      assertContract('POST', '/reports', 201, res.body);
      report = res.body.report;
      assert.equal(report.title, 'Nefunkční projektor');
      assert.equal(report.status, 'new');
      assert.equal(report.version, 1);
      assert.equal(report.assignedTo, null);
      assert.equal(report.photoUrl, null);
      assert.deepEqual(report.reporter, { id: teacher.user.id, name: teacher.user.name });
      assert.equal(report.createdAt, report.openedAt);
      assert.equal(report.createdAt, report.updatedAt);
      assert.notEqual(report.createdAt, '2000-01-01T00:00:00.000Z');
      assert.equal(report.history.length, 1);
      assert.deepEqual(report.history[0], {
        status: 'new',
        at: report.createdAt,
        actor: { id: teacher.user.id, name: teacher.user.name },
        note: 'Závada nahlášena.',
      });
      assert.equal(res.headers.get('etag'), '"1"');
    });

    test('server-side validation gives 422 with field names', async () => {
      const res = await srv.call('POST', '/reports', {
        token: teacher.accessToken,
        form: reportForm({ title: '   ab   ', location: 'X', description: 'krátké', category: 'cars', priority: 'asap' }),
      });
      assert.equal(res.status, 422);
      assertContract('POST', '/reports', 422, res.body);
      assert.deepEqual(Object.keys(res.body.error.fields).sort(), ['category', 'description', 'location', 'priority', 'title']);
    });

    test('photo upload is stored by the API and served publicly via photoUrl', async () => {
      const bytes = await png();
      const res = await srv.call('POST', '/reports', {
        token: teacher.accessToken,
        form: reportForm({ title: 'Prasklé umyvadlo' , category: 'plumbing', priority: 'urgent' }, { bytes, type: 'image/png', name: '../../evil name.png' }),
      });
      assert.equal(res.status, 201);
      photoReport = res.body.report;
      assert.match(photoReport.photoUrl, /^photos\/[a-f0-9]{32}\.png$/);
      const fileName = photoReport.photoUrl.split('/').pop();
      assert.ok(photoFiles(srv).includes(fileName), 'file exists in the API photo directory');

      const img = await fetch(new URL(photoReport.photoUrl, srv.base)); // relative to API base, no Authorization
      assert.equal(img.status, 200);
      assert.equal(img.headers.get('content-type'), 'image/png');
      assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
      const meta = await sharp(Buffer.from(await img.arrayBuffer())).metadata();
      assert.equal(meta.width, 64);
    });

    test('JPEG and WebP are accepted', async () => {
      for (const [bytes, type, ext] of [
        [await jpeg(), 'image/jpeg', 'jpg'],
        [await sharp(await png()).webp().toBuffer(), 'image/webp', 'webp'],
      ]) {
        const res = await srv.call('POST', '/reports', {
          token: teacher.accessToken,
          form: reportForm({}, { bytes, type, name: `foto.${ext}` }),
        });
        assert.equal(res.status, 201);
        assert.ok(res.body.report.photoUrl.endsWith(`.${ext}`));
      }
    });

    test('an empty file input is treated as "no photo"', async () => {
      const form = reportForm();
      form.append('photo', new Blob([], { type: 'application/octet-stream' }), '');
      const res = await srv.call('POST', '/reports', { token: teacher.accessToken, form });
      assert.equal(res.status, 201);
      assert.equal(res.body.report.photoUrl, null);
    });

    test('bad photos are rejected (415/413) and leave no orphaned files or reports', async () => {
      const filesBefore = photoFiles(srv).length;
      const countBefore = (await srv.call('GET', '/reports')).body.items.length;
      const cases = [
        [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 'x.svg', 415],
        [Buffer.from('this is not an image at all'), 'image/png', 'x.png', 415],
        [await jpeg(), 'image/png', 'x.png', 415], // MIME and signature disagree
        [Buffer.concat([(await png()).subarray(0, 40), Buffer.alloc(200)]), 'image/png', 'broken.png', 415], // undecodable
        [Buffer.concat([await png(), Buffer.alloc(5 * 1024 * 1024)]), 'image/png', 'big.png', 413],
      ];
      for (const [bytes, type, name, expected] of cases) {
        const res = await srv.call('POST', '/reports', { token: teacher.accessToken, form: reportForm({}, { bytes, type, name }) });
        assert.equal(res.status, expected, `${name} → ${expected}`);
        assertContract('POST', '/reports', expected, res.body);
        assert.ok(res.body.error.fields.photo);
      }
      assert.equal(photoFiles(srv).length, filesBefore);
      assert.equal((await srv.call('GET', '/reports')).body.items.length, countBefore);
    });

    test('a JSON body instead of multipart is rejected with JSON error', async () => {
      const res = await srv.call('POST', '/reports', { token: teacher.accessToken, json: { title: 'x' } });
      assert.equal(res.status, 400);
      assertContract('POST', '/reports', 400, res.body);
    });

    test('public list and detail contain no e-mails, hashes or tokens', async () => {
      const list = await srv.call('GET', '/reports');
      assert.equal(list.status, 200);
      assertContract('GET', '/reports', 200, list.body);
      const raw = JSON.stringify(list.body);
      for (const secret of ['@skola.cz', 'argon2', 'email', 'password', teacher.accessToken]) {
        assert.ok(!raw.includes(secret), `list must not contain ${secret}`);
      }
      assert.ok(list.body.items.every((r) => Array.isArray(r.history) && r.history.length >= 1));

      const detail = await srv.call('GET', `/reports/${report.id}`);
      assert.equal(detail.status, 200);
      assertContract('GET', '/reports/{id}', 200, detail.body);
      assert.deepEqual(detail.body.report, report);
    });

    test('unknown report id gives 404 JSON', async () => {
      const res = await srv.call('GET', '/reports/does-not-exist');
      assert.equal(res.status, 404);
      assertContract('GET', '/reports/{id}', 404, res.body);
    });

    describe('repair state machine', () => {
      const patch = (token, id, version, json) =>
        srv.call('PATCH', `/reports/${id}/status`, { token, json, headers: version === undefined ? {} : { 'If-Match': version } });

      test('teacher cannot change status, even of own report (403); guest gets 401', async () => {
        const res = await patch(teacher.accessToken, report.id, '"1"', { status: 'in_progress', note: '' });
        assert.equal(res.status, 403);
        assertContract('PATCH', '/reports/{id}/status', 403, res.body);
        assert.equal((await patch(undefined, report.id, '"1"', { status: 'in_progress', note: '' })).status, 401);
      });

      test('missing or malformed If-Match gives 400', async () => {
        for (const v of [undefined, '1', 'W/"1"', '"0"', '"abc"']) {
          const res = await patch(caretaker.accessToken, report.id, v, { status: 'in_progress', note: '' });
          assert.equal(res.status, 400, `If-Match ${v}`);
          assertContract('PATCH', '/reports/{id}/status', 400, res.body);
        }
      });

      test('invalid status value gives 422, unknown report 404', async () => {
        const bad = await patch(caretaker.accessToken, report.id, '"1"', { status: 'done', note: '' });
        assert.equal(bad.status, 422);
        const missing = await patch(caretaker.accessToken, 'nope', '"1"', { status: 'in_progress', note: '' });
        assert.equal(missing.status, 404);
        assertContract('PATCH', '/reports/{id}/status', 404, missing.body);
      });

      test('new → resolved directly and same-status writes are 409', async () => {
        for (const status of ['resolved', 'new']) {
          const res = await patch(caretaker.accessToken, report.id, '"1"', { status, note: 'Pokus o přeskočení' });
          assert.equal(res.status, 409);
          assertContract('PATCH', '/reports/{id}/status', 409, res.body);
        }
      });

      test('new → in_progress: note optional, assigns technician, keeps openedAt', async () => {
        const res = await patch(caretaker.accessToken, report.id, '"1"', { status: 'in_progress', note: '' });
        assert.equal(res.status, 200);
        assertContract('PATCH', '/reports/{id}/status', 200, res.body);
        const r = res.body.report;
        assert.equal(r.status, 'in_progress');
        assert.equal(r.version, 2);
        assert.deepEqual(r.assignedTo, { id: caretaker.user.id, name: 'Karel Technik' });
        assert.equal(r.openedAt, report.openedAt);
        assert.equal(r.createdAt, report.createdAt);
        assert.ok(r.updatedAt >= report.updatedAt);
        assert.equal(r.history.length, 2);
        assert.deepEqual(r.history[1].actor, { id: caretaker.user.id, name: 'Karel Technik' });
        assert.equal(res.headers.get('etag'), '"2"');
        report = r;
      });

      test('stale version gives 412 and writes nothing', async () => {
        const res = await patch(caretaker.accessToken, report.id, '"1"', { status: 'resolved', note: 'Vyměněna lampa projektoru.' });
        assert.equal(res.status, 412);
        assertContract('PATCH', '/reports/{id}/status', 412, res.body);
        const now = (await srv.call('GET', `/reports/${report.id}`)).body.report;
        assert.deepEqual(now, report);
      });

      test('resolving requires a trimmed note of 5–1000 chars (422)', async () => {
        for (const note of ['', '   ok   ', 'x'.repeat(1001)]) {
          const res = await patch(caretaker.accessToken, report.id, '"2"', { status: 'resolved', note });
          assert.equal(res.status, 422, JSON.stringify(note).slice(0, 20));
          assertContract('PATCH', '/reports/{id}/status', 422, res.body);
          assert.ok(res.body.error.fields.note);
        }
        const res = await patch(caretaker.accessToken, report.id, '"2"', { status: 'resolved' });
        assert.equal(res.status, 422);
      });

      test('any technician (or admin) can finish a colleague’s work', async () => {
        const res = await patch(otherCaretaker.accessToken, report.id, '"2"', {
          status: 'resolved',
          note: '  Vyměněna lampa projektoru.  ',
        });
        assert.equal(res.status, 200);
        const r = res.body.report;
        assert.equal(r.status, 'resolved');
        assert.equal(r.version, 3);
        assert.deepEqual(r.assignedTo, { id: otherCaretaker.user.id, name: 'Alena Admin' });
        assert.equal(r.history.at(-1).note, 'Vyměněna lampa projektoru.');
        assert.equal(r.openedAt, report.openedAt);
        report = r;
      });

      test('resolved → in_progress is not allowed (409)', async () => {
        const res = await patch(caretaker.accessToken, report.id, '"3"', { status: 'in_progress', note: 'Znovu' });
        assert.equal(res.status, 409);
      });

      test('reopening clears assignee, resets openedAt, keeps createdAt and history', async () => {
        await new Promise((r) => setTimeout(r, 5));
        const res = await patch(caretaker.accessToken, report.id, '"3"', { status: 'new', note: 'Projektor opět bliká.' });
        assert.equal(res.status, 200);
        const r = res.body.report;
        assert.equal(r.status, 'new');
        assert.equal(r.version, 4);
        assert.equal(r.assignedTo, null);
        assert.ok(r.openedAt > report.openedAt, 'openedAt moved forward');
        assert.equal(r.openedAt, r.updatedAt);
        assert.equal(r.createdAt, report.createdAt);
        assert.deepEqual(r.history.map((h) => h.status), ['new', 'in_progress', 'resolved', 'new']);
        assert.deepEqual(r.history.slice(0, 3), report.history);
        report = r;
      });

      test('two concurrent updates with the same version: exactly one wins', async () => {
        const body = { status: 'in_progress', note: '' };
        const results = await Promise.all([
          patch(caretaker.accessToken, report.id, '"4"', body),
          patch(otherCaretaker.accessToken, report.id, '"4"', body),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 412]);
        const now = (await srv.call('GET', `/reports/${report.id}`)).body.report;
        assert.equal(now.version, 5);
        assert.equal(now.history.length, 5);
      });

      test('history is append-only at the database level', () => {
        assert.throws(() => srv.db.prepare("UPDATE report_history SET note = 'x'").run(), /append-only/);
        assert.throws(() => srv.db.prepare('DELETE FROM report_history').run(), /append-only/);
      });
    });
  });

  describe('sessions', () => {
    test('logout returns 204 without body and revokes only that token', async () => {
      const a = (await srv.call('POST', '/auth/login', { json: { email: 'eva@skola.cz', password: 'heslo-pro-evu' } })).body;
      const b = (await srv.call('POST', '/auth/login', { json: { email: 'eva@skola.cz', password: 'heslo-pro-evu' } })).body;
      const res = await srv.call('POST', '/auth/logout', { token: a.accessToken });
      assert.equal(res.status, 204);
      assert.equal(res.body, '');
      assert.equal((await srv.call('GET', '/auth/me', { token: a.accessToken })).status, 401);
      assert.equal((await srv.call('POST', '/reports', { token: a.accessToken, form: reportForm() })).status, 401);
      assert.equal((await srv.call('GET', '/auth/me', { token: b.accessToken })).status, 200);
    });

    test('expired session no longer works', async () => {
      const s = (await srv.call('POST', '/auth/login', { json: { email: 'eva@skola.cz', password: 'heslo-pro-evu' } })).body;
      srv.db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
      const res = await srv.call('GET', '/auth/me', { token: s.accessToken });
      assert.equal(res.status, 401);
    });

    test('session lifetime follows SESSION_TTL_MINUTES (default 60)', async () => {
      const before = Date.now();
      await srv.call('POST', '/auth/login', { json: { email: 'eva@skola.cz', password: 'heslo-pro-evu' } });
      const row = srv.db.prepare('SELECT expires_at FROM sessions ORDER BY created_at DESC LIMIT 1').get();
      const minutes = (Date.parse(row.expires_at) - before) / 60_000;
      assert.ok(minutes > 59.9 && minutes <= 60.1, `ttl ${minutes}`);
    });
  });

  describe('HTTP plumbing', () => {
    test('CORS preflight for the client origin', async () => {
      const res = await fetch(new URL('reports/x/status', srv.base), {
        method: 'OPTIONS',
        headers: { Origin: CLIENT_ORIGIN, 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'authorization,content-type,if-match' },
      });
      assert.equal(res.status, 204);
      assert.equal(res.headers.get('access-control-allow-origin'), CLIENT_ORIGIN);
      assert.match(res.headers.get('access-control-allow-methods'), /PATCH/);
      assert.match(res.headers.get('access-control-allow-headers'), /If-Match/);
      assert.equal(res.headers.get('access-control-allow-credentials'), null);
      assert.match(res.headers.get('vary'), /Origin/);
    });

    test('CORS headers are present on error responses', async () => {
      const res = await srv.call('GET', '/auth/me', { headers: { Origin: CLIENT_ORIGIN } });
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('access-control-allow-origin'), CLIENT_ORIGIN);
    });

    test('other origins (e.g. http://localhost:5173) are not allowed', async () => {
      const res = await srv.call('GET', '/reports', { headers: { Origin: 'http://localhost:5173' } });
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    });

    test('invalid JSON and unknown routes return the unified JSON error', async () => {
      const badJson = await srv.call('POST', '/auth/login', { json: '{"email":' });
      assert.equal(badJson.status, 400);
      assertContract('POST', '/auth/login', 400, badJson.body);
      const unknown = await srv.call('GET', '/nothing-here');
      assert.equal(unknown.status, 404);
      assert.equal(unknown.body.error.code, 'NOT_FOUND');
    });
  });
});

test('auth endpoints are rate-limited with 429 + Retry-After', async () => {
  const srv = await startServer({ authRateLimitMax: 3 });
  try {
    let last;
    for (let i = 0; i < 4; i += 1) {
      last = await srv.call('POST', '/auth/login', { json: { email: 'a@b.cz', password: 'whatever-123' } });
    }
    assert.equal(last.status, 429);
    assertContract('POST', '/auth/login', 429, last.body);
    assert.ok(Number(last.headers.get('retry-after')) > 0);
  } finally {
    await srv.stop();
  }
});

test('data and photos survive a server restart', async () => {
  const first = await startServer();
  const reg = await first.call('POST', '/auth/register', { json: { name: 'Jana', email: 'jana@skola.cz', password: 'heslo-jany-1' } });
  const created = await first.call('POST', '/reports', {
    token: reg.body.accessToken,
    form: reportForm({}, { bytes: await png(), type: 'image/png', name: 'a.png' }),
  });
  await first.stop();

  const second = await startServer({ dir: first.dataDir });
  try {
    const list = await second.call('GET', '/reports');
    assert.deepEqual(list.body.items, [created.body.report]);
    const img = await fetch(new URL(created.body.report.photoUrl, second.base));
    assert.equal(img.status, 200);
    const login = await second.call('POST', '/auth/login', { json: { email: 'jana@skola.cz', password: 'heslo-jany-1' } });
    assert.equal(login.status, 200);
  } finally {
    await second.stop();
  }
});

test('report list refuses to silently truncate beyond the limit', async () => {
  const srv = await startServer({ maxReports: 2 });
  try {
    const { accessToken } = (await srv.call('POST', '/auth/register', { json: { name: 'Jan', email: 'jan@skola.cz', password: 'heslo-jana-1' } })).body;
    for (let i = 0; i < 2; i += 1) {
      assert.equal((await srv.call('POST', '/reports', { token: accessToken, form: reportForm() })).status, 201);
    }
    const third = await srv.call('POST', '/reports', { token: accessToken, form: reportForm() });
    assert.equal(third.status, 503);
    assertContract('POST', '/reports', 503, third.body);
  } finally {
    await srv.stop();
  }
});

test('create-staff CLI creates a caretaker that can log in', async () => {
  const srv = await startServer();
  try {
    const env = { ...process.env, DB_PATH: srv.config.dbPath, PHOTO_DIR: srv.config.photoDir, STAFF_PASSWORD: 'cli-heslo-12345' };
    const out = execFileSync(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', path.join(PROJECT_ROOT, 'scripts', 'create-staff.js'), '--email', 'Udrzbar@Skola.cz', '--name', 'Pan Údržbář'],
      { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    assert.match(out, /caretaker/);
    const login = await srv.call('POST', '/auth/login', { json: { email: 'udrzbar@skola.cz', password: 'cli-heslo-12345' } });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.role, 'caretaker');
    assert.throws(() =>
      execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(PROJECT_ROOT, 'scripts', 'create-staff.js'), '--email', 'udrzbar@skola.cz', '--name', 'X Y'], {
        env,
        stdio: 'ignore',
      }),
    );
  } finally {
    await srv.stop();
  }
});
