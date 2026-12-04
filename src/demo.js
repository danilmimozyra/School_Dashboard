import { validateReport, validateTransition } from './domain.js';

export const DEMO_USERS = [
  { id: 'u-1', name: 'Jana Nováková', email: 'ucitel@skola.cz', role: 'teacher' },
  { id: 'u-2', name: 'Pavel Dvořák', email: 'technik@skola.cz', role: 'caretaker' },
];
const KEY = 'skolni-zavady-demo-user-v1';
let dbPromise;
function db() {
  return dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('skolni-zavady-demo-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('data');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Prohlížeč nepovolil místní úložiště. Povolte ukládání dat pro tento web.'));
    request.onblocked = () => reject(new Error('Zavřete další karty aplikace a zkuste to znovu.'));
  });
}
async function read() {
  const database = await db();
  const result = await new Promise((resolve, reject) => {
    const req = database.transaction('data').objectStore('data').get('reports');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  if (result) return result;
  const initial = seed();
  await write(initial);
  return initial;
}
async function write(reports) {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('data', 'readwrite');
    tx.objectStore('data').put(reports, 'reports');
    tx.oncomplete = resolve;
    tx.onabort = tx.onerror = () => reject(new Error('Data se nepodařilo uložit. Místní úložiště může být plné.'));
  });
}
const ago = hours => new Date(Date.now() - hours * 3_600_000).toISOString();
function seed() {
  return [
    ['101', 'Projektor se po zapnutí vypíná', 'Učebna 204', 'equipment', 'high', 'new', 28, 'Projektor se po několika minutách sám vypne. Kontrolka svítí červeně, výuka může pokračovat bez projekce.'],
    ['102', 'Nesvítí světla nad schodištěm', 'Schodiště, 2. patro', 'lighting', 'urgent', 'new', 2, 'Obě světla na mezipatře nesvítí. Za šera je na schodech velmi špatně vidět.'],
    ['103', 'Uvolněná noha u lavice', 'Učebna 112', 'furniture', 'normal', 'in_progress', 20, 'Lavice ve třetí řadě u okna se viklá. Prosím zkontrolujte uchycení nohy.'],
    ['104', 'Kape kohoutek u umyvadla', 'Toalety, přízemí', 'plumbing', 'normal', 'new', 80, 'Kohoutek u prostředního umyvadla nejde úplně zavřít a průběžně z něj kape voda.'],
    ['105', 'Poškozená klika dveří', 'Kabinet 308', 'building', 'low', 'new', 12, 'Klika na vnitřní straně dveří je uvolněná. Dveře zatím lze otevřít i zavřít.'],
    ['106', 'Počítač nenaběhne do systému', 'Učebna 301', 'equipment', 'high', 'in_progress', 5, 'Počítač číslo 12 po zapnutí zůstane na černé obrazovce. Kabely jsou zapojené.'],
    ['107', 'Výměna žárovky na chodbě', 'Chodba, 1. patro', 'lighting', 'normal', 'resolved', 48, 'Světlo u nástěnky bliká a po chvíli úplně zhasne.'],
    ['108', 'Prasklá opěrka židle', 'Učebna 105', 'furniture', 'low', 'resolved', 96, 'Židle u učitelského stolu má prasklou opěrku. Byla odložena stranou.'],
    ['109', 'Nefunguje zásuvka u tabule', 'Učebna 206', 'equipment', 'normal', 'new', 6, 'Při zapojení notebooku se nespustí nabíjení. Stejná nabíječka v jiné zásuvce funguje.'],
  ].map(([id, title, location, category, priority, status, age, description]) => {
    const createdAt = ago(age);
    const history = [{ status: 'new', at: createdAt, actor: DEMO_USERS[0], note: 'Závada nahlášena.' }];
    if (status !== 'new') history.push({ status: 'in_progress', at: ago(age / 2), actor: DEMO_USERS[1], note: 'Přebírám opravu.' });
    if (status === 'resolved') history.push({ status: 'resolved', at: ago(2), actor: DEMO_USERS[1], note: 'Vadný díl byl vyměněn, vše je opět funkční.' });
    return { id: `ZAV-${id}`, title, location, category, priority, status, description, photoUrl: null, reporter: DEMO_USERS[0], assignedTo: status === 'new' ? null : DEMO_USERS[1], createdAt, openedAt: createdAt, updatedAt: history.at(-1).at, version: history.length, history };
  });
}

export class DemoRepository {
  async currentUser() {
    const id = sessionStorage.getItem(KEY);
    return id === 'logged-out' ? null : DEMO_USERS.find(u => u.id === id) || DEMO_USERS[0];
  }
  async login(email, password) {
    const user = DEMO_USERS.find(u => u.email === email.toLowerCase().trim());
    if (!user || password !== 'Demo123!') throw new Error('Nesprávný e-mail nebo heslo.');
    sessionStorage.setItem(KEY, user.id);
    return user;
  }
  async logout() { sessionStorage.setItem(KEY, 'logged-out'); }
  async list() { return read(); }
  async get(id) {
    const report = (await read()).find(r => r.id === id);
    if (!report) throw new Error('Závada již neexistuje. Obnovte seznam.');
    return report;
  }
  async create(input, photoUrl) {
    const user = await this.currentUser();
    if (!user) throw new Error('Nejdříve se přihlaste.');
    if (Object.keys(validateReport(input)).length) throw new Error('Zkontrolujte údaje formuláře.');
    const reports = await read();
    const now = new Date().toISOString();
    const report = { ...input, id: `ZAV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, status: 'new', photoUrl, reporter: user, assignedTo: null, createdAt: now, openedAt: now, updatedAt: now, version: 1, history: [{ status: 'new', at: now, actor: user, note: 'Závada nahlášena.' }] };
    await write([report, ...reports]);
    return report;
  }
  async changeStatus(report, status, note) {
    const reports = await read();
    const index = reports.findIndex(r => r.id === report.id);
    const current = reports[index];
    if (!current || current.version !== report.version) throw new Error('Závada se mezitím změnila. Zavřete detail a obnovte seznam.');
    const user = await this.currentUser();
    const error = validateTransition(current, status, user, note);
    if (error) throw new Error(error);
    const now = new Date().toISOString();
    const updated = { ...current, status, version: current.version + 1, updatedAt: now, openedAt: status === 'new' ? now : current.openedAt, assignedTo: status === 'new' ? null : user, history: [...current.history, { status, at: now, actor: user, note: note.trim() }] };
    reports[index] = updated;
    await write(reports);
    return updated;
  }
  async reset() { await write(seed()); }
}
