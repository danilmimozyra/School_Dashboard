/**
 * Allowlist CORS for the browser client. Runs before everything else so that
 * error responses (401, 422, 500 …) also carry CORS headers; otherwise the
 * browser would hide them and the client would only see a network failure.
 * No cookies are used, so Access-Control-Allow-Credentials is never sent.
 */
export function cors(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    const ok = typeof origin === 'string' && allowed.has(origin);
    res.vary('Origin');
    if (ok) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Expose-Headers', 'ETag, Retry-After');
    }
    if (req.method === 'OPTIONS') {
      if (ok) {
        res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-Match');
        res.set('Access-Control-Max-Age', '600');
      }
      return res.status(204).end();
    }
    return next();
  };
}
