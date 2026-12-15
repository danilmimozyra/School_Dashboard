import crypto from 'node:crypto';
import { hash, verify, Algorithm } from '@node-rs/argon2';
import { ApiError, errors } from '../errors.js';
import { isPlainObject, normalizeEmail, password as checkPassword, text } from '../validation.js';

// Argon2id with OWASP-recommended baseline parameters (19 MiB, 2 iterations).
const ARGON2_OPTIONS = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

const REGISTER_FIELDS = new Set(['name', 'email', 'password']);

export const hashPassword = (plain) => hash(plain, ARGON2_OPTIONS);

/** SHA-256 is fine for a 256-bit random token (not for human passwords). */
const hashToken = (token) => crypto.createHash('sha256').update(token, 'utf8').digest('hex');

export const toUser = (row) => ({ id: row.id, name: row.name, email: row.email, role: row.role });

export function createAuthService(db, config) {
  const stmt = {
    userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
    insertUser: db.prepare(
      'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'),
    sessionUser: db.prepare(
      `SELECT s.expires_at, u.id, u.name, u.email, u.role
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`,
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    deleteExpired: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  };

  // Used to spend the same time on unknown e-mails as on wrong passwords.
  let dummyHash;
  const getDummyHash = async () => (dummyHash ??= await hashPassword(crypto.randomBytes(24).toString('hex')));

  function createSession(userId) {
    const now = new Date();
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + config.sessionTtlMinutes * 60_000).toISOString();
    stmt.deleteExpired.run(now.toISOString());
    stmt.insertSession.run(hashToken(token), userId, expiresAt, now.toISOString());
    return token; // the only place the raw token exists; it is never stored or logged
  }

  return {
    async register(body) {
      if (!isPlainObject(body)) throw errors.badRequest('Očekáván JSON objekt.');
      const fields = {};
      for (const key of Object.keys(body)) {
        if (!REGISTER_FIELDS.has(key)) fields[key] = 'Toto pole není povoleno.';
      }
      const [name, nameErr] = text(body.name, 2, 100);
      if (nameErr) fields.name = nameErr;
      const [email, emailErr] = normalizeEmail(body.email);
      if (emailErr) fields.email = emailErr;
      const pwErr = checkPassword(body.password);
      if (pwErr) fields.password = pwErr;
      if (Object.keys(fields).length) throw errors.validation(fields);

      const emailTaken = () =>
        new ApiError(409, 'EMAIL_TAKEN', 'Účet s tímto e-mailem už existuje.', {
          email: 'Účet s tímto e-mailem už existuje.',
        });
      if (stmt.userByEmail.get(email)) throw emailTaken();

      const passwordHash = await hashPassword(body.password);
      const user = { id: crypto.randomUUID(), name, email, role: 'teacher' }; // role is never taken from input
      try {
        stmt.insertUser.run(user.id, email, name, passwordHash, user.role, new Date().toISOString());
      } catch (err) {
        if (/UNIQUE/i.test(String(err.message))) throw emailTaken(); // concurrent registration
        throw err;
      }
      return { accessToken: createSession(user.id), user };
    },

    async login(body) {
      if (!isPlainObject(body)) throw errors.badRequest('Očekáván JSON objekt.');
      if (typeof body.email !== 'string' || typeof body.password !== 'string' || !body.password) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Zadejte e-mail a heslo.');
      }
      const row = stmt.userByEmail.get(body.email.trim().toLowerCase());
      const ok = row
        ? await verify(row.password_hash, body.password)
        : (await verify(await getDummyHash(), body.password), false);
      if (!ok) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Nesprávný e-mail nebo heslo.');
      return { accessToken: createSession(row.id), user: toUser(row) };
    },

    /** Returns { user, tokenHash } for a valid, unexpired token, otherwise null. */
    resolveToken(token) {
      const tokenHash = hashToken(token);
      const row = stmt.sessionUser.get(tokenHash);
      if (!row) return null;
      if (row.expires_at <= new Date().toISOString()) {
        stmt.deleteSession.run(tokenHash);
        return null;
      }
      return { user: toUser(row), tokenHash };
    },

    logout(tokenHash) {
      stmt.deleteSession.run(tokenHash);
    },

    purgeExpiredSessions() {
      stmt.deleteExpired.run(new Date().toISOString());
    },
  };
}
