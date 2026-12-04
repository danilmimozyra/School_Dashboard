import test from 'node:test';
import assert from 'node:assert/strict';
import { triage, selectReports, validateReport, transitions, validateTransition, isReport } from '../src/domain.js';

const teacher = { id: 'u1', name: 'Učitel', email: 'u@skola.cz', role: 'teacher' };
const technician = { ...teacher, id: 'u2', role: 'caretaker' };
const now = Date.parse('2026-12-04T12:00:00Z');
const report = (values = {}) => ({ id: 'ZAV-1', title: 'Nesvítí zářivka', location: 'Učebna 204', description: 'Světlo nad tabulí se nezapne.', category: 'lighting', priority: 'normal', status: 'new', version: 1, reporter: teacher, assignedTo: null, photoUrl: null, createdAt: new Date(now - 3_600_000).toISOString(), openedAt: new Date(now - 3_600_000).toISOString(), updatedAt: new Date(now).toISOString(), history: [], ...values });

test('deadline boundary, overdue and reopening reset', () => {
  const exact = report({ openedAt: new Date(now - 72 * 3_600_000).toISOString() });
  assert.equal(triage(exact, now).overdue, false);
  assert.equal(triage(exact, now + 1).overdue, true);
  assert.equal(triage({ ...exact, status: 'resolved' }, now + 1).overdue, false);
  assert.equal(triage({ ...exact, openedAt: new Date(now).toISOString() }, now).overdue, false);
});
test('aging elevates old reports, urgent reports precede fresh normal, resolved last', () => {
  const old = report({ id: 'old', openedAt: new Date(now - 400 * 3_600_000).toISOString() });
  const result = selectReports([report({ id: 'done', status: 'resolved', priority: 'urgent' }), report(), old, report({ id: 'urgent', priority: 'urgent' })], {}, now);
  assert.deepEqual(result.map(r => r.id), ['urgent', 'old', 'ZAV-1', 'done']);
  assert.equal(triage(old, now).score, 80);
});
test('accent-insensitive search combines with category, mine, status and overdue filters', () => {
  assert.equal(selectReports([report()], { query: 'ucebna', category: 'lighting', mine: true, userId: 'u1' }, now).length, 1);
  assert.equal(selectReports([report()], { mine: true, userId: 'u2' }, now).length, 0);
  assert.equal(selectReports([report()], { status: 'resolved' }, now).length, 0);
  assert.equal(selectReports([report()], { overdue: true }, now).length, 0);
  assert.equal(selectReports([report()], { query: '<script>' }, now).length, 0);
});
test('teachers cannot change states, technicians must follow state machine and explain resolution/reopen', () => {
  assert.deepEqual(transitions(report(), teacher), []);
  assert.deepEqual(transitions(report(), technician), ['in_progress']);
  assert.ok(validateTransition(report(), 'resolved', technician, 'Opraveno'));
  assert.equal(validateTransition(report(), 'in_progress', technician), null);
  assert.ok(validateTransition(report({ status: 'in_progress' }), 'resolved', technician, '  '));
  assert.equal(validateTransition(report({ status: 'in_progress' }), 'resolved', technician, 'Výměna lampy.'), null);
  assert.ok(validateTransition(report({ status: 'resolved' }), 'new', technician, ''));
  assert.equal(validateTransition(report({ status: 'resolved' }), 'new', technician, 'Znovu nefunguje.'), null);
});
test('field validation and response validation reject malformed input', () => {
  assert.deepEqual(validateReport(report()), {});
  assert.ok(validateReport({ ...report(), title: '     ' }).title);
  assert.ok(validateReport({ ...report(), category: 'fake' }).category);
  assert.ok(validateReport({ ...report(), priority: '__proto__' }).priority);
  assert.equal(isReport(report()), true);
  assert.equal(isReport(report({ openedAt: 'not-a-date' })), false);
  assert.equal(isReport(report({ version: 0 })), false);
  assert.equal(isReport(report({ reporter: { id: 'u1' } })), false);
});
