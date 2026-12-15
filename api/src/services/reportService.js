import crypto from 'node:crypto';
import { transaction } from '../db/database.js';
import { ApiError, errors } from '../errors.js';
import { CATEGORIES, PRIORITIES, STATUSES, isPlainObject, len, text } from '../validation.js';

export const INITIAL_NOTE = 'Závada nahlášena.';

/**
 * The repair state machine. Only these transitions exist:
 *   new → in_progress → resolved → new (reopen)
 * `noteRequired` means a trimmed note of 5–1000 characters.
 */
export const TRANSITIONS = {
  new: { to: 'in_progress', noteRequired: false },
  in_progress: { to: 'resolved', noteRequired: true },
  resolved: { to: 'new', noteRequired: true },
};

const REPORT_SELECT = `
  SELECT r.*, ru.name AS reporter_name, au.name AS assigned_name
    FROM reports r
    JOIN users ru ON ru.id = r.reporter_id
    LEFT JOIN users au ON au.id = r.assigned_to_id`;

const HISTORY_SELECT = `
  SELECT h.report_id, h.status, h.note, h.at, h.actor_id, u.name AS actor_name
    FROM report_history h
    JOIN users u ON u.id = h.actor_id`;

export function createReportService(db, config, photos) {
  const stmt = {
    all: db.prepare(`${REPORT_SELECT} ORDER BY r.created_at DESC, r.id`),
    one: db.prepare(`${REPORT_SELECT} WHERE r.id = ?`),
    count: db.prepare('SELECT COUNT(*) AS n FROM reports'),
    historyAll: db.prepare(`${HISTORY_SELECT} ORDER BY h.report_id, h.id`),
    historyOne: db.prepare(`${HISTORY_SELECT} WHERE h.report_id = ? ORDER BY h.id`),
    insert: db.prepare(
      `INSERT INTO reports (id, title, location, description, category, priority, status, reporter_id,
                            assigned_to_id, photo_path, created_at, updated_at, opened_at, version)
       VALUES (?, ?, ?, ?, ?, ?, 'new', ?, NULL, ?, ?, ?, ?, 1)`,
    ),
    insertHistory: db.prepare(
      'INSERT INTO report_history (report_id, status, actor_id, note, at) VALUES (?, ?, ?, ?, ?)',
    ),
    rawById: db.prepare('SELECT id, status, version, opened_at FROM reports WHERE id = ?'),
    update: db.prepare(
      `UPDATE reports
          SET status = ?, assigned_to_id = ?, opened_at = ?, updated_at = ?, version = version + 1
        WHERE id = ? AND version = ?`,
    ),
  };

  const historyItem = (h) => ({
    status: h.status,
    at: h.at,
    actor: { id: h.actor_id, name: h.actor_name },
    note: h.note,
  });

  // snake_case row -> camelCase OpenAPI Report (public data only: no e-mails, hashes or tokens)
  const serialize = (r, history) => ({
    id: r.id,
    title: r.title,
    location: r.location,
    description: r.description,
    category: r.category,
    priority: r.priority,
    status: r.status,
    version: r.version,
    reporter: { id: r.reporter_id, name: r.reporter_name },
    assignedTo: r.assigned_to_id ? { id: r.assigned_to_id, name: r.assigned_name } : null,
    photoUrl: photos.url(r.photo_path),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    openedAt: r.opened_at,
    history: history.map(historyItem), // oldest → newest
  });

  function get(id) {
    const row = stmt.one.get(id);
    if (!row) return null;
    return serialize(row, stmt.historyOne.all(id));
  }

  function validateCreate(body) {
    const fields = {};
    const values = {};
    for (const [name, min, max] of [
      ['title', 5, 100],
      ['location', 2, 60],
      ['description', 10, 2000],
    ]) {
      const [v, err] = text(body[name], min, max);
      if (err) fields[name] = err;
      values[name] = v;
    }
    if (!CATEGORIES.includes(body.category)) fields.category = 'Vyberte platnou kategorii.';
    if (!PRIORITIES.includes(body.priority)) fields.priority = 'Vyberte platnou naléhavost.';
    if (Object.keys(fields).length) throw errors.validation(fields);
    return { ...values, category: body.category, priority: body.priority };
  }

  return {
    list() {
      const rows = stmt.all.all();
      if (rows.length > config.maxReports) {
        // The contract forbids silent truncation of the snapshot.
        throw new ApiError(
          503,
          'SNAPSHOT_LIMIT_EXCEEDED',
          `Počet závad překročil limit ${config.maxReports}; je nutné dohodnout stránkování.`,
        );
      }
      const byReport = new Map();
      for (const h of stmt.historyAll.all()) {
        if (!byReport.has(h.report_id)) byReport.set(h.report_id, []);
        byReport.get(h.report_id).push(h);
      }
      return rows.map((r) => serialize(r, byReport.get(r.id) ?? []));
    },

    get,

    /** Validates, stores the photo and inserts report + first history event atomically. */
    async create(body, file, user) {
      if (!isPlainObject(body)) throw errors.badRequest('Očekáván formulář multipart/form-data.');
      const input = validateCreate(body); // reporter, status, dates, version from the client are ignored
      const prepared = await photos.prepare(file);

      if (stmt.count.get().n >= config.maxReports) {
        throw new ApiError(
          503,
          'REPORT_LIMIT_REACHED',
          `Bylo dosaženo limitu ${config.maxReports} závad; je nutné dohodnout stránkování.`,
        );
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const photoName = prepared ? photos.write(prepared) : null;
      try {
        transaction(db, () => {
          stmt.insert.run(
            id, input.title, input.location, input.description, input.category, input.priority,
            user.id, photoName, now, now, now,
          );
          stmt.insertHistory.run(id, 'new', user.id, INITIAL_NOTE, now);
        });
      } catch (err) {
        photos.remove(photoName); // no orphaned files after a failed DB write
        throw err;
      }
      return get(id);
    },

    /** Optimistic-locking state transition; every check and write happens in one transaction. */
    changeStatus(id, expectedVersion, body, user) {
      if (!isPlainObject(body)) throw errors.badRequest('Očekáván JSON objekt.');
      const fields = {};
      if (!STATUSES.includes(body.status)) fields.status = 'Neplatný stav.';
      if (body.note !== undefined && typeof body.note !== 'string') fields.note = 'Poznámka musí být text.';
      else if (typeof body.note === 'string' && len(body.note) > 1000) {
        fields.note = 'Poznámka může mít nejvýše 1000 znaků.';
      }
      if (Object.keys(fields).length) throw errors.validation(fields);
      const note = (body.note ?? '').trim();

      transaction(db, () => {
        const current = stmt.rawById.get(id);
        if (!current) throw errors.notFound('Závada neexistuje.');
        if (current.version !== expectedVersion) {
          throw new ApiError(412, 'VERSION_CONFLICT', 'Závadu mezitím změnil někdo jiný. Načtěte ji znovu.');
        }
        const rule = TRANSITIONS[current.status];
        if (!rule || rule.to !== body.status) {
          throw new ApiError(409, 'INVALID_TRANSITION', 'Tento přechod stavu není povolen.');
        }
        if (rule.noteRequired && (len(note) < 5 || len(note) > 1000)) {
          throw errors.validation({ note: 'Zadejte vysvětlení o délce 5–1000 znaků.' });
        }

        const now = new Date().toISOString();
        const reopening = body.status === 'new';
        const assignedTo = reopening ? null : user.id; // the acting technician takes the report
        const openedAt = reopening ? now : current.opened_at; // SLA clock restarts only on reopen
        const result = stmt.update.run(body.status, assignedTo, openedAt, now, id, expectedVersion);
        if (result.changes !== 1) {
          throw new ApiError(412, 'VERSION_CONFLICT', 'Závadu mezitím změnil někdo jiný. Načtěte ji znovu.');
        }
        stmt.insertHistory.run(id, body.status, user.id, note, now);
      });
      return get(id);
    },
  };
}
