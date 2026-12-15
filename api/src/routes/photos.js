import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { errors } from '../errors.js';
import { CONTENT_TYPE, PHOTO_NAME_RE } from '../services/photoService.js';

/**
 * Public photo download. <img> does not send Authorization, and reports are public,
 * so photos are public too. Names are 128-bit random, the files are re-encoded images.
 */
export function photosRouter({ config }) {
  const router = express.Router();
  router.get('/:name', (req, res, next) => {
    const { name } = req.params;
    if (!PHOTO_NAME_RE.test(name)) throw errors.notFound('Fotografie neexistuje.');
    const file = path.join(config.photoDir, name);
    if (!fs.existsSync(file)) throw errors.notFound('Fotografie neexistuje.');
    res.set({
      'Content-Type': CONTENT_TYPE[name.split('.').pop()],
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    });
    res.sendFile(file, { dotfiles: 'deny' }, (err) => {
      if (err && !res.headersSent) next(errors.notFound('Fotografie neexistuje.'));
    });
  });
  return router;
}
