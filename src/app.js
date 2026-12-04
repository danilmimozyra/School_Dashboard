import { CATEGORIES, STATUSES, PRIORITIES, ROLES, DEADLINE_HOURS, MAX_IMAGE_BYTES, PAGE_SIZE, canManage, transitions, triage, selectReports, validateReport, validateTransition, isReport, isUser } from './domain.js';
import { ApiRepository, ApiError, validateBaseUrl } from './api.js';
import { DemoRepository } from './demo.js';

const $ = (selector, root = document) => root.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const date = value => new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const options = (items, selected = '') => Object.entries(items).map(([v, label]) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(label)}</option>`).join('');
const storage = {
  get(key, fallback = null) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
};
const defaultFilters = () => ({ query: '', status: '', category: '', priority: '', mine: false, overdue: false, sort: 'priority' });
const saved = storage.get('skolni-zavady-config-v1', {});
let config = { mode: saved.mode === 'api' ? 'api' : 'demo', baseUrl: saved.baseUrl || 'http://localhost:3000/api/v1' };
let repo;
let state = { user: null, reports: [], filters: defaultFilters(), page: 1, loading: true, stale: false, error: '', lastUpdated: null };
let generation = 0;
let toastTimer;
let previewUrl;
let clockTimer;
let modalRevision = 0;
let modalOpener;
const modal = $('#modal');

function safePhoto(value) {
  if (!value) return '';
  if (config.mode === 'demo' && /^data:image\/(png|jpeg|webp);base64,/.test(value)) return value;
  try {
    const url = new URL(value, `${config.baseUrl}/`);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return url.href;
  } catch { /* Invalid photo addresses are never inserted into markup. */ }
  return '';
}
function photo(report, className = '') {
  const url = safePhoto(report.photoUrl);
  return url ? `<img class="${className}" src="${esc(url)}" alt="Fotografie závady: ${esc(report.title)}" loading="lazy" referrerpolicy="no-referrer">` : '';
}
function badge(status) { return `<span class="badge status-${esc(status)}">${STATUSES[status]}</span>`; }
function priorityBadge(priority) { return `<span class="priority priority-${esc(priority)}">${PRIORITIES[priority]}</span>`; }
function announce(message) { $('#announcer').textContent = message; }
function toast(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message; $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}
function cacheKey() { return `skolni-zavady-snapshot:${config.baseUrl}`; }
function cacheSnapshot() {
  if (config.mode !== 'api') return;
  try { sessionStorage.setItem(cacheKey(), JSON.stringify({ user: state.user, reports: state.reports, at: state.lastUpdated })); }
  catch { /* The live application still works if browser storage is full. */ }
}
function readSnapshot() {
  try {
    const data = JSON.parse(sessionStorage.getItem(cacheKey()));
    return data && isUser(data.user) && Array.isArray(data.reports) && data.reports.every(isReport) && Number.isFinite(Date.parse(data.at)) ? data : null;
  } catch { return null; }
}
function setReport(report) {
  state.reports = [report, ...state.reports.filter(r => r.id !== report.id)];
  // A mutation does not refresh the rest of the snapshot's timestamp.
  cacheSnapshot(); render();
}
async function handleUnauthorized(error) {
  if (error instanceof ApiError && error.status === 401) {
    generation++;
    sessionStorage.removeItem(cacheKey());
    state = { ...state, user: null, reports: [], loading: false, stale: false, error: 'Přihlášení vypršelo. Přihlaste se znovu.' };
    closeModal(true); render(); return true;
  }
  return false;
}
async function boot() {
  const turn = ++generation;
  clearInterval(clockTimer);
  state = { user: null, reports: [], filters: defaultFilters(), page: 1, loading: true, stale: false, error: '', lastUpdated: null };
  render();
  try {
    repo = config.mode === 'api' ? new ApiRepository(config.baseUrl) : new DemoRepository();
    state.user = await repo.currentUser();
    if (turn !== generation) return;
    if (state.user) {
      try { state.reports = await repo.list(); state.lastUpdated = new Date().toISOString(); cacheSnapshot(); }
      catch (error) {
        if (await handleUnauthorized(error)) return;
        state.stale = true;
        const cached = config.mode === 'api' ? readSnapshot() : null;
        if (cached?.user.id === state.user.id) { state.reports = cached.reports; state.lastUpdated = cached.at; state.stale = true; }
        state.error = error.message;
      }
    }
  } catch (error) {
    const cached = config.mode === 'api' && repo?.token && error.status === 0 && error.code !== 'INVALID_RESPONSE' ? readSnapshot() : null;
    if (cached) { state.user = cached.user; state.reports = cached.reports; state.lastUpdated = cached.at; state.stale = true; }
    state.error = error.message;
  }
  if (turn !== generation) return;
  state.loading = false; render();
  clockTimer = setInterval(() => { if (state.user && !state.loading) renderList(); }, 60_000);
}
async function refresh() {
  if (state.loading || !state.user) return;
  const turn = ++generation;
  state.loading = true; state.error = ''; render();
  try {
    const reports = await repo.list();
    if (turn !== generation) return;
    state.reports = reports; state.stale = false; state.lastUpdated = new Date().toISOString(); cacheSnapshot();
    announce('Seznam závad byl aktualizován.');
  } catch (error) {
    if (await handleUnauthorized(error)) return;
    if (turn !== generation) return;
    state.error = error.message; state.stale = true;
  }
  if (turn !== generation) return;
  state.loading = false; render();
}

function render() {
  const user = state.user;
  $('#app').innerHTML = `
    <header class="topbar"><div class="container topbar-inner">
      <a class="wordmark" href="./">Školní závady</a>
      <div class="account-actions">
        <span class="mode-label">${config.mode === 'demo' ? 'Demo · místní data' : 'Partnerské API'}</span>
        <button class="button subtle small" id="settings">Nastavení</button>
        ${user ? `<div class="user-info"><strong>${esc(user.name)}</strong><span>${ROLES[user.role]}</span></div><button class="button subtle small" id="logout">Odhlásit se</button>` : ''}
      </div>
    </div></header>
    <main id="main" class="container main" tabindex="-1">
      ${state.loading && !user ? '<div class="loading-panel" role="status">Načítání aplikace…</div>' : user ? dashboard() : loginPage()}
    </main>
    <footer class="container footer"><span>Školní závady · přehled oprav na jednom místě</span><button class="text-button" id="policy">Jak funguje priorita?</button></footer>`;
  $('#settings').onclick = settingsDialog;
  $('#policy').onclick = policyDialog;
  if ($('#logout')) $('#logout').onclick = logout;
  if (user) bindDashboard();
  else if (!state.loading) bindLogin();
}
function banner() {
  if (state.error) return `<div class="notice ${state.stale ? 'warning' : 'danger'}" role="alert"><div><strong>${state.stale ? 'Zobrazená data nemusí být aktuální' : 'Data se nepodařilo načíst'}</strong><p>${esc(state.error)} ${state.stale ? 'Odesílání a změny stavů jsou do obnovení spojení vypnuté.' : ''}</p></div><button class="button small" id="retry" ${state.loading ? 'disabled' : ''}>Zkusit znovu</button></div>`;
  if (config.mode === 'demo') return '<div class="notice demo-note"><p><strong>Ukázkový režim.</strong> Změny se ukládají jen v tomto prohlížeči. Pro skutečná školní data připojte API v nastavení.</p></div>';
  return '';
}
function dashboard() {
  return `
    <section class="page-heading"><div><p class="eyebrow">PŘEHLED ŠKOLY</p><h1>Hlášení závad</h1><p class="muted">Od nahlášení po opravu. Ať se na nic nezapomene.</p></div><button class="button primary" id="new-report" ${state.stale || state.loading ? 'disabled' : ''}><span aria-hidden="true">＋</span> Nahlásit závadu</button></section>
    ${banner()}
    <section id="stats" class="stats" aria-label="Souhrn závad">${statsMarkup()}</section>
    <section class="workspace" aria-label="Seznam závad">
      <div class="workspace-top"><div class="tabs" role="group" aria-label="Zobrazení závad"><button id="all-tab" class="tab ${!state.filters.mine ? 'active' : ''}" aria-pressed="${!state.filters.mine}">Všechny závady</button><button id="mine-tab" class="tab ${state.filters.mine ? 'active' : ''}" aria-pressed="${state.filters.mine}">Moje hlášení</button></div><button class="button subtle small" id="refresh" ${state.loading ? 'disabled' : ''}>${state.loading ? 'Načítání…' : 'Obnovit'}</button></div>
      <div class="filters"><label class="search-field">Hledat<input id="search" type="search" placeholder="Název, místnost, číslo závady…" value="${esc(state.filters.query)}" maxlength="100"></label><label>Stav<select id="filter-status"><option value="">Všechny stavy</option>${options(STATUSES, state.filters.status)}</select></label><label>Kategorie<select id="filter-category"><option value="">Všechny kategorie</option>${options(CATEGORIES, state.filters.category)}</select></label><label>Naléhavost<select id="filter-priority"><option value="">Všechny úrovně</option>${options(PRIORITIES, state.filters.priority)}</select></label></div>
      <div class="list-tools"><span id="result-count" role="status"></span><div class="sort-tools"><button id="clear-filters" class="text-button">Zrušit filtry</button><label class="sort-label">Řazení<select id="sort">${options({ priority: 'Podle priority opravy', newest: 'Od nejnovějších', oldest: 'Od nejstarších' }, state.filters.sort)}</select></label></div></div>
      <div id="report-list" aria-busy="${state.loading}"></div><div id="pagination" class="pagination"></div>
    </section><div class="data-note">${state.lastUpdated ? `Poslední úspěšné načtení: ${date(state.lastUpdated)}${state.stale ? ' · neaktuální data' : ''}` : 'Zatím nebyla načtena žádná data.'} <span>Časy oprav jsou orientační cíle školy.</span></div>`;
}
function statsMarkup() {
  const counts = { new: 0, in_progress: 0, resolved: 0, overdue: 0 };
  for (const r of state.reports) { counts[r.status]++; if (triage(r).overdue) counts.overdue++; }
  return [['new', 'Nové', 'Čekají na převzetí'], ['in_progress', 'V řešení', 'Oprava už probíhá'], ['overdue', 'Po termínu', 'Vyžadují pozornost'], ['resolved', 'Vyřešené', 'Dokončené opravy']].map(([key, title, caption]) => `<button class="stat ${key === 'overdue' ? 'stat-warning' : ''} ${(key === 'overdue' ? state.filters.overdue : state.filters.status === key) ? 'selected' : ''}" data-stat="${key}" aria-pressed="${key === 'overdue' ? state.filters.overdue : state.filters.status === key}"><span class="stat-title">${title}</span><strong>${counts[key]}</strong><span class="stat-caption">${caption}</span></button>`).join('');
}
function bindStats() {
  document.querySelectorAll('[data-stat]').forEach(button => button.onclick = () => {
    const key = button.dataset.stat;
    state.filters = { ...defaultFilters(), status: key === 'overdue' ? '' : state.filters.status === key ? '' : key, overdue: key === 'overdue' ? !state.filters.overdue : false };
    state.page = 1; render();
  });
}
function bindDashboard() {
  $('#new-report').onclick = newReportDialog;
  $('#refresh').onclick = refresh;
  if ($('#retry')) $('#retry').onclick = refresh;
  $('#all-tab').onclick = () => { state.filters.mine = false; state.page = 1; render(); };
  $('#mine-tab').onclick = () => { state.filters.mine = true; state.page = 1; render(); };
  $('#search').oninput = event => { state.filters.query = event.target.value; state.page = 1; renderList(); };
  for (const key of ['status', 'category', 'priority']) $(`#filter-${key}`).onchange = event => { state.filters[key] = event.target.value; state.page = 1; renderList(); };
  $('#sort').onchange = event => { state.filters.sort = event.target.value; state.page = 1; renderList(); };
  $('#clear-filters').onclick = () => { state.filters = defaultFilters(); state.page = 1; render(); $('#search').focus(); };
  bindStats(); renderList();
}
function renderList() {
  if (!$('#report-list')) return;
  const filtered = selectReports(state.reports, { ...state.filters, userId: state.user.id });
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  state.page = Math.min(state.page, pages);
  const items = filtered.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
  $('#stats').innerHTML = statsMarkup(); bindStats();
  const hasFilters = state.filters.query || state.filters.status || state.filters.category || state.filters.priority || state.filters.mine || state.filters.overdue;
  $('#clear-filters').hidden = !hasFilters;
  $('#result-count').textContent = `${filtered.length} z ${state.reports.length} závad${state.filters.overdue ? ' · po termínu' : ''}`;
  $('#report-list').innerHTML = items.length ? `<div class="report-table"><div class="table-head" aria-hidden="true"><span>Závada / místo</span><span>Naléhavost</span><span>Stav</span><span>Nahlášeno</span><span></span></div>${items.map(report => {
    const timing = triage(report);
    return `<article class="report-row"><div class="report-main"><span class="report-meta">${esc(report.id)} · ${CATEGORIES[report.category]}${report.photoUrl ? ' · s fotografií' : ''}</span><h2><button class="report-link" data-detail="${esc(report.id)}">${esc(report.title)}</button></h2><span class="location">${esc(report.location)}</span></div><div class="row-priority">${priorityBadge(report.priority)}${timing.overdue ? '<span class="overdue-text">Po termínu</span>' : ''}</div><div>${badge(report.status)}</div><div class="row-date"><time datetime="${esc(report.createdAt)}">${date(report.createdAt)}</time><span>${esc(report.reporter.name)}</span></div><button class="button small detail-button" data-detail="${esc(report.id)}" aria-label="Detail: ${esc(report.title)}">Detail</button></article>`;
  }).join('')}</div>` : `<div class="empty-state"><h2>${state.loading ? 'Načítání závad…' : state.error && !state.lastUpdated ? 'Seznam není dostupný' : hasFilters ? 'Žádná závada neodpovídá filtrům' : 'Zatím tu nejsou žádné závady'}</h2><p>${hasFilters ? 'Zkuste jiný výraz nebo zrušte filtry.' : state.error ? 'Zkontrolujte připojení a zkuste znovu načíst data.' : 'První hlášení vytvoříte tlačítkem Nahlásit závadu.'}</p>${hasFilters ? '<button class="button" id="empty-reset">Zrušit filtry</button>' : ''}</div>`;
  $('#pagination').innerHTML = filtered.length ? `<span>Zobrazeno ${(state.page - 1) * PAGE_SIZE + 1}–${Math.min(state.page * PAGE_SIZE, filtered.length)} z ${filtered.length}</span><nav aria-label="Stránkování"><button class="button small" id="prev-page" ${state.page === 1 ? 'disabled' : ''}>Předchozí</button><span>Strana ${state.page} z ${pages}</span><button class="button small" id="next-page" ${state.page === pages ? 'disabled' : ''}>Další</button></nav>` : '';
  document.querySelectorAll('[data-detail]').forEach(button => button.onclick = () => detailDialog(button.dataset.detail));
  if ($('#empty-reset')) $('#empty-reset').onclick = () => $('#clear-filters').click();
  if ($('#prev-page')) for (const [id, delta] of [['prev-page', -1], ['next-page', 1]]) $(`#${id}`).onclick = () => { state.page += delta; renderList(); $('.workspace').scrollIntoView({ block: 'start', behavior: 'smooth' }); $('.report-link')?.focus({ preventScroll: true }); };
}

