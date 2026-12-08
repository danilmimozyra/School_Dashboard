-- PROPOSAL for the partner team, not a local client database/migration.
-- Photo bytes live in partner-controlled file/object storage.
PRAGMA foreign_keys = ON;

CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL, -- Argon2id/bcrypt via a maintained server library; never plaintext
    role TEXT NOT NULL CHECK (role IN ('teacher', 'caretaker', 'admin')),
    created_at TEXT NOT NULL
);

CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY, -- hash of random opaque token; return the token only at login
    user_id TEXT NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE reports (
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
CREATE INDEX reports_status_date ON reports(status, created_at);
CREATE INDEX reports_reporter ON reports(reporter_id);

CREATE TABLE report_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id TEXT NOT NULL REFERENCES reports(id),
    status TEXT NOT NULL CHECK (status IN ('new','in_progress','resolved')),
    actor_id TEXT NOT NULL REFERENCES users(id),
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
    at TEXT NOT NULL
);
CREATE INDEX history_report ON report_history(report_id, id);

-- Server must wrap report creation/status change + history append in a transaction.
-- SQL CHECK does not replace authorization or validation of state transitions.
-- API serializes snake_case columns into camelCase OpenAPI objects.
-- Use UTC ISO 8601 timestamps consistently and parameterized SQL queries.
