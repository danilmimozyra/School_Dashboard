// Lengths are counted in Unicode code points, the same way as JSON Schema
// minLength/maxLength and SQLite length() count them.
export const len = (s) => [...s].length;

export const CATEGORIES = ['equipment', 'lighting', 'furniture', 'plumbing', 'building', 'other'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const STATUSES = ['new', 'in_progress', 'resolved'];
export const ROLES = ['teacher', 'caretaker', 'admin'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Trimmed text with a code-point length range. Returns [value, errorMessage]. */
export function text(value, min, max) {
  if (typeof value !== 'string') return [undefined, `Zadejte ${min}–${max} znaků.`];
  const trimmed = value.trim();
  const n = len(trimmed);
  if (n < min) return [trimmed, `Zadejte alespoň ${min} znaků.`];
  if (n > max) return [trimmed, `Zadejte nejvýše ${max} znaků.`];
  return [trimmed, null];
}

export function normalizeEmail(value) {
  if (typeof value !== 'string') return [undefined, 'Zadejte platný e-mail.'];
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return [email, 'Zadejte platný e-mail.'];
  return [email, null];
}

/** Passwords are never trimmed or otherwise changed. */
export function password(value, min = 10, max = 128) {
  if (typeof value !== 'string') return 'Zadejte heslo.';
  const n = len(value);
  if (n < min) return `Heslo musí mít alespoň ${min} znaků.`;
  if (n > max) return `Heslo může mít nejvýše ${max} znaků.`;
  return null;
}