function loginPage() {
  return `<section class="login-card"><p class="eyebrow">ŠKOLNÍ ZÁVADY</p><h1>Přihlášení</h1><p class="muted">Nahlaste problém a sledujte průběh opravy.</p>${state.error ? `<p class="form-error" role="alert">${esc(state.error)}</p>` : ''}${config.mode === 'demo' ? `<div class="notice demo-note"><div><strong>Ukázkové účty</strong><p>Učitel: ucitel@skola.cz<br>Technik: technik@skola.cz<br>Heslo pro oba: <code>Demo123!</code></p></div></div>` : '<p class="muted">Účet vám vytvoří správce školy v partnerské aplikaci.</p>'}<form id="login-form"><label>E-mail<input name="email" type="email" autocomplete="username" required maxlength="254" ${config.mode === 'demo' ? 'value="ucitel@skola.cz"' : ''}></label><label>Heslo<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label><p class="form-error" id="login-error" role="alert"></p><button class="button primary full" type="submit">Přihlásit se</button></form></section>`;
}
function bindLogin() {
  $('#login-form').onsubmit = async event => {
    event.preventDefault(); const form = event.currentTarget; const submit = $('button[type=submit]', form);
    submit.disabled = true; submit.textContent = 'Přihlašování…'; $('#login-error').textContent = '';
    const turn = ++generation;
    try {
      const user = await repo.login(form.email.value.trim(), form.password.value);
      if (turn !== generation) return;
      state.user = user; state.error = ''; state.reports = []; state.lastUpdated = null;
      if (config.mode === 'api') sessionStorage.removeItem(cacheKey());
      state.loading = false;
      await refresh(); $('#main')?.focus();
    } catch (error) {
      if (turn !== generation) return;
      $('#login-error').textContent = error.message; submit.disabled = false; submit.textContent = 'Přihlásit se';
    }
  };
}
async function logout() {
  generation++;
  if (config.mode === 'api') sessionStorage.removeItem(cacheKey());
  let error;
  try { await repo.logout(); } catch (e) { error = e; }
  state = { ...state, user: null, reports: [], filters: defaultFilters(), loading: false, stale: false, lastUpdated: null, error: '' };
  closeModal(true); render();
  if (error) toast('Místně jste odhlášeni. Server odhlášení nepotvrdil; relace na serveru může ještě platit.');
}

