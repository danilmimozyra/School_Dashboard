import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Each entry upgrades PRAGMA user_version by one. Never edit an applied migration;
// append a new one instead. Normal start-up never drops data.
const MIGRATIONS = [
  `
  CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('teacher', 'caretaker', 'admin')),
      created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 5 AND 100),
      location TEXT NOT NULL CHECK (length(trim(location)) BETWEEN 2 AND 60),
      description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 10 AND 2000),
      category TEXT NOT NULL CHECK (category IN ('equipment','lighting','furniture','plumbing','building','other')),
      priority TEXT NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','resolved')),
      reporter_id TEXT NOT NULL REFERENCES users(id),
      assigned_to_id TEXT REFERENCES users(id),
      photo_path TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      opened_at TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
  );
  CREATE INDEX IF NOT EXISTS reports_status_date ON reports(status, created_at);
  CREATE INDEX IF NOT EXISTS reports_reporter ON reports(reporter_id);

  CREATE TABLE IF NOT EXISTS report_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id TEXT NOT NULL REFERENCES reports(id),
      status TEXT NOT NULL CHECK (status IN ('new','in_progress','resolved')),
      actor_id TEXT NOT NULL REFERENCES users(id),
      note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
      at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS history_report ON report_history(report_id, id);

  -- History is append-only: the database itself refuses edits and deletes.
  CREATE TRIGGER IF NOT EXISTS history_no_update BEFORE UPDATE ON report_history
  BEGIN SELECT RAISE(ABORT, 'report_history is append-only'); END;
  CREATE TRIGGER IF NOT EXISTS history_no_delete BEFORE DELETE ON report_history
  BEGIN SELECT RAISE(ABORT, 'report_history is append-only'); END;
  `,
];

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let v = current; v < MIGRATIONS.length; v += 1) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

/** Runs fn inside BEGIN IMMEDIATE … COMMIT; rolls back on any thrown error. */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // SQLite may already have rolled back on its own (e.g. constraint abort).
    }
    throw err;
  }
}
