#!/usr/bin/env node
// Creates (or with --update changes) a caretaker/admin account. Public registration
// can only ever create "teacher" accounts, so this is the only way to get a technician.
//
//   npm run create-staff -- --email technik@skola.cz --name "Jan Novák" [--role caretaker|admin] [--update]
//
// The password is asked interactively (hidden). For non-interactive use set STAFF_PASSWORD.
// It is never accepted as a command-line argument (it would end up in shell history).
import crypto from 'node:crypto';
import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { hashPassword } from '../src/services/authService.js';
import { normalizeEmail, password as checkPassword, text } from '../src/validation.js';

function fail(message) {
  console.error(`Chyba: ${message}`);
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let prompted = false;
    rl._writeToOutput = (s) => {
      if (!prompted) {
        rl.output.write(s);
        prompted = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    role: { type: 'string', default: 'caretaker' },
    update: { type: 'boolean', default: false },
  },
});

const [email, emailErr] = normalizeEmail(values.email);
if (emailErr) fail('zadejte --email <adresa>');
if (!['caretaker', 'admin'].includes(values.role)) fail('--role musí být caretaker nebo admin');

let pw = process.env.STAFF_PASSWORD;
if (!pw) {
  if (!process.stdin.isTTY) fail('nastavte STAFF_PASSWORD nebo spusťte příkaz v interaktivním terminálu');
  pw = await askHidden('Heslo (10–128 znaků): ');
  const again = await askHidden('Heslo znovu: ');
  if (pw !== again) fail('hesla se neshodují');
}
const pwErr = checkPassword(pw);
if (pwErr) fail(pwErr);

const config = loadConfig();
const db = openDatabase(config.dbPath);
const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
const passwordHash = await hashPassword(pw);

if (existing) {
  if (!values.update) fail(`účet ${email} už existuje; pro změnu role/hesla přidejte --update`);
  const name = values.name ? text(values.name, 2, 100) : [undefined, null];
  if (name[1]) fail(`--name: ${name[1]}`);
  db.prepare('UPDATE users SET role = ?, password_hash = ?, name = COALESCE(?, name) WHERE id = ?').run(
    values.role, passwordHash, name[0] ?? null, existing.id,
  );
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id); // old logins stop working
  console.log(`Účet ${email} aktualizován (role ${values.role}), dřívější přihlášení zrušena.`);
} else {
  const [name, nameErr] = text(values.name, 2, 100);
  if (nameErr) fail(`zadejte --name "Jméno Příjmení" (${nameErr})`);
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(crypto.randomUUID(), email, name, passwordHash, values.role, new Date().toISOString());
  console.log(`Vytvořen účet ${email} s rolí ${values.role}.`);
}
db.close();
