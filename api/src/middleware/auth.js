import { errors } from '../errors.js';

/** Reads `Authorization: Bearer <token>`, resolves the session and loads the user (with role) from the DB. */
export function requireAuth(authService) {
  return (req, res, next) => {
    const header = req.headers.authorization;
    if (!header) return next(errors.unauthorized('Pro tuto akci se přihlaste.'));
    const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})\s*$/i.exec(header);
    if (!match) return next(errors.unauthorized());
    const auth = authService.resolveToken(match[1]);
    if (!auth) return next(errors.unauthorized('Platnost přihlášení vypršela. Přihlaste se prosím znovu.'));
    req.user = auth.user;
    req.tokenHash = auth.tokenHash;
    return next();
  };
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(errors.forbidden('Stav závady může měnit pouze technik nebo administrátor.'));
    }
    return next();
  };
}