function openModal(markup, { wide = false } = {}) {
  if (!modal.open) {
    const active = document.activeElement;
    modalOpener = active?.id ? { id: active.id } : active?.dataset.detail ? { detail: active.dataset.detail } : null;
  }
  modalRevision++;
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  modal.innerHTML = markup;
  modal.className = wide ? 'wide-dialog' : '';
  modal.dataset.busy = ''; modal.dataset.dirty = '';
  modal.querySelectorAll('[data-close]').forEach(button => button.onclick = () => closeModal());
  modal.querySelectorAll('input,textarea,select').forEach(input => input.addEventListener('input', () => { modal.dataset.dirty = 'yes'; }));
  modal.querySelectorAll('img').forEach(img => img.addEventListener('error', () => {
    img.hidden = true;
    const message = document.createElement('p'); message.className = 'muted'; message.textContent = 'Fotografii se nepodařilo načíst.'; img.after(message);
  }, { once: true }));
  if (!modal.open) modal.showModal();
  else modal.querySelector('[data-close]')?.focus();
}
function closeModal(force = false) {
  if (!force && modal.dataset.busy) return;
  if (!force && modal.dataset.dirty && !confirm('Zahodit neuložené změny?')) return;
  modalRevision++;
  modal.close(); modal.innerHTML = ''; modal.dataset.dirty = '';
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  const opener = modalOpener?.id ? document.getElementById(modalOpener.id) : modalOpener?.detail ? [...document.querySelectorAll('[data-detail]')].find(el => el.dataset.detail === modalOpener.detail) : null;
  if (opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true });
  modalOpener = null;
}
modal.addEventListener('cancel', event => { event.preventDefault(); closeModal(); });
function dialogHead(title, subtitle = '') { return `<header class="dialog-head"><div><h2 id="modal-title">${title}</h2>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}</div><button class="close-button" data-close aria-label="Zavřít dialog">×</button></header>`; }
function setBusy(form, busy) {
  modal.dataset.busy = busy ? 'yes' : '';
  form.querySelectorAll('button,input,textarea,select').forEach(el => { el.disabled = busy; });
  modal.querySelectorAll('[data-close]').forEach(el => { el.disabled = busy; });
}
function fieldErrors(form, errors) {
  form.querySelectorAll('[data-error]').forEach(el => { el.textContent = errors[el.dataset.error] || ''; });
  form.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  for (const [key] of Object.entries(errors)) { const el = form.elements.namedItem(key); if (el) el.setAttribute('aria-invalid', 'true'); }
  form.querySelector('[aria-invalid=true]')?.focus();
}
function newReportDialog() {
  if (state.stale || state.loading) return;
  openModal(`${dialogHead('Nahlásit závadu', 'Čím přesnější popis, tím snazší oprava. Povinná pole jsou označena *.')}
    <form id="report-form" novalidate><div class="dialog-body">
      <label>Název závady *<input name="title" required minlength="5" maxlength="100" placeholder="Např. projektor se nezapne" aria-describedby="error-title"><span class="field-error" id="error-title" data-error="title"></span></label>
      <div class="form-grid"><label>Místo *<input name="location" required minlength="2" maxlength="60" placeholder="Např. učebna 204" aria-describedby="error-location"><span class="field-error" id="error-location" data-error="location"></span></label><label>Kategorie *<select name="category" required aria-describedby="error-category"><option value="">Vyberte kategorii</option>${options(CATEGORIES)}</select><span class="field-error" id="error-category" data-error="category"></span></label></div>
      <label>Popis *<textarea name="description" rows="4" required minlength="10" maxlength="2000" placeholder="Co nefunguje? Kde přesně? Lze vybavení dál používat?" aria-describedby="error-description"></textarea><span class="field-error" id="error-description" data-error="description"></span></label>
      <label>Naléhavost *<select name="priority" aria-describedby="priority-help error-priority">${options(PRIORITIES, 'normal')}</select><span class="field-error" id="error-priority" data-error="priority"></span></label><p id="priority-help" class="field-help">Běžná: závada omezuje provoz, ale nebrání výuce. Cíl opravy do 72 hodin.</p>
      <div class="upload"><label>Fotografie <span class="optional">(nepovinná)</span><input id="photo-input" name="photo" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="photo-help error-photo"></label><p id="photo-help" class="field-help">JPG, PNG nebo WebP, nejvýše 5 MB. Nefoťte žáky ani osobní údaje.</p><span class="field-error" id="error-photo" data-error="photo"></span><div id="photo-preview" hidden><img alt="Náhled přiložené fotografie"><button type="button" class="text-button" id="remove-photo">Odebrat fotografii</button></div></div>
      <div class="notice warning compact" id="urgent-help" hidden><p>Pokud je někdo v bezprostředním nebezpečí, kontaktujte ihned zaměstnance školy. Samotné hlášení nevyvolá okamžitý zásah.</p></div>
      <p class="form-error" id="submit-error" role="alert"></p>
    </div><footer class="dialog-footer"><button type="button" class="button" data-close>Zrušit</button><button class="button primary" id="send-report" type="submit">Odeslat hlášení</button></footer></form>`, { wide: true });
  const form = $('#report-form');
  let selectedPhoto = null;
  let checkingPhoto = false;
  let photoError = '';
  let fileRevision = 0;
  const resetPhoto = () => {
    checkingPhoto = false;
    $('#send-report').disabled = false;
    selectedPhoto = null; photoError = ''; form.photo.value = ''; $('#photo-preview').hidden = true; $('#error-photo').textContent = '';
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  };
  $('#remove-photo').onclick = () => { fileRevision++; resetPhoto(); modal.dataset.dirty = 'yes'; };
  form.priority.onchange = () => {
    const value = form.priority.value;
    const explanation = { low: 'Nízká: drobný problém bez dopadu na výuku.', normal: 'Běžná: závada omezuje provoz, ale nebrání výuce.', high: 'Vysoká: závada brání výuce nebo běžnému provozu.', urgent: 'Havárie: závažné ohrožení bezpečnosti nebo majetku.' };
    $('#priority-help').textContent = `${explanation[value]} Cíl opravy do ${DEADLINE_HOURS[value]} hodin.`;
    $('#urgent-help').hidden = value !== 'urgent';
  };
  form.photo.onchange = async () => {
    const dialog = modalRevision;
    const revision = ++fileRevision;
    const file = form.photo.files[0];
    resetPhoto();
    if (!file) return;
    checkingPhoto = true; $('#send-report').disabled = true;
    try {
      if (file.size > MAX_IMAGE_BYTES) throw new Error('Fotografie musí být menší než 5 MB.');
      const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      const isJpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      const isPng = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
      const isWebp = String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
      if (!({ 'image/jpeg': isJpeg, 'image/png': isPng, 'image/webp': isWebp }[file.type])) throw new Error('Vyberte skutečný obrázek JPG, PNG nebo WebP.');
      if (revision !== fileRevision || dialog !== modalRevision || !modal.open) return;
      selectedPhoto = file; previewUrl = URL.createObjectURL(file);
      $('#photo-preview img').src = previewUrl; $('#photo-preview').hidden = false;
    } catch (error) {
      if (revision === fileRevision && dialog === modalRevision && modal.open) {
        photoError = error.message; $('#error-photo').textContent = photoError;
        // Keep a visible remove action even when the file is invalid.
        $('#photo-preview').hidden = false; $('#photo-preview img').hidden = true;
      }
    } finally {
      if (revision === fileRevision && dialog === modalRevision) {
        checkingPhoto = false;
        if ($('#send-report')) $('#send-report').disabled = false;
        if (!photoError) $('#photo-preview img').hidden = false;
      }
    }
  };
  form.onsubmit = async event => {
    event.preventDefault(); if (checkingPhoto || modal.dataset.busy) return;
    const input = Object.fromEntries(['title', 'location', 'category', 'description', 'priority'].map(key => [key, form.elements.namedItem(key).value.trim()]));
    const errors = validateReport(input);
    if (photoError) errors.photo = photoError;
    fieldErrors(form, errors);
    if (Object.keys(errors).length) return;
    $('#submit-error').textContent = ''; setBusy(form, true); $('#send-report').textContent = 'Odesílání…';
    try {
      const photoData = config.mode === 'demo' && selectedPhoto ? await fileDataUrl(selectedPhoto) : selectedPhoto;
      const report = await repo.create(input, photoData);
      state.filters = defaultFilters(); state.page = 1;
      setReport(report); closeModal(true); toast(`Závada ${report.id} byla nahlášena.`); detailDialog(report.id, false);
    } catch (error) {
      if (await handleUnauthorized(error)) return;
      fieldErrors(form, error.fields || {});
      $('#submit-error').textContent = `${error.message}${error.status === 0 && config.mode === 'api' ? ' Před dalším odesláním obnovte seznam a ověřte, zda hlášení již nevzniklo. Formulář zůstává vyplněný.' : ''}`;
      setBusy(form, false); $('#send-report').textContent = 'Odeslat hlášení';
    }
  };
  form.elements.namedItem('title').focus();
}
function fileDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Fotografii nelze přečíst.')); reader.readAsDataURL(file);
  });
}

