import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ApiError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';

function authLimiter(config) {
  return rateLimit({
    windowMs: config.authRateLimitWindowMinutes * 60_000,
    limit: config.authRateLimitMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req, res, next) => {
      const reset = req.rateLimit?.resetTime;
      const seconds = reset ? Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000)) : 60;
      res.set('Retry-After', String(seconds));
      next(new ApiError(429, 'TOO_MANY_REQUESTS', `Příliš mnoho pokusů. Zkuste to znovu za ${seconds} s.`));
    },
  });
}

export function authRouter({ authService, config }) {
  const router = express.Router();
  const json = express.json({ limit: '16kb' });
  // Separate counters so that registering does not use up the login budget.
  const registerLimiter = authLimiter(config);
  const loginLimiter = authLimiter(config);
  const auth = requireAuth(authService);

  router.post('/register', registerLimiter, json, async (req, res) => {
    const result = await authService.register(req.body);
    res.status(201).json(result);
  });

  router.post('/login', loginLimiter, json, async (req, res) => {
    const result = await authService.login(req.body);
    res.status(200).json(result);
  });

  router.get('/me', auth, (req, res) => {
    res.json({ user: req.user });
  });

  router.post('/logout', auth, (req, res) => {
    authService.logout(req.tokenHash);
    res.status(204).end();
  });

  return router;
}
