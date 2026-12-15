import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { PROJECT_ROOT } from './config.js';
import { openDatabase } from './db/database.js';
import { cors } from './middleware/cors.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.js';
import { photosRouter } from './routes/photos.js';
import { reportsRouter } from './routes/reports.js';
import { createAuthService } from './services/authService.js';
import { createPhotoService } from './services/photoService.js';
import { createReportService } from './services/reportService.js';

export const API_PREFIX = '/api/v1';
const openapiPath = path.join(PROJECT_ROOT, 'docs', 'openapi.json');

export function createApp(config, { log = true } = {}) {
  const db = openDatabase(config.dbPath);
  const authService = createAuthService(db, config);
  const photoService = createPhotoService(config);
  const reportService = createReportService(db, config, photoService);
  const deps = { config, db, authService, reportService };

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false); // ETag is reserved for report versions

  if (log) {
    // Method, path, status, duration. Never headers or bodies (Authorization, passwords).
    app.use((req, res, next) => {
      const start = process.hrtime.bigint();
      res.on('finish', () => {
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl.split("?")[0]} ${res.statusCode} ${ms.toFixed(1)}ms`);
      });
      next();
    });
  }

  app.use(cors(config.corsOrigins)); // first, so errors carry CORS headers too

  const api = express.Router();
  api.get('/health', (req, res) => res.json({ status: 'ok' }));
  api.get('/openapi.json', (req, res) => {
    res.type('application/json').send(fs.readFileSync(openapiPath));
  });
  api.use('/auth', authRouter(deps));
  api.use('/reports', reportsRouter(deps));
  api.use('/photos', photosRouter(deps));
  app.use(API_PREFIX, api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  const sessionCleanup = setInterval(() => authService.purgeExpiredSessions(), 15 * 60_000);
  sessionCleanup.unref();

  return {
    app,
    db,
    close() {
      clearInterval(sessionCleanup);
      db.close();
    },
  };
}