async function detailDialog(id, fetchLatest = true) {
  let report = state.reports.find(r => r.id === id);
  if (!report) return;
  let detailError = '';
  if (config.mode === 'api' && !state.stale && fetchLatest) {
    openModal(`${dialogHead('Detail závady')}<div class="dialog-body" role="status">Načítání aktuálních údajů…</div>`);
    const revision = modalRevision;
    const requestRepo = repo;
    try {
      const latest = await repo.get(id);
      if (!modal.open || requestRepo !== repo || revision !== modalRevision) return;
      report = latest; setReport(report);
    } catch (error) {
      if (await handleUnauthorized(error)) return;
      if (!modal.open || requestRepo !== repo || revision !== modalRevision) return;
      detailError = error.message;
    }
  }
  const timing = triage(report);
  const allowed = state.stale || detailError ? [] : transitions(report, state.user);
  openModal(`${dialogHead(esc(report.title), `${esc(report.id)} · ${CATEGORIES[report.category]}`)}<div class="dialog-body">
    ${detailError ? `<p class="form-error" role="alert">${esc(detailError)} Zobrazen je poslední načtený záznam. Změny jsou vypnuté.</p>` : ''}
    <div class="detail-badges">${badge(report.status)}${priorityBadge(report.priority)}${timing.overdue ? '<span class="overdue-text">Po termínu</span>' : ''}${state.stale ? '<span class="overdue-text">Neaktuální data</span>' : ''}</div>
    <dl class="detail-grid"><div><dt>Místo</dt><dd>${esc(report.location)}</dd></div><div><dt>Nahlásil/a</dt><dd>${esc(report.reporter.name)}</dd></div><div><dt>Nahlášeno</dt><dd>${date(report.createdAt)}</dd></div><div><dt>Řeší</dt><dd>${esc(report.assignedTo?.name || 'Zatím nepřevzato')}</dd></div><div><dt>Cíl opravy ${report.status === 'resolved' ? '(původní)' : ''}</dt><dd>${date(timing.due)}</dd></div><div><dt>Poslední změna</dt><dd>${date(report.updatedAt)}</dd></div></dl>
    <section class="detail-section"><h3>Popis závady</h3><p class="preserve-lines">${esc(report.description)}</p>${photo(report, 'detail-photo')}</section>
    ${allowed.length ? `<section class="status-section"><h3>Správa opravy</h3><form id="status-form"><label for="status-note">${report.status === 'new' ? 'Poznámka (nepovinná)' : report.status === 'in_progress' ? 'Co bylo opraveno? *' : 'Proč závadu znovu otevíráte? *'}</label><textarea id="status-note" name="note" rows="2" maxlength="1000" ${report.status === 'new' ? '' : 'required minlength="5"'} aria-describedby="status-error"></textarea><p class="form-error" id="status-error" role="alert"></p><button class="button primary" type="submit">${report.status === 'new' ? 'Převzít k řešení' : report.status === 'in_progress' ? 'Označit jako vyřešenou' : 'Znovu otevřít závadu'}</button></form></section>` : !canManage(state.user) ? '<p class="field-help">Stav opravy mění technik školy. Jako učitel můžete sledovat její průběh.</p>' : ''}
    <section class="detail-section"><h3>Historie hlášení</h3><ol class="history">${[...report.history].reverse().map(h => `<li><div><strong>${STATUSES[h.status]}</strong><time datetime="${esc(h.at)}">${date(h.at)}</time></div><span class="muted">${esc(h.actor.name)}</span>${h.note ? `<p class="preserve-lines">${esc(h.note)}</p>` : ''}</li>`).join('')}</ol></section>
    </div><footer class="dialog-footer"><button class="button" data-close>Zavřít</button></footer>`, { wide: true });
  if ($('#status-form')) $('#status-form').onsubmit = async event => {
    event.preventDefault(); if (modal.dataset.busy) return;
    const form = event.currentTarget; const next = allowed[0]; const note = form.note.value;
    const error = validateTransition(report, next, state.user, note);
    if (error) { $('#status-error').textContent = error; form.note.focus(); return; }
    setBusy(form, true);
    try {
      const updated = await repo.changeStatus(report, next, note);
      setReport(updated); detailDialog(updated.id, false); toast('Stav závady byl aktualizován.');
    } catch (error) {
      if (await handleUnauthorized(error)) return;
      $('#status-error').textContent = `${error.message}${[409, 412].includes(error.status) ? ' Zavřete detail a otevřete jej znovu.' : error.status === 0 && config.mode === 'api' ? ' Před opakováním zkontrolujte aktuální stav v seznamu.' : ''}`;
      setBusy(form, false);
    }
  };
}

