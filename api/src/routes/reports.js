import express from 'express';
import multer from 'multer';
import { errors } from '../errors.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

function parseIfMatch(header) {
  const match = /^"([1-9][0-9]{0,14})"$/.exec(String(header ?? '').trim());
  if (!match) {
    throw errors.badRequest('Chybí nebo je neplatná hlavička If-Match (např. "3").', 'INVALID_IF_MATCH');
  }
  return Number(match[1]);
}

const etag = (report) => `"${report.version}"`;

export function reportsRouter({ authService, reportService, config }) {
  const router = express.Router();
  const auth = requireAuth(authService);
  const upload = multer({
    storage: multer.memoryStorage(), // nothing touches disk before validation
    limits: {
      fileSize: config.maxPhotoBytes,
      files: 1,
      fields: 20,
      fieldSize: 16 * 1024,
      parts: 25,
      headerPairs: 200,
    },
  }).single('photo');

  // Public: complete snapshot (client filters, sorts and paginates locally).
  router.get('/', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ items: reportService.list() });
  });

  router.get('/:id', (req, res) => {
    const report = reportService.get(req.params.id);
    if (!report) throw errors.notFound('Závada neexistuje.');
    res.set('Cache-Control', 'no-store');
    res.set('ETag', etag(report));
    res.json({ report });
  });

  // Auth is checked before the upload is read, so guests cannot push 5 MiB bodies.
  router.post(
    '/',
    auth,
    (req, res, next) => {
      if (!req.is('multipart/form-data')) {
        return next(errors.badRequest('Očekáván formulář multipart/form-data.'));
      }
      return next();
    },
    upload,
    async (req, res) => {
      const report = await reportService.create(req.body, req.file, req.user);
      res.set('ETag', etag(report));
      res.status(201).json({ report });
    },
  );

  router.patch(
    '/:id/status',
    auth,
    requireRole('caretaker', 'admin'),
    express.json({ limit: '16kb' }),
    (req, res) => {
      const version = parseIfMatch(req.headers['if-match']);
      if (!req.is('application/json')) throw errors.badRequest('Očekáván JSON (application/json).');
      const report = reportService.changeStatus(req.params.id, version, req.body, req.user);
      res.set('ETag', etag(report));
      res.json({ report });
    },
  );

  return router;
}
