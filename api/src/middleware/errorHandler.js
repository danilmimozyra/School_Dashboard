import multer from 'multer';
import { ApiError } from '../errors.js';

function send(res, status, code, message, fields) {
  const error = { code, message };
  if (fields && Object.keys(fields).length > 0) error.fields = fields;
  res.status(status).json({ error });
}

export function notFoundHandler(req, res) {
  send(res, 404, 'NOT_FOUND', 'Požadovaný endpoint neexistuje.');
}

// Express recognises error middleware by its four parameters.
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return res.end();

  if (err instanceof ApiError) {
    return send(res, err.status, err.code, err.message, err.fields);
  }

  if (err instanceof multer.MulterError) {
    switch (err.code) {
      case 'LIMIT_FILE_SIZE':
        return send(res, 413, 'PHOTO_TOO_LARGE', 'Fotografie může mít nejvýše 5 MiB.', {
          photo: 'Fotografie může mít nejvýše 5 MiB.',
        });
      case 'LIMIT_UNEXPECTED_FILE':
      case 'LIMIT_FILE_COUNT':
        return send(res, 422, 'VALIDATION_ERROR', 'Lze přiložit nejvýše jednu fotografii v poli photo.', {
          [err.field || 'photo']: 'Lze přiložit nejvýše jednu fotografii.',
        });
      default:
        return send(res, 400, 'BAD_MULTIPART', 'Formulář se nepodařilo zpracovat.');
    }
  }

  // body-parser (express.json) errors
  if (err && err.type === 'entity.parse.failed') {
    return send(res, 400, 'INVALID_JSON', 'Tělo požadavku není platný JSON.');
  }
  if (err && err.type === 'entity.too.large') {
    return send(res, 413, 'PAYLOAD_TOO_LARGE', 'Požadavek je příliš velký.');
  }
  // busboy errors for malformed multipart bodies ("Unexpected end of form", …)
  if (err && typeof err.message === 'string' && /multipart|boundary|unexpected end of form/i.test(err.message)) {
    return send(res, 400, 'BAD_MULTIPART', 'Formulář se nepodařilo zpracovat.');
  }
  if (err && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return send(res, err.status, 'BAD_REQUEST', 'Neplatný požadavek.');
  }

  // Unexpected: details go to the server log only (no secrets are part of err).
  console.error(`[${new Date().toISOString()}] ${req.method} ${req.path} failed:`, err);
  return send(res, 500, 'INTERNAL_ERROR', 'Na serveru došlo k chybě. Zkuste to prosím později.');
}