function settingsDialog() {
  openModal(`${dialogHead('Nastavení připojení')}<form id="settings-form"><div class="dialog-body"><label>Zdroj dat<select name="mode">${options({ demo: 'Demo — místní data v prohlížeči', api: 'Partnerské REST API' }, config.mode)}</select></label><div id="api-settings" ${config.mode === 'demo' ? 'hidden' : ''}><label>Základní adresa API<input name="baseUrl" type="url" value="${esc(config.baseUrl)}" placeholder="http://localhost:3000/api/v1" aria-describedby="api-help"></label><p class="field-help" id="api-help">Adresa včetně /api/v1. API musí povolit CORS pro adresu tohoto webu. Připojení se ověří při přihlášení.</p></div><p class="field-help">Změna připojení zavře aktuální přihlášení v této aplikaci. Serverovou relaci ukončíte tlačítkem Odhlásit se.</p><p class="form-error" id="settings-error" role="alert"></p>${config.mode === 'demo' ? '<div class="demo-accounts"><h3>Vyzkoušejte role</h3><p>Učitel: <code>ucitel@skola.cz</code><br>Technik: <code>technik@skola.cz</code><br>Heslo pro oba: <code>Demo123!</code></p><p class="muted">Pro změnu role se odhlaste a přihlaste druhým účtem. Demo účet učitele je při prvním spuštění otevřen automaticky.</p><button class="button danger-button small" id="reset-demo" type="button">Obnovit ukázková data</button></div>' : ''}</div><footer class="dialog-footer"><button class="button" data-close type="button">Zrušit</button><button class="button primary" type="submit">Uložit nastavení</button></footer></form>`);
  const form = $('#settings-form');
  form.mode.onchange = () => { $('#api-settings').hidden = form.mode.value !== 'api'; form.baseUrl.required = form.mode.value === 'api'; };
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      const next = { mode: form.mode.value, baseUrl: form.mode.value === 'api' ? validateBaseUrl(form.baseUrl.value.trim()) : config.baseUrl };
      storage.set('skolni-zavady-config-v1', next);
      if (config.mode === 'api') { sessionStorage.removeItem(cacheKey()); sessionStorage.removeItem(repo.tokenKey); }
      config = next; closeModal(true); await boot();
    } catch (error) { if ($('#settings-error')) $('#settings-error').textContent = error.message; }
  };
  if ($('#reset-demo')) $('#reset-demo').onclick = async () => {
    if (!confirm('Smazat vlastní demo hlášení včetně fotografií a obnovit původní ukázky?')) return;
    setBusy(form, true);
    try { await repo.reset(); closeModal(true); if (state.user) await refresh(); toast('Ukázková data byla obnovena.'); }
    catch (error) { setBusy(form, false); $('#settings-error').textContent = error.message; }
  };
}
function policyDialog() {
  openModal(`${dialogHead('Jak funguje priorita?')}<div class="dialog-body prose"><p>Fronta oprav spojuje naléhavost hlášení a dobu čekání. Starší nevyřešené závady tak postupně získávají vyšší prioritu.</p><table class="policy-table"><caption>Cílové doby opravy</caption><thead><tr><th>Naléhavost</th><th>Cíl od nahlášení</th></tr></thead><tbody>${Object.entries(PRIORITIES).map(([key, label]) => `<tr><td>${label}</td><td>${DEADLINE_HOURS[key]} hodin</td></tr>`).join('')}</tbody></table><p>Po překročení cílové doby se hlášení označí „Po termínu“. Jde o orientační pravidla tohoto projektu, nikoli o zaručený termín opravy.</p><p>Stavy: <strong>Nová → V řešení → Vyřešená</strong>. Technik může vyřešenou závadu znovu otevřít s odůvodněním. Nový termín se počítá od znovuotevření. Historie zůstává zachována.</p><p>Při shodné prioritě má přednost starší hlášení. Dokončené opravy jsou na konci fronty.</p></div><footer class="dialog-footer"><button class="button" data-close>Rozumím</button></footer>`);
}

window.addEventListener('online', () => { if (state.stale && state.user) toast('Připojení k síti je dostupné. Tlačítkem Obnovit ověřte spojení s API.'); });
window.addEventListener('beforeunload', event => { if (modal.open && (modal.dataset.dirty || modal.dataset.busy)) event.preventDefault(); });
await boot();
