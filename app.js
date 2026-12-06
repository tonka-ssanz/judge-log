/* SSANZ Judge Log — runs entirely in the judge's browser.
 * Entries are kept on the phone (localStorage) and written to the judge's own
 * Judging Record (Google Sheet) when they tap Sync. Scope: drive.file only, so the
 * app can see just the spreadsheet the judge picks. */
'use strict';

const CONFIG = {
  clientId: '533170210383-h3he3p3qp3vbhfg8i98878fi7p3hk3o0.apps.googleusercontent.com',
  apiKey: 'AIzaSyDzWopanHu4jc-3-sAsvfBq6kipJ5zWimw',
  appId: '533170210383',
  scope: 'https://www.googleapis.com/auth/drive.file openid email',
  // Web app address of the JDSC helper script (Deploy > Web app URL). Training records need it.
  apiUrl: 'https://script.google.com/macros/s/AKfycbywCXEqURDAO11M8BgMQ41gxIOAgjFokbFJItgp0q27XqFMa--86rNu3JR1hz3l_iIK-Q/exec',
  jdsc: 'ssanzjdsubcommittee@gmail.com',
  // Judging entries go to the SSANZ tab. Training records go to the JDSC helper, which writes them into the
  // locked SWI, Probationary and Mentoring tabs of the trainee's Judging Record.
  tabs: ['SSANZ'],
  trainingTab: 'Training',
};

/* ---------- storage ---------- */
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('jl.' + key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('jl.' + key, JSON.stringify(value)); return true; }
    catch (e) { toast('Could not save on this phone — storage may be full.'); return false; }
  },
};
const settings = () => store.get('settings', {});
const saveSettings = (patch) => store.set('settings', Object.assign(settings(), patch));
const entries = () => store.get('entries', []);
const saveEntries = (list) => store.set('entries', list);

/* ---------- small helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const nzDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || ''); };
const isoDate = (v) => {
  v = String(v || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v); if (m) return m[0];
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
};
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------- chips (tap-to-pick boxes) ---------- */
function buildChips(root = document) {
  $$('[data-chips]', root).forEach((box, n) => {
    if (box.dataset.built) return;
    const form = box.closest('form');
    const name = box.dataset.chips;
    const prefix = (form ? form.getAttribute('id') : 'x') + '-' + name + '-' + n;
    box.innerHTML = box.dataset.options.split('|').map((opt, i) =>
      `<input type="radio" name="${esc(name)}" id="${prefix}-${i}" value="${esc(opt)}"${opt === box.dataset.default ? ' checked' : ''}>` +
      `<label for="${prefix}-${i}">${esc(opt)}</label>`).join('');
    box.dataset.built = '1';
    box.addEventListener('change', (ev) => {
      const v = ev.target.value;
      if (box.dataset.fill) { const f = document.getElementById(box.dataset.fill); f.value = v; f.dispatchEvent(new Event('input', { bubbles: true })); }
      if (name === 'element' && form) {
        const other = form.querySelector('[name=elementOther]');
        if (other) { other.hidden = v !== 'Other'; if (v === 'Other') other.focus(); }
      }
    });
  });
}
function chipValue(form, name) { const c = form.querySelector(`input[name="${name}"]:checked`); return c ? c.value : ''; }
function setChip(form, name, value) {
  const inputs = $$(`input[name="${name}"]`, form);
  inputs.forEach((i) => { i.checked = i.value === value; });
  return inputs.some((i) => i.checked);
}
function elementValue(form) {
  const v = chipValue(form, 'element');
  return v === 'Other' ? (form.elementOther.value.trim() || 'Other') : v;
}
function setElement(form, value) {
  const other = form.querySelector('[name=elementOther]');
  if (!value) { setChip(form, 'element', ''); if (other) other.hidden = true; return; }
  if (setChip(form, 'element', value)) { if (other) other.hidden = true; return; }
  setChip(form, 'element', 'Other'); if (other) { other.hidden = false; other.value = value; }
}

/* ---------- voice for reflections / comments ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function addVoice(root = document) {
  $$('textarea[data-voice]', root).forEach((ta) => {
    if (ta.dataset.voiceBuilt) return; ta.dataset.voiceBuilt = '1';
    const hint = document.createElement('p'); hint.className = 'small muted';
    if (!SR) {
      hint.textContent = 'To speak instead of typing, tap the microphone on your keyboard.';
      ta.after(hint); return;
    }
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'btn ghost small mic'; btn.textContent = '🎤 Speak';
    hint.textContent = 'No signal? The microphone on your keyboard may still work.';
    ta.after(btn); btn.after(hint);
    let rec = null;
    btn.addEventListener('click', () => {
      if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = 'en-NZ'; rec.continuous = true; rec.interimResults = false;
      rec.onresult = (ev) => {
        let text = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) text += ev.results[i][0].transcript;
        if (!text) return;
        text = text.trim(); text = text.charAt(0).toUpperCase() + text.slice(1);
        ta.value = (ta.value && !/\s$/.test(ta.value) ? ta.value + ' ' : ta.value) + text + (/[.!?]$/.test(text) ? ' ' : '. ');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      };
      rec.onerror = (ev) => {
        if (ev.error === 'network') toast('Voice needs signal here. Try the microphone on your keyboard.');
        else if (ev.error === 'not-allowed') toast('Microphone access was blocked. Allow it in your browser settings.');
      };
      rec.onend = () => { rec = null; btn.classList.remove('on'); btn.textContent = '🎤 Speak'; };
      try { rec.start(); btn.classList.add('on'); btn.textContent = '■ Stop'; } catch (e) { rec = null; }
    });
  });
}

/* ---------- views ---------- */
const TITLES = {
  home: 'SSANZ Judge Log', settings: 'My details', log: 'Log a search', record: 'My record', training: 'My training',
  todo: 'To do', review: 'Training record', admin: 'JDSC admin', apply: 'Apply for training', drafts: 'Drafts',
};
function route() {
  const [view, arg] = (location.hash.replace(/^#/, '') || 'home').split('/');
  const name = TITLES[view] ? view : 'home';
  $$('[data-view]').forEach((s) => { s.hidden = s.dataset.view !== name; });
  $('#backBtn').hidden = name === 'home';
  // On a judge's admin page, the top button goes back to the full judges list.
  const toList = name === 'admin' && !!arg;
  $('#backBtn').dataset.to = toList ? 'admin' : 'home';
  $('#backBtn').textContent = toList ? '‹ All judges' : '‹ Home';
  $('#backBtn').setAttribute('aria-label', toList ? 'Back to all judges' : 'Back to home');
  $('#pageTitle').innerHTML = name === 'home'
    ? 'SSANZ Judge Log<small>Judges Development Sub-Committee</small>' : esc(TITLES[name]);
  window.scrollTo(0, 0);
  if (name === 'home') renderHome();
  if (name === 'settings') renderSettings();
  if (name === 'log') openLogForm(arg);
  if (name === 'record') renderRecord();
  if (name === 'training') renderTraining();
  if (name === 'apply') renderApply();
  if (name === 'drafts') renderDrafts();
  if (name === 'todo') renderTodo();
  if (name === 'review') renderReview(arg);
  if (name === 'admin') renderAdmin(arg ? decodeURIComponent(arg) : '');
}

/* ---------- the JDSC account ----------
 * The JDSC Gmail is an admin account, not a judge: it has no Judging Record,
 * so the app doesn't ask it to choose one or show judge-only screens. */
const isJdscEmail = (e) => String(e || '').trim().toLowerCase() === CONFIG.jdsc;
function isJdscAccount() {
  const me = store.get('me', null);
  return !!((me && (me.isAdmin || isJdscEmail(me.email))) || isJdscEmail(signedInEmail) || isJdscEmail(settings().email));
}
function signOutGoogle() {
  if (accessToken && window.google) google.accounts.oauth2.revoke(accessToken, () => {});
  clearToken(); signedInEmail = ''; store.set('me', null);
  const s = settings();
  // If the JDSC address was typed into My details, take it out again.
  if (isJdscEmail(s.email)) saveSettings({ email: '', consented2: false }); else saveSettings({ consented2: false });
  // ...and the committee's name, if it was typed in as "your name".
  if (/judges development|\bjdsc\b/i.test(settings().name || '')) saveSettings({ name: '' });
}
/* ---------- home ---------- */
function pendingCount() {
  const fileId = settings().fileId;
  return entries().filter((e) => (TRAINING_FORMS[e.kind] && CONFIG.apiUrl && (!e.sent || e.changed)) || (fileId && e.status !== 'synced') || (!fileId && !TRAINING_FORMS[e.kind])).length;
}
/* Who is using the app, and their status from the SSANZ judges list (judges.js).
 * Matched on the email in My details first, then on the name. */
async function judgeCode(text) {
  const norm = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm || !(window.crypto && crypto.subtle)) return '';
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ssanz-judge-log|' + norm));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
}
async function findJudge(s) {
  if (typeof JUDGES === 'undefined') return null;
  const e = await judgeCode(s.email), n = await judgeCode(s.name);
  return (e && JUDGES.find((j) => j.e === e)) || (n && JUDGES.find((j) => j.n === n)) || null;
}
/* Opening page: who the judge is and their current level.
 * Uses the live JDSC record for the Google account they signed in with, if we have it,
 * otherwise the judges list on the phone (matched on My details). */
async function renderWho() {
  const box = $('#homeWho'); const s = settings();
  if (!box) return;
  const me = store.get('me', null);
  const live = me && me.person && me.person.level ? me.person : null;
  const j = live ? null : await findJudge(s);
  const name = (live && live.name) || s.name;
  const level = live ? live.level : j && j.l;
  const st = live ? live.status : j && j.s;
  if (!name && !level) { box.innerHTML = ''; return; }
  let body;
  if (level) {
    const lv = typeof levelName === 'function' ? levelName(level) : level;
    const cls = st === 'Active' ? 'ok' : st === 'Resigned' ? 'bad' : 'warn';
    body = `<div class="who-current"><span class="muted small">Current level</span><span class="who-level">${esc(lv)}</span></div>` +
      `<div class="who-status">${st ? `<span class="pill ${cls}">${esc(st)}</span>` : ''}` +
      ((j && j.m) || (live && live.canBeMentored) ? ` <span class="pill">Can be mentored</span>` : '') + `</div>`;
  } else {
    body = `<div class="who-status"><span class="muted small">Not found on the SSANZ judges list. Check your name and email under <a href="#settings">My details</a>, or ask the JDSC.</span></div>`;
  }
  const asAt = live ? `From the JDSC records, updated ${new Date(me.at).toLocaleDateString('en-NZ', { dateStyle: 'medium' })}`
    : j && typeof JUDGES_AS_AT !== 'undefined' ? `Judges list as at ${esc(JUDGES_AS_AT)}` : '';
  box.innerHTML = `<div class="card who"><b class="who-name">${esc(name || '')}</b>${body}` +
    (asAt ? `<div class="muted tiny">${asAt}</div>` : '') + `</div>`;
}

function renderHome() {
  const s = settings(); const n = pendingCount();
  refreshTrials(60 * 60 * 1000);   // keep the trial list on the phone up to date while there's signal
  const jdsc = isJdscAccount();
  ['#logTile', '#recordTile', '#concernTile', '#syncBtnHome', '#detailsBtnHome'].forEach((id) => { $(id).hidden = jdsc; });
  $('#jdscSignOutHome').hidden = !jdsc;
  $('#adminTile').classList.toggle('primary', jdsc);
  renderHomeTodo();
  if (jdsc) {
    $('#trainingTile').hidden = true;
    $('#applyTile').hidden = true;
    $('#homeWho').innerHTML = '';
    $('#homeStatus').innerHTML = n
      ? `<div class="status warn"><span class="grow">Your own judging entries are safe on this phone. Sign out of the JDSC account to get back to them.</span></div>` : '';
    return;
  }
  renderWho(); renderTrainingTile();
  let html = '';
  const nd = drafts().length;
  if (nd) html += `<a class="status warn" href="#drafts"><span class="grow"><b>Drafts (${nd}):</b> ${nd === 1 ? 'a search you started but haven\'t finished' : 'searches you started but haven\'t finished'}.</span><span class="btn small">Open</span></a>`;
  if (!s.name) html += `<div class="status warn"><span class="grow">Welcome! Start by adding your name and choosing your Judging Record.</span><a class="btn small" href="#settings">Set up</a></div>`;
  else if (!s.fileId) html += `<div class="status warn"><span class="grow">Choose your Judging Record so entries can be saved to it.</span><a class="btn small" href="#settings">Choose</a></div>`;
  if (n) html += `<div class="status warn"><span class="grow"><b>${n}</b> ${n === 1 ? 'entry is' : 'entries are'} saved on this phone and waiting to sync.</span></div>`;
  else if (s.fileId && s.lastSync) html += `<div class="status ok"><span class="grow">Everything is synced to your Judging Record.</span></div>`;
  if (!navigator.onLine) html += `<div class="status warn"><span class="grow">No signal right now. You can keep logging; sync later.</span></div>`;
  $('#homeStatus').innerHTML = html;
}

/* ---------- settings ---------- */
function renderSettings() {
  const s = settings();
  $('#setName').value = s.name || ''; $('#setEmail').value = s.email || ''; $('#setMember').value = s.membership || '';
  $('#signedInAs').textContent = signedInEmail ? `Signed in to Google as ${signedInEmail}.` : '';
  $('#recordCard').innerHTML = s.fileId
    ? `<b>${esc(s.fileName || 'Judging Record')}</b><p class="small muted">Entries are written to this spreadsheet.</p>
       <a class="small" target="_blank" rel="noopener" href="https://docs.google.com/spreadsheets/d/${encodeURIComponent(s.fileId)}/edit">Open in Google Sheets</a>`
    : `<p>Not chosen yet. Tap the button below, sign in with the Google account your Judging Record is in, then pick your Judging Record.</p>`;
  $('#chooseRecord').textContent = s.fileId ? 'Choose a different Judging Record' : 'Choose my Judging Record';
  $('#signOut').hidden = !accessToken;
  const jdsc = isJdscAccount();
  $('#chooseRecord').hidden = jdsc;
  if (jdsc) {
    $('#recordCard').innerHTML = `<p>You're signed in with the JDSC account. It's an admin account, so it doesn't have a Judging Record.</p>
      <p class="small muted">To log your own searches, sign out of the JDSC account and sign in with your own Google account.</p>`;
    $('#signOut').hidden = false; $('#signOut').textContent = 'Sign out of the JDSC account';
  } else $('#signOut').textContent = 'Sign out of Google on this phone';
}

/* ---------- Google sign-in and file picker ---------- */
let signedInEmail = '';
let accessToken = null, tokenExpiry = 0, tokenClient = null, pendingTokenResolve = null, pendingTokenReject = null;
/* Keep the Google sign-in on this phone until it expires (about an hour), so reopening the app
 * or reloading the page doesn't ask again. */
function keepToken(token, expiry) {
  accessToken = token; tokenExpiry = expiry;
  try { localStorage.setItem('jl.tok', JSON.stringify({ t: token, x: expiry })); } catch (e) { /* storage off */ }
}
function clearToken() {
  accessToken = null; tokenExpiry = 0;
  try { localStorage.removeItem('jl.tok'); } catch (e) { /* storage off */ }
}
try {
  const kept = JSON.parse(localStorage.getItem('jl.tok') || 'null');
  if (kept && kept.t && kept.x > Date.now()) { accessToken = kept.t; tokenExpiry = kept.x; }
} catch (e) { /* nothing kept */ }
let gisReady = false, pickerReady = false;

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) { res(); return; }
    const s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}
function loadGoogle() {
  if (!navigator.onLine) return;
  loadScript('https://accounts.google.com/gsi/client').then(() => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.clientId, scope: CONFIG.scope,
      callback: (resp) => {
        if (resp.error) { if (pendingTokenReject) pendingTokenReject(new Error(resp.error)); }
        else {
          keepToken(resp.access_token, Date.now() + (resp.expires_in - 60) * 1000);
          saveSettings({ consented2: true });
          if (pendingTokenResolve) pendingTokenResolve(accessToken);
        }
        pendingTokenResolve = pendingTokenReject = null;
      },
      error_callback: (err) => { if (pendingTokenReject) pendingTokenReject(new Error(err.type || 'popup_closed')); pendingTokenResolve = pendingTokenReject = null; },
    });
    gisReady = true;
  }).catch(() => {});
  loadScript('https://apis.google.com/js/api.js').then(() => {
    gapi.load('picker', () => { pickerReady = true; });
  }).catch(() => {});
}
/* Must be called straight from a tap, so phones allow the sign-in pop-up. */
function getToken(opts = {}) {
  if (!opts.chooseAccount && accessToken && Date.now() < tokenExpiry) return Promise.resolve(accessToken);
  if (!navigator.onLine) return Promise.reject(new Error('offline'));
  const ask = () => new Promise((resolve, reject) => {
    pendingTokenResolve = resolve; pendingTokenReject = reject;
    const s = settings();
    if (opts.chooseAccount) { clearToken(); signedInEmail = ''; }
    // On the JDSC account, always point Google at the JDSC Gmail (not the judge's own email in My details).
    const hint = opts.hint || (isJdscAccount() ? CONFIG.jdsc : s.email) || undefined;
    tokenClient.requestAccessToken({ prompt: opts.chooseAccount ? 'select_account' : (s.consented2 ? '' : 'consent'), login_hint: hint });
  });
  if (gisReady) return ask();
  // Google's sign-in code is still loading: wait a moment (up to 3 seconds) instead of failing the first tap.
  loadGoogle();
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (gisReady) { ask().then(resolve, reject); return; }
      if (Date.now() - start > 3000) { reject(new Error('loading')); return; }
      setTimeout(tick, 100);
    };
    tick();
  });
}
function explainTokenError(e) {
  if (e.message === 'offline') toast('No signal. Your entries are safe on this phone; sync when you have signal.');
  else if (e.message === 'loading') toast('Connecting to Google… tap again in a moment.');
  else if (/popup/.test(e.message)) toast('The Google sign-in window was closed or blocked. Tap again and allow pop-ups.');
  else toast('Google sign-in didn\'t finish (' + e.message + ').');
}

function choosePicker() {
  if (isJdscAccount()) { toast('The JDSC account doesn\'t have a Judging Record. Sign out of it first.', 5000); return; }
  getToken().then((token) => {
    if (!pickerReady) { toast('Connecting to Google… tap again in a moment.'); return; }
    const P = google.picker;
    const mine = new P.DocsView(P.ViewId.SPREADSHEETS).setMode(P.DocsViewMode.LIST).setQuery('Judging Record');
    const shared = new P.DocsView(P.ViewId.SPREADSHEETS).setMode(P.DocsViewMode.LIST).setOwnedByMe(false);
    const all = new P.DocsView(P.ViewId.SPREADSHEETS).setMode(P.DocsViewMode.LIST);
    new P.PickerBuilder()
      .setTitle('Choose your Judging Record')
      .addView(mine).addView(shared).addView(all)
      .setOAuthToken(token).setDeveloperKey(CONFIG.apiKey).setAppId(CONFIG.appId)
      .setCallback((data) => {
        if (data.action !== P.Action.PICKED) return;
        const doc = data.docs[0];
        checkRecord(doc.id).then((tabs) => {
          saveSettings({ fileId: doc.id, fileName: doc.name, tabs });
          store.set('history', {});
          toast('Judging Record connected.');
          renderSettings(); renderHome();
          if (pendingCount()) syncNow();
        }).catch((e) => toast(e.message, 6000));
      })
      .build().setVisible(true);
  }).catch(explainTokenError);
}

/* ---------- Sheets API ---------- */
async function api(path, opts = {}) {
  const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + path, {
    method: opts.method || 'GET',
    headers: Object.assign({ Authorization: 'Bearer ' + accessToken }, opts.body ? { 'Content-Type': 'application/json' } : {}),
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.ok) return res.json();
  let msg = ''; try { msg = (await res.json()).error.message; } catch (e) { /* ignore */ }
  if (res.status === 401) { clearToken(); throw new Error('Google sign-in expired. Tap Sync again.'); }
  if (/has not been used|is disabled/i.test(msg)) throw new Error('The Google Sheets API is not switched on for the Judge Log yet. Please tell the JDSC.');
  if (res.status === 403 || res.status === 404) throw new Error('The Judge Log can\'t open that Judging Record. Choose it again under My details.');
  throw new Error('Google Sheets said: ' + (msg || res.status));
}
const q = (tab) => encodeURIComponent(`'${tab.replace(/'/g, "''")}'`);

async function checkRecord(fileId) {
  const meta = await api(`${fileId}?fields=sheets.properties(sheetId,title,gridProperties)`);
  const titles = meta.sheets.map((s) => s.properties.title);
  const tabs = CONFIG.tabs.filter((t) => titles.includes(t));
  if (!tabs.includes('SSANZ')) throw new Error('That spreadsheet has no "SSANZ" tab. Is it your Judging Record?');
  const head = await api(`${fileId}/values/${q('SSANZ')}!A1:T1`);
  const h = (head.values && head.values[0]) || [];
  if (h[0] !== 'Date') throw new Error('That spreadsheet doesn\'t look like a Judging Record (row 1 should start "Date, Host Organisation…").');
  // v35: the SSANZ tab must have the new Hides Set / Sourced columns before the app writes to it.
  if (h[6] === 'Teams') throw new Error('Your Judging Record hasn\'t been changed to the new layout (No. of Hides Set, Sourced 0-5 Hides) yet. Your searches are safe on this phone – the JDSC will update it shortly, then tap Sync again.');
  if (SSANZ_HEAD.some((x, i) => h[COL.hides + i] !== x)) throw new Error('The headings in row 1 of your SSANZ tab have been changed, so the app can\'t tell where to write. Ask the JDSC to check it. Your searches are safe on this phone.');
  return tabs;
}

const textCell = (v) => { v = String(v || ''); return /^[=+\-@]/.test(v) ? "'" + v : v; };
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/* v43: a Judging Record with "Photos & Files" in column Q (added by the JDSC) has Reflections in R and Average To Date
 * in S. Rows read from such a tab are turned into the older layout (Q taken out), so the rest of the app is unchanged. */
const isWideHead = (h) => String((h || [])[16] || '').trim() === FILES_HEAD;
const narrowRow = (r) => (r.length > 16 ? r.slice(0, 16).concat(r.slice(17)) : r);

async function syncTab(fileId, tab, list, sheetProps) {
  const rowCount = sheetProps.gridProperties.rowCount;
  const got = await api(`${fileId}/values/${q(tab)}!A1:T${rowCount}?valueRenderOption=FORMULA`);
  const wide = isWideHead((got.values || [])[0]);
  const rows = (got.values || []).map((r, i) => (wide && i > 0 ? narrowRow(r) : r));
  let last = 0; // last row (1-based) with data the judge typed (not the formula columns)
  const typed = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 15, 16];
  rows.forEach((r, i) => { if (i > 0 && typed.some((c) => r[c] !== undefined && r[c] !== '')) last = i + 1; });
  if (wide) (got.values || []).forEach((r, i) => { if (i > 0 && r[16] !== undefined && r[16] !== '') last = Math.max(last, i + 1); });
  let next = Math.max(last + 1, 2);

  const data = []; const done = []; const cells = []; let held = 0;
  const write = (e, r, existing) => {
    data.push({ range: `'${tab}'!A${r}:N${r}`, values: [[e.date, textCell(e.host), textCell(e.location), textCell(e.setter), e.level, textCell(e.element)].concat(resultCells(e, r))] });
    if (wide) {
      data.push({ range: `'${tab}'!O${r}:P${r}`, values: [[rateFormula(r), textCell(e.video)]] });
      data.push({ range: `'${tab}'!R${r}`, values: [[textCell(e.reflections)]] });
      if (existing && !existing[COL.avg]) data.push({ range: `'${tab}'!S${r}`, values: [[r === 2 ? '=O2' : `=AVERAGE($O$2:O${r})`]] });
      // New search: its photos and files. A search already in the sheet: only if they were changed on the form.
      if (e.editRow ? e.filesTouched : uploadedFiles(e.files).length) cells.push(fileCellRequest(sheetProps.sheetId, r, 16, e.files));
    } else {
      data.push({ range: `'${tab}'!O${r}:Q${r}`, values: [[rateFormula(r), textCell(e.video), textCell(e.reflections)]] });
      if (existing && !existing[COL.avg]) data.push({ range: `'${tab}'!R${r}`, values: [[r === 2 ? '=O2' : `=AVERAGE($O$2:O${r})`]] });
    }
  };
  // Photos for a Judging Record that hasn't had the Photos & Files column added yet: keep the search on the phone.
  const noColumn = (e) => !wide && uploadedFiles(e.files).length && (!e.editRow || e.filesTouched);
  for (const e of list.filter((x) => x.editRow)) {
    if (noColumn(e)) { held++; continue; }
    // A change to a search already in the sheet: find its row again (rows may have moved) and overwrite it.
    const o = e.editOrig || {};
    const fits = (r) => r && same(r[1], o.host) && same(r[4], o.level) && same(r[5], o.element);
    let r = fits(rows[e.editRow - 1]) ? e.editRow : 0;
    if (!r) { const i = rows.findIndex((x, j) => j > 0 && fits(x)); if (i > 0) r = i + 1; }
    if (!r) { toast('One changed search could not be found in your Judging Record. It is still on this phone.', 6000); continue; }
    write(e, r, null);
    done.push([e, r]);
  }
  for (const e of list.filter((x) => !x.editRow)) {
    if (noColumn(e)) { held++; continue; }
    // Already written on an earlier sync whose reply was lost? Don't add it twice.
    const dup = rows.findIndex((r, i) => {
      if (i === 0 || !same(r[1], e.host) || !same(r[4], e.level) || !same(r[5], e.element)) return false;
      const v = rowVals(r);
      return String(v.teams) === String(e.teams) && String(v.passes) === String(e.passes) && same(v.reflections, e.reflections);
    });
    if (dup > 0) { done.push([e, dup + 1]); continue; }
    const r = next++;
    write(e, r, rows[r - 1] || []);
    done.push([e, r]);
  }
  const needRows = next - 1 - rowCount;
  if (needRows > 0) {
    await api(`${fileId}:batchUpdate`, { method: 'POST', body: { requests: [{ appendDimension: { sheetId: sheetProps.sheetId, dimension: 'ROWS', length: needRows + 20 } }] } });
  }
  if (data.length) await api(`${fileId}/values:batchUpdate`, { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data } });
  if (cells.length) await api(`${fileId}:batchUpdate`, { method: 'POST', body: { requests: cells } });
  done.held = held;
  return done;
}

async function fetchHistory(fileId, tabs) {
  const ranges = tabs.map((t) => 'ranges=' + q(t) + '!A1:T').join('&');   // S/T: Training Supervision (v39; T from v43)
  const got = await api(`${fileId}/values:batchGet?${ranges}`);
  const history = {};
  for (let i = 0; i < got.valueRanges.length; i++) {
    const all = got.valueRanges[i].values || [];
    const wide = isWideHead(all[0]);
    const links = wide ? await fetchFileLinks(fileId, tabs[i]).catch(() => ({})) : {};
    history[tabs[i]] = all.slice(1).map((r, j) => ({ row: j + 2, r: wide ? narrowRow(r) : r, files: links[j + 2] || [] })).filter((x) => x.r[0]);
  }
  store.set('history', history); saveSettings({ historyAt: Date.now() });
  return history;
}

let syncing = false;
/* Sync: send training records to supervisors, write searches to the Judging Record, refresh To do and progress.
 * Must start from a tap, so the Google sign-in pop-up is allowed. */
function syncNow() {
  const s = settings();
  if (!s.fileId && !CONFIG.apiUrl) { toast('Choose your Judging Record first.'); location.hash = 'settings'; return; }
  if (syncing) return;
  getToken().then(async () => {
    syncing = true; setSyncButtons('Syncing…');
    const notes = [];
    try {
      // Photos and files first: a record waits on the phone until all of its own have uploaded.
      const up = await uploadPendingFiles();
      if (up.problem) notes.push(up.problem);
      if (CONFIG.apiUrl) {
        const sent = await sendTrainingRecords(up.waiting);
        if (sent) notes.push(`${sent} training record${sent > 1 ? 's' : ''} sent to your supervisor`);
      }
      if (s.fileId) {
        const meta = await api(`${s.fileId}?fields=sheets.properties(sheetId,title,gridProperties)`);
        const props = {}; meta.sheets.forEach((sh) => { props[sh.properties.title] = sh.properties; });
        const tabs = CONFIG.tabs.filter((t) => props[t]);
        const pending = entries().filter((e) => e.status !== 'synced' && !TRAINING_FORMS[e.kind] && !up.waiting.has(e.id));
        let written = 0;
        for (const tab of new Set(pending.map((e) => e.tab))) {
          if (!props[tab]) { toast(`Your Judging Record has no "${tab}" tab — those entries are still on this phone.`, 6000); continue; }
          const done = await syncTab(s.fileId, tab, pending.filter((e) => e.tab === tab), props[tab]);
          const list = entries();
          done.forEach(([e, row]) => { const x = list.find((y) => y.id === e.id); if (x) { x.status = 'synced'; x.row = row; } });
          saveEntries(list); written += done.length;
          if (done.held) notes.push(`${done.held} search${done.held === 1 ? ' has' : 'es have'} photos, but your Judging Record doesn't have its Photos & Files column yet – ${done.held === 1 ? 'it is' : 'they are'} safe on this phone. Tap Sync again once the JDSC has added the column`);
        }
        await fetchHistory(s.fileId, tabs);
        saveSettings({ lastSync: Date.now(), tabs });
        if (written) notes.push(`${written} ${written === 1 ? 'entry' : 'entries'} saved to your Judging Record`);
      }
      // Training records: once the helper has them (and they haven't been changed since), they're done on this phone.
      if (CONFIG.apiUrl) saveEntries(entries().map((e) => (TRAINING_FORMS[e.kind] && e.sent && !e.changed ? Object.assign(e, { status: 'synced' }) : e)));
      // Keep the phone tidy: forget entries once they're in the sheet (and, for training, sent to the supervisor).
      saveEntries(entries().filter((e) => e.status !== 'synced' || (TRAINING_FORMS[e.kind] && CONFIG.apiUrl && !e.sent)));
      if (CONFIG.apiUrl) await refreshMe();
      cleanupFiles();
      toast(notes.length ? notes.join('. ') + '.' : 'Everything is up to date.', 5000);
    } catch (e) {
      toast(e.message, 6000);
    } finally {
      syncing = false; setSyncButtons(); renderHome();
      if (!$('[data-view=record]').hidden) renderRecord();
      if (!$('[data-view=training]').hidden) renderTraining();
    }
  }).catch(explainTokenError);
}
function setSyncButtons(label) {
  $('#syncBtnHome').textContent = label || 'Sync now';
  $('#syncBtnRecord').textContent = label || 'Sync and refresh';
  $('#syncBtnHome').disabled = $('#syncBtnRecord').disabled = !!label;
}

/* ---------- log form ---------- */
const logForm = () => $('#logForm');
function fillDatalists() {
  const hist = store.get('history', {});
  const hosts = new Set(), locs = new Set();
  Object.values(hist).flat().forEach((x) => { if (x.r[1]) hosts.add(x.r[1]); if (x.r[2]) locs.add(x.r[2]); });
  entries().forEach((e) => { if (e.host) hosts.add(e.host); if (e.location) locs.add(e.location); });
  $('#hostList').innerHTML = [...hosts].sort().map((h) => `<option value="${esc(h)}">`).join('');
  $('#locList').innerHTML = [...locs].sort().map((h) => `<option value="${esc(h)}">`).join('');
}
function openLogForm(id) {
  const f = logForm(); fillDatalists();
  const newTraining = id === 'new-training';
  const apptMatch = /^appt-(\d+)$/.exec(id || '');
  const rowMatch = /^row-(\d+)$/.exec(id || '');
  const draftMatch = /^draft-(.+)$/.exec(id || '');
  const saved = draftMatch ? drafts().find((d) => d.draftId === decodeURIComponent(draftMatch[1])) : null;
  if (draftMatch && !saved) { toast('That draft could not be found on this phone.'); location.hash = 'drafts'; return; }
  const e = id && !newTraining && !apptMatch && !rowMatch && !draftMatch ? entries().find((x) => x.id === id) : null;
  const draft = saved || (!e && !apptMatch && !rowMatch && store.get('draft.log', null));
  let v = e || draft || {};
  // Editing a search already in the Judging Record (My record > Edit).
  const histRow = rowMatch ? ((store.get('history', {}).SSANZ || []).find((x) => x.row === +rowMatch[1]) || null) : null;
  if (rowMatch && !histRow) { toast('That search could not be found. Tap Sync and refresh, then try again.'); location.hash = 'record'; return; }
  if (histRow) {
    const r = histRow.r;
    v = Object.assign({ kind: 'Judging', tab: 'SSANZ', date: isoDate(r[0]), host: r[1] || '', location: r[2] || '', setter: r[3] || '', level: r[4] || '', element: r[5] || '' }, rowVals(r), { files: histRow.files || [] });
  }
  if (apptMatch) {
    // Pre-fill from an approved appointment in the JDSC's trial list.
    const a = ((cachedMe() || {}).appointments || [])[+apptMatch[1]];
    // A 2 or 3 day trial: today if the trial is on now, otherwise its first day (change it if needed).
    const day = a && a.end && a.date <= today() && today() <= a.end ? today() : a && a.date;
    if (a) v = { kind: a.kind, date: day, host: a.host, location: a.venue && a.venue !== 'TBC' ? a.venue : '', level: a.level, element: a.element, supervisor: a.supervisor, extras: {} };
  }
  if (newTraining && (!v.kind || v.kind === 'Judging')) v = Object.assign({}, v, { kind: '' });
  // Only offer the training the JDSC has approved for this stage.
  allowedKinds().then((kinds) => {
    const keep = e ? e.kind : null;
    $$('[data-chips=kind] input', f).forEach((inp) => {
      const show = inp.value === 'Judging' || kinds.includes(inp.value) || inp.value === keep || inp.checked;
      inp.hidden = !show; const lab = f.querySelector(`label[for="${inp.id}"]`); if (lab) lab.hidden = !show;
    });
    if (newTraining && !chipValue(f, 'kind') || (newTraining && chipValue(f, 'kind') === 'Judging' && kinds.length)) { setChip(f, 'kind', kinds[0] || 'Judging'); showKind(); }
  });
  f.reset();
  f.entryId.value = e ? e.id : histRow ? uid() : '';
  f.dataset.draftId = saved ? saved.draftId : '';
  $('#draftBanner').innerHTML = saved ? `<div class="status warn small"><span class="pill">Draft</span><span class="grow">Saved ${esc(savedWhen(saved.savedAt))}. Carry on where you left off.</span></div>` : '';
  $('#logDraft').hidden = $('#draftHint').hidden = !!(e || histRow);
  $('#deleteDraft').hidden = !saved;
  f.dataset.editRow = histRow ? String(histRow.row) : (e && e.editRow ? String(e.editRow) : '');
  f.dataset.editOrig = histRow ? JSON.stringify({ host: histRow.r[1] || '', level: histRow.r[4] || '', element: histRow.r[5] || '' }) : (e && e.editOrig ? JSON.stringify(e.editOrig) : '');
  // A training record that has been signed off keeps its type, level, element and supervising judge.
  const locked = !!(e && e.signed);
  $$('[data-chips=kind] input, [data-chips=level] input, [data-chips=element] input', f).forEach((inp) => { inp.disabled = locked || (!!histRow && !!inp.closest('[data-chips=kind]')); });
  f.supervisor.disabled = locked;
  $('#editNote').hidden = !(locked || histRow || (e && e.sent));
  $('#editNote').textContent = locked ? 'This record has been signed off. You can change anything except the type, level, element and supervising judge. Your supervisor will be emailed what you changed.'
    : (e && e.sent) ? 'You\'re changing a record you\'ve already sent. Your supervisor will be emailed what you changed.'
    : histRow ? 'You\'re changing a search already in your Judging Record. Save, then Sync to update it.' : '';
  $('#logSave').textContent = (e && e.sent) || histRow ? 'Save changes' : 'Save';
  setChip(f, 'kind', v.kind || 'Judging');
  setChip(f, 'tab', (v.kind && v.kind !== 'Judging') ? (settings().lastTab || 'SSANZ') : (v.tab || settings().lastTab || 'SSANZ'));
  f.supervisor.value = v.supervisor || '';
  f.date.value = v.date || today();
  ['host', 'location', 'setter', 'teams', 'video'].forEach((k) => { f[k].value = v[k] == null ? '' : v[k]; });
  fillReflections(f, v.reflections);
  setFormFiles(v.files, !!v.filesTouched);
  // Who set the hide(s): the tiles are drawn by renderSetter() (from showKind) to suit the search type.
  const choice = v.setter ? setterChoiceFrom(v.kind || 'Judging', v.setter, v.supervisor) : '';
  f.dataset.setterChoice = choice; f.dataset.setterTouched = e && choice ? '1' : '';
  if (choice !== 'Someone else') f.setter.value = '';
  setChip(f, 'level', v.level || ''); setElement(f, v.element || '');
  $('#deleteEntry').hidden = !e || e.sent;
  f.hides.dataset.touched = '';
  showKind(v.extras || {});
  renderHides(f, v.hides); renderSourced(f, { pass: v.passes ?? '', 1: v.s1 ?? '', 2: v.s2 ?? '', 3: v.s3 ?? '', 4: v.s4 ?? '' });
  // New search with no trial filled in yet: suggest the trial on today's date.
  f.dataset.guessHost = '';
  if (!e && !apptMatch && !v.host) autoTrial(f);
  renderTrialGuess(f);
  // Check for trials added or changed in the master sheet since this phone last looked.
  refreshTrials(10 * 60 * 1000).then((changed) => {
    if (!changed || location.hash.indexOf('#log') !== 0 || f.entryId.value) return;
    const typed = f.host.value.trim() && f.host.value !== f.dataset.guessHost;
    if (!typed) autoTrial(f);
    renderTrialGuess(f);
  });
}
/* Fill in the trial for the date on the form: the same host and venue as the last search at this trial,
 * otherwise the trial on that date in the SSANZ trial list. */
function autoTrial(f) {
  const iso = f.date.value || today();
  const { on } = guessTrial(iso);
  const last = lastTrialFor(iso);
  if (on.length) applyTrial(f, on[0]);
  if (last) { f.host.value = last.host; f.location.value = last.location || ''; f.dataset.guessHost = last.host; f.dataset.sameAsLast = '1'; }
  else f.dataset.sameAsLast = '';
  return !!(on.length || last);
}

/* ---------- trial suggestion ----------
 * Uses the SSANZ trial calendar (trials.js). Any day of a 2 or 3 day trial counts.
 * A trial where the trainee has an approved appointment comes first, and fills in the
 * search type, level and supervising judge too. The element is always left for the judge to tap. */
const normHost = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/* Live trial list from the JDSC helper (read straight from the master sheet's Trials tabs), kept on the phone for
 * when there's no signal. trials.js is only a starting copy for a phone that has never been online with the app. */
const trialList = () => { const live = store.get('trials', null); return live && live.list ? live.list : (typeof TRIALS !== 'undefined' ? TRIALS : []); };
let trialsFetch = null;
function refreshTrials(maxAgeMs) {
  const live = store.get('trials', null);
  if (live && Date.now() - live.at < (maxAgeMs || 0)) return Promise.resolve(false);
  if (!CONFIG.apiUrl || navigator.onLine === false) return Promise.resolve(false);
  if (trialsFetch) return trialsFetch;
  trialsFetch = fetch(CONFIG.apiUrl + '?action=trials').then((r) => r.json()).then((j) => {
    if (!j.ok || !Array.isArray(j.trials)) return false;
    const changed = JSON.stringify(j.trials) !== JSON.stringify(live && live.list);
    store.set('trials', { at: Date.now(), list: j.trials });
    return changed;
  }).catch(() => false).finally(() => { trialsFetch = null; });
  return trialsFetch;
}
/* The last search saved, so later searches at the same trial (same weekend) get the same host and venue. */
function lastTrialFor(iso) {
  const last = settings().lastTrial;
  if (!last || !last.host || !last.date || last.date > iso) return null;
  const t = trialList().find((x) => x.start <= iso && iso <= x.end);
  if (t) return t.start <= last.date ? last : null;   // same trial
  return last.date >= addDays(iso, -2) ? last : null;   // not in the trial list: same weekend
}
function trialDates(t) {
  const fmt = (iso, opts) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-NZ', Object.assign({ timeZone: 'UTC' }, opts));
  if (t.start === t.end) return fmt(t.start, { weekday: 'short', day: 'numeric', month: 'short' });
  return `${fmt(t.start, { day: 'numeric' })}–${fmt(t.end, { day: 'numeric', month: 'short' })}`;
}
function apptAt(t) {
  const list = ((cachedMe() || {}).appointments) || [];
  const here = list.filter((a) => normHost(a.host) === normHost(t.host) && a.date >= addDays(t.start, -1) && a.date <= t.end);
  return here.find((a) => a.status !== 'Signed off' && a.status !== 'Completed') || here[0] || null;
}
function guessTrial(iso) {
  iso = iso || today();
  const on = trialList().filter((t) => t.start <= iso && iso <= t.end);
  on.sort((a, b) => (apptAt(b) ? 1 : 0) - (apptAt(a) ? 1 : 0));
  // Nothing on that date: offer trials that finished in the last few days (a late entry).
  const recent = on.length ? [] : trialList().filter((t) => t.end < iso && t.end >= addDays(iso, -3)).reverse();
  return { on, recent };
}
function applyTrial(f, t, setDate) {
  f.host.value = t.host; f.location.value = t.venue || '';
  f.dataset.guessHost = t.host;
  if (setDate) f.date.value = t.end;
  const a = apptAt(t);
  if (a && !f.entryId.value) {
    setChip(f, 'kind', a.kind); showKind();
    if (a.supervisor) f.supervisor.value = a.supervisor;
    if (a.level) setChip(f, 'level', a.level);
  }
}
function renderTrialGuess(f) {
  const box = $('#trialGuess'); if (!box) return;
  const { on, recent } = guessTrial(f.date.value);
  const cur = on.find((t) => normHost(t.host) === normHost(f.host.value));
  const btn = (t, i, label) => `<button type="button" class="linkbtn" data-trial="${i}">${esc(label || [t.host, t.venue, trialDates(t)].filter(Boolean).join(', '))}</button>`;
  const idx = (t) => trialList().indexOf(t);
  let html = '';
  const last = f.dataset.sameAsLast && lastTrialFor(f.date.value);
  if (last && normHost(last.host) === normHost(f.host.value)) {
    const a = cur && apptAt(cur);
    html = `<i>Same as your last search (${esc(nzDate(last.date))}).</i>` +
      (a ? ` You're listed for ${esc(a.kind)}${a.supervisor ? ' with ' + esc(a.supervisor) : ''}.` : '');
    const others = on.filter((t) => t !== cur);
    if (others.length) html += `<br>Or: ${others.map((t) => btn(t, idx(t))).join(' · ')}`;
  } else if (cur) {
    const a = apptAt(cur);
    html = `<i>Suggested from the SSANZ trial list: ${esc(cur.host)}, ${esc(trialDates(cur))}.</i>` +
      (a ? ` You're listed for ${esc(a.kind)}${a.supervisor ? ' with ' + esc(a.supervisor) : ''}.` : '');
    const others = on.filter((t) => t !== cur);
    if (others.length) html += `<br>Or: ${others.map((t) => btn(t, idx(t))).join(' · ')}`;
  } else if (on.length && !f.host.value.trim()) {
    html = `Trials on this date: ${on.map((t) => btn(t, idx(t))).join(' · ')}`;
  } else if (recent.length && !f.host.value.trim()) {
    html = `Logging a recent trial? ${recent.map((t) => btn(t, idx(t))).join(' · ')}`;
  }
  box.innerHTML = html; box.hidden = !html;
}
function wireTrialGuess(f) {
  $('#trialGuess').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-trial]'); if (!b) return;
    const t = trialList()[+b.dataset.trial]; if (!t) return;
    const iso = f.date.value;
    applyTrial(f, t, !(t.start <= iso && iso <= t.end)); f.dataset.sameAsLast = '';
    renderTrialGuess(f); saveDraft(f);
  });
  // A different date: swap the suggestion, unless the judge has typed their own host.
  f.date.addEventListener('change', () => {
    const typed = f.host.value.trim() && f.host.value !== f.dataset.guessHost;
    if (!typed && !f.entryId.value) {
      if (!autoTrial(f) && f.dataset.guessHost) { f.host.value = ''; f.location.value = ''; f.dataset.guessHost = ''; }
    }
    renderTrialGuess(f);
  });
  f.host.addEventListener('input', () => renderTrialGuess(f));
}
function showKind(values) {
  const f = logForm(); const kind = chipValue(f, 'kind') || 'Judging'; const form = TRAINING_FORMS[kind];
  const training = !!form;
  $('#judgingOnly').hidden = training; $('#trainingOnly').hidden = !training;
  $('#locLabel').textContent = training ? 'Venue' : 'Trial location';
  $('#teamsLabel').innerHTML = 'Teams judged<span class="hint">Number of teams judged</span>';
  // SWI trainees never set the hides, so the SWI form doesn't ask how many hides were set or sourced.
  const swi = !!form && form.code === 'SWI';
  $('#hidesBlock').hidden = swi; $('#sourcedBlock').hidden = swi;
  renderHides(f);
  $('#reflLabel').textContent = training ? 'Trainee learning / reflections' : 'Reflections';
  $('#fSup').previousElementSibling.textContent = form ? form.supervisorTitle : 'Supervising judge';
  renderSetter();
  const box = $('#trainingExtras');
  const keep = values || readExtras();
  box.hidden = !form || !form.traineeExtras.length;
  box.innerHTML = form ? form.traineeExtras.map(([key, label, type, hint]) => {
    const h = hint ? `<span class="hint">${esc(hint)}</span>` : '';
    const v = keep[key] == null ? '' : keep[key];
    if (type === 'tick') return `<label class="tick inline"><input type="checkbox" data-x="${key}"${v ? ' checked' : ''}><span><b>${esc(label)}</b></span></label>`;
    if (type === 'number') return `<label class="f" for="x_${key}">${esc(label)}</label><input type="number" inputmode="numeric" min="0" id="x_${key}" data-x="${key}" value="${esc(v)}">`;
    if (type.startsWith('chips:')) return `<label class="f">${esc(label)}${h}</label><div class="chips">${type.slice(6).split('|').map((o, i) =>
      `<input type="radio" name="x_${key}" id="x_${key}_${i}" data-x="${key}" value="${esc(o)}"${v === o ? ' checked' : ''}><label for="x_${key}_${i}">${esc(o)}</label>`).join('')}</div>`;
    return `<label class="f" for="x_${key}">${esc(label)}${h}</label><textarea id="x_${key}" data-x="${key}" data-voice>${esc(v)}</textarea>`;
  }).join('') : '';
  addVoice(box);
}
/* Reflections: four boxes, saved together in the one Reflections column with a heading for each.
 * Older entries (no headings) open in "Other general points". */
const REFL_PARTS = [['env', 'Environmental conditions'], ['odour', 'Odour movement and how dogs worked it'], ['learning', 'Learning and curiosity'], ['other', 'Other general points']];
function readReflections(f) {
  return REFL_PARTS.map(([k, title]) => {
    const t = f.querySelector(`[data-refl="${k}"]`).value.trim();
    return t ? `${title}:\n${t}` : '';
  }).filter(Boolean).join('\n\n');
}
function fillReflections(f, text) {
  const parts = {}; let cur = null; const loose = [];
  String(text || '').split('\n').forEach((line) => {
    const hit = REFL_PARTS.find(([, title]) => line.trim() === title + ':');
    if (hit) { cur = hit[0]; parts[cur] = []; return; }
    (cur ? parts[cur] : loose).push(line);
  });
  if (loose.join('').trim()) parts.other = loose.concat(parts.other ? ['', ...parts.other] : []);
  REFL_PARTS.forEach(([k]) => { f.querySelector(`[data-refl="${k}"]`).value = (parts[k] || []).join('\n').trim(); });
}
function readExtras() {
  const out = {};
  $$('#trainingExtras [data-x]').forEach((el) => {
    const k = el.dataset.x;
    if (el.type === 'checkbox') out[k] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[k] = el.value; }
    else out[k] = el.value.trim();
  });
  return out;
}
/* Supervising judge suggestions: active judges only (status from the SSANZ judges list). */
async function fillSupervisors() {
  const names = typeof JUDGE_NAMES !== 'undefined' ? JUDGE_NAMES : [];
  const active = [];
  for (const n of names) {
    const code = await judgeCode(n);
    const j = typeof JUDGES !== 'undefined' && JUDGES.find((x) => x.n === code);
    if (j && j.s === 'Active') active.push(n);
  }
  $('#supList').innerHTML = active.map((n) => `<option value="${esc(n)}">`).join('');
}
function readLogForm() {
  const f = logForm();
  const kind = chipValue(f, 'kind') || 'Judging';
  return {
    id: f.entryId.value || uid(), kind, tab: kind === 'Judging' ? 'SSANZ' : CONFIG.trainingTab,
    supervisor: kind === 'Judging' ? '' : f.supervisor.value.trim(), extras: kind === 'Judging' ? {} : readExtras(), date: f.date.value, host: f.host.value.trim(), location: f.location.value.trim(),
    setter: readSetter(f, kind), level: chipValue(f, 'level'), element: elementValue(f), teams: f.teams.value,
    ...readSourced(f, kind), video: f.video.value.trim(), files: readFormFiles(), filesTouched: formFilesTouched, reflections: readReflections(f),
  };
}
/* ---------- number of hides and Sourced # hides (v35) ----------
 * The Regs: Nosework Novice and Intermediate 1 hide, Advanced 2, Excellent 1-3 (drawn), Premium 1-4 (drawn).
 * Buried Hides Novice 1, Intermediate 2, Advanced 3, Excellent 0-5.
 * In the entry: hides = number set; passes = teams that sourced ALL the hides (for 0 hides: correctly called clear);
 * s1..s4 = teams that sourced some of them. Sourced 0 hides (or Fails, with no hides set) is calculated automatically. */
const isBuried = (el) => /buried|^bh\b/i.test(String(el || '').trim());
function hidesRule(level, element) {
  if (!level || !element) return null;
  if (isBuried(element)) return ({ Novice: { fixed: 1 }, Intermediate: { fixed: 2 }, Advanced: { fixed: 3 } })[level] || { opts: [0, 1, 2, 3, 4, 5], def: '' };
  return ({ Novice: { fixed: 1 }, Intermediate: { fixed: 1 }, Advanced: { fixed: 2 }, Excellent: { opts: [1, 2, 3], def: 3 }, Premium: { opts: [1, 2, 3, 4], def: 4 } })[level]
    || { opts: [0, 1, 2, 3, 4, 5], def: '' };
}
const hidesWord = (n) => (+n === 1 ? 'hide' : 'hides');
/* Fill the Hides set box to suit the Level and Element. want = the value to show (e.g. when editing). */
function renderHides(f, want) {
  const sel = f.hides; const rule = hidesRule(chipValue(f, 'level'), elementValue(f));
  const cur = want != null && want !== '' ? String(want) : sel.value;
  const hint = $('#hidesHint');
  if (!rule) {
    sel.innerHTML = '<option value="">Tap a level and element first</option>'; sel.disabled = true; hint.textContent = '';
  } else if (rule.fixed != null) {
    sel.innerHTML = `<option value="${rule.fixed}">${rule.fixed}</option>`; sel.disabled = true;
    hint.textContent = `Fixed for ${isBuried(elementValue(f)) ? 'Buried Hide ' : ''}${chipValue(f, 'level')}`;
  } else {
    sel.disabled = false;
    sel.innerHTML = (rule.def === '' ? '<option value="">Choose</option>' : '') + rule.opts.map((n) => `<option value="${n}">${n}</option>`).join('');
    sel.value = rule.opts.map(String).includes(cur) && (sel.dataset.touched || want != null) ? cur : String(rule.def);
    hint.textContent = `${isBuried(elementValue(f)) ? 'Buried Hide ' : ''}${chipValue(f, 'level')}: ${rule.opts[0]} to ${rule.opts[rule.opts.length - 1]}`;
  }
  renderSourced(f);
}
/* The Results rows: Sourced N hides (green: all of them), ... Sourced 1 hide, then Sourced 0 hides (calculated automatically). */
function renderSourced(f, vals) {
  const box = $('#sourcedBox');
  const keep = vals || {};
  if (!vals) $$('[data-s]', box).forEach((i) => { keep[i.dataset.s] = i.value; });
  const h = f.hides.value;
  if (h === '') { box.innerHTML = '<div class="src-row"><span class="muted">Choose the hides set first.</span></div>'; updateRate(); return; }
  const n = +h;
  const inp = (key) => `<input type="number" inputmode="numeric" min="0" data-s="${key}" value="${esc(keep[key] == null ? '' : keep[key])}" aria-label="">`;
  let html = '';
  if (n === 0) {
    html = `<div class="src-row all"><span>Correctly called clear</span>${inp('pass')}</div>` +
      `<div class="src-row"><span>Fails<span class="hint">calculated automatically</span></span><output id="srcRest">–</output></div>`;
  } else {
    html = `<div class="src-row all"><span>Sourced ${n} ${hidesWord(n)}</span>${inp('pass')}</div>`;
    for (let k = n - 1; k >= 1; k--) html += `<div class="src-row"><span>Sourced ${k} ${hidesWord(k)}</span>${inp(String(k))}</div>`;
    html += `<div class="src-row"><span>Sourced 0 hides<span class="hint">calculated automatically</span></span><output id="srcRest">–</output></div>`;
  }
  box.innerHTML = html;
  $$('.src-row', box).forEach((row) => { const i = row.querySelector('input'); if (i) i.setAttribute('aria-label', row.querySelector('span').firstChild.textContent); });
  updateRate();
}
/* hides, passes (sourced all / called clear) and s1..s4 from the form. */
function readSourced(f, kind) {
  const rule = hidesRule(chipValue(f, 'level'), elementValue(f));
  if (kind === 'Stewarding with Intent') return { hides: rule && rule.fixed != null ? String(rule.fixed) : '', passes: '', s1: '', s2: '', s3: '', s4: '' };
  const h = f.hides.value;
  const get = (k) => { const i = $(`#sourcedBox [data-s="${k}"]`); return i ? i.value.trim() : ''; };
  const out = { hides: h, passes: get('pass') };
  for (let k = 1; k <= 4; k++) out['s' + k] = h !== '' && k < +h ? get(String(k)) : '';
  return out;
}
/* Teams left over: Sourced 0 hides, or Fails when no hides were set. */
function sourcedRest(e) {
  if (e.teams === '' || e.teams == null || e.passes === '' || e.passes == null) return null;
  let used = +e.passes;
  for (let k = 1; k <= 4; k++) used += +(e['s' + k] || 0);
  return +e.teams - used;
}
function updateRate() {
  const f = logForm(); const e = readSourced(f, chipValue(f, 'kind') || 'Judging'); e.teams = f.teams.value;
  const rest = sourcedRest(e);
  const out = $('#srcRest'); if (out) out.textContent = rest == null || rest < 0 ? '–' : String(rest);
  let note = '';
  if (rest != null && rest < 0) note = 'The sourced numbers add up to more than the teams judged.';
  else if (+e.teams > 0 && e.passes !== '') note = `${Math.round((+e.passes / +e.teams) * 100)}% sourced all hides`;
  $('#rateNote').textContent = note;
}
/* One SSANZ-tab row (array from column A) -> hides, teams, passes (the green cell), s1..s4. Layout from v35:
 * A Date, B Host, C Location, D Who set, E Level, F Element, G No. of Hides Set, H Teams Judged,
 * I-N Sourced 0-5 Hides, O % Sourced All Hides, P Video Link, Q Reflections, R Average To Date (v43: Photos & Files in Q
 * moves these one to the right; rows are read back without it, see narrowRow),
 * S Training Supervision (v39: entered by the system on rows the judge supervised, e.g. "SWI – Jo Bloggs"). */
const COL = { hides: 6, teams: 7, s0: 8, rate: 14, video: 15, refl: 16, avg: 17 };
const SSANZ_HEAD = ['No. of Hides Set', 'Teams Judged', 'Sourced 0 Hides'];
function rowVals(r) {
  const v = (i) => (r[i] === undefined || r[i] === null ? '' : r[i]);
  const hides = v(COL.hides); const n = hides === '' || isNaN(+hides) ? -1 : +hides;
  const out = { hides: String(hides), teams: v(COL.teams), passes: n >= 0 && n <= 5 ? v(COL.s0 + n) : '' };
  if (typeof out.passes === 'string' && out.passes.startsWith('=')) out.passes = '';
  for (let k = 1; k <= 4; k++) out['s' + k] = k < n ? v(COL.s0 + k) : '';
  out.video = /^https?:/.test(v(COL.video)) ? v(COL.video) : ''; out.reflections = v(COL.refl);
  return out;
}
/* Columns G-N for an entry: hides, teams, Sourced 0 (formula, or the value for a blank search), Sourced 1-5. */
function resultCells(e, r) {
  const num = (v) => (v === '' || v == null ? '' : Number(v));
  const n = e.hides === '' || e.hides == null ? -1 : +e.hides;
  const s = ['', '', '', '', '', ''];
  if (n >= 0) {
    s[n] = num(e.passes);
    for (let k = 1; k < n && k <= 4; k++) s[k] = num(e['s' + k]);
  }
  if (n !== 0) s[0] = `=IF(AND(ISNUMBER(G${r}),G${r}>0,ISNUMBER(H${r}),ISNUMBER(INDEX(I${r}:N${r},1,G${r}+1))),H${r}-SUM(J${r}:N${r}),"")`;
  return [num(e.hides), num(e.teams)].concat(s);
}
const rateFormula = (r) => `=IF(AND(ISNUMBER(G${r}),ISNUMBER(H${r}),H${r}>0,ISNUMBER(INDEX(I${r}:N${r},1,G${r}+1))),INDEX(I${r}:N${r},1,G${r}+1)/H${r},"")`;

/* ---------- record view ---------- */
/* Did this judge set the hide(s)? New entries say "Me"; older ones may hold the judge's own name or be blank. */
function setByMe(setter, myName) {
  const v = String(setter || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!v) return true; // older records often left this blank: count them as the judge's own
  if (['me', 'myself', 'self', 'judge', 'me (judge)'].includes(v)) return true;
  const n = String(myName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return !!n && v === n;
}
/* Code from the Element: Buried Hide belongs to Buried Hides; the four search elements are Nosework. */
function searchCode(element) {
  const e = String(element || '').trim().toLowerCase();
  if (/buried/.test(e) || /^bh\b/.test(e)) return 'Buried Hides'; // e.g. "BH - sand", "BH - water"
  if (['container', 'containers', 'interior', 'interiors', 'exterior', 'exteriors', 'vehicle', 'vehicles'].includes(e)) return 'Nosework';
  return 'Other';
}
let recordItems = [];
function renderRecord() {
  const s = settings(); const f = $('[data-view=record]');
  buildChips(f);
  const tab = 'SSANZ';
  const hist = (store.get('history', {})[tab]) || [];
  const pend = entries().filter((e) => e.tab === tab && e.status !== 'synced' && setByMe(e.setter, s.name));
  let status = '';
  if (!s.fileId) status = `<div class="status warn"><span class="grow">Choose your Judging Record to see your history.</span><a class="btn small" href="#settings">Choose</a></div>`;
  else if (s.historyAt) status = `<p class="small muted">Copy from your Judging Record, last refreshed ${new Date(s.historyAt).toLocaleString('en-NZ', { dateStyle: 'medium', timeStyle: 'short' })}.</p>`;
  else status = `<p class="small muted">Tap “Sync and refresh” to load your history.</p>`;
  $('#recordStatus').innerHTML = status;
  $('#recordDrafts').innerHTML = draftsHtml('Not in your Judging Record yet. Finish and save them, then Sync.');

  // Searches where this judge set the hide(s), plus every SWI and Probationary they supervised (column S, v39),
  // count towards the statistics.
  const counts = (r) => setByMe(r[3], s.name) || !!apptOf(r);
  const all = hist.map((x) => { const v = rowVals(x.r); return { setter: x.r[3], appt: apptOf(x.r), level: x.r[4], element: x.r[5], teams: +v.teams || 0, passes: +v.passes || 0, hasPasses: v.passes !== '' && !isNaN(+v.passes) }; });
  const mine = all.filter((x) => setByMe(x.setter, s.name) || x.appt);
  // Rows with no teams entered (e.g. imported records with no details) are listed but not counted.
  const sum = (list) => {
    const counted = list.filter((x) => x.teams);
    const rated = counted.filter((x) => x.hasPasses);
    const rate = rated.length ? Math.round((rated.reduce((a, x) => a + x.passes / x.teams, 0) / rated.length) * 100) + '%' : '–';
    return { n: counted.length, teams: counted.reduce((a, x) => a + x.teams, 0), rate };
  };
  const tot = sum(mine);
  const others = all.length - mine.length;
  const noTeams = mine.filter((x) => !x.teams).length;
  $('#recordStats').innerHTML =
    `<div class="stat"><b>${tot.n}</b><span>Searches judged</span></div>` +
    `<div class="stat"><b>${tot.teams}</b><span>Teams</span></div>` +
    `<div class="stat"><b>${tot.rate}</b><span>Sourced all hides (average)</span></div>`;
  // Split by Code (Nosework / Buried Hides) and Level.
  const LEVELS = ['Novice', 'Intermediate', 'Advanced', 'Excellent', 'Premium'];
  const lvOrder = (l) => { const i = LEVELS.indexOf(l); return i < 0 ? 99 : i; };
  const codes = ['Nosework', 'Buried Hides', 'Other'].map((code) => {
    const list = mine.filter((x) => x.teams && searchCode(x.element) === code);
    const levels = [...new Set(list.map((x) => x.level || '–'))].sort((a, b) => lvOrder(a) - lvOrder(b) || a.localeCompare(b));
    return { code, list, levels };
  }).filter((c) => c.list.length);
  $('#recordSplit').innerHTML = codes.length ? codes.map((c) => {
    const t = sum(c.list);
    return `<div class="split"><div class="split-head"><b>${esc(c.code)}</b><span class="small muted">${t.n} search${t.n === 1 ? '' : 'es'} · ${t.teams} teams · ${t.rate}</span></div>
      <table class="split-table"><thead><tr><th>Level</th><th>Searches</th><th>Teams</th><th>Sourced all</th></tr></thead><tbody>` +
      c.levels.map((lv) => { const r = sum(c.list.filter((x) => (x.level || '–') === lv)); return `<tr><td>${esc(lv)}</td><td>${r.n}</td><td>${r.teams}</td><td>${r.rate}</td></tr>`; }).join('') +
      `</tbody></table></div>`;
  }).join('') : '';
  $('#recordNote').innerHTML = all.length
    ? `<p class="small muted">Includes searches where you set the hides, plus all SWIs and Probationaries you have supervised. Calculated automatically.${others ? ` ${others} other search${others === 1 ? '' : 'es'} with hides set by someone else left out.` : ''}${noTeams ? ` ${noTeams} search${noTeams === 1 ? '' : 'es'} with no teams entered not counted yet.` : ''}</p>` : '';

  const rowHtml = (d) => `<div class="entry">
      <div class="top"><span>${d.kind && d.kind !== 'Judging' ? esc(d.kind) + ': ' : ''}${esc(d.level)} ${esc(d.element)}</span><span>${esc(d.dateText)}</span></div>
      ${d.appt ? `<div class="meta">Supervised: ${esc(d.appt)}</div>` : ''}
      <div class="meta">${esc([d.host, d.location].filter(Boolean).join(' · '))}${d.teams !== '' ? ` · ${d.passes !== '' ? esc(d.passes) + '/' + esc(d.teams) + (String(d.hides) === '0' ? ' called clear' : ' sourced all hides') : esc(d.teams) + ' teams'}` : ''}${d.setter ? ` · Hides: ${esc(d.setter)}` : ''}${d.supervisor ? ` · Supervising judge: ${esc(d.supervisor)}` : ''}</div>
      ${!d.pending && (d.teams === '' || d.passes === '') ? `<div style="margin-top:6px"><span class="pill">${d.teams === '' ? 'Teams and results missing' : 'Results missing'}</span></div>` : ''}
      ${d.video ? `<div class="small"><a href="${esc(d.video)}" target="_blank" rel="noopener">Video</a></div>` : ''}
      ${filesLinksHtml(d.files)}
      ${d.reflections ? `<div class="refl">${esc(d.reflections)}</div>` : ''}
      ${d.pending ? `<div style="margin-top:8px"><span class="pill">${d.editRow ? 'Change waiting to sync' : 'Waiting to sync'}</span> <a class="small" href="#log/${esc(d.id)}">Edit</a></div>` : ''}
      ${!d.pending && d.row ? `<div style="margin-top:8px"><a class="small" href="#log/row-${d.row}">Edit</a></div>` : ''}
      ${d.kind && d.kind !== 'Judging' ? `<div style="margin-top:8px"><a class="small" href="#training">See supervisor comments in My training</a></div>` : ''}
    </div>`;
  const items = pend.map((e) => ({ ...e, dateText: nzDate(e.date), pending: true }))
    .concat(hist.filter((x) => counts(x.r) && !pend.some((e) => e.editRow === x.row)).slice().reverse().map((x) => ({ row: x.row, date: isoDate(x.r[0]), dateText: x.r[0], host: x.r[1], location: x.r[2], setter: x.r[3], level: x.r[4], element: x.r[5], ...rowVals(x.r), files: x.files || [], kind: 'Judging', supervisor: '', appt: apptOf(x.r) })));
  items.forEach((d, i) => { d.idx = i; });
  recordItems = items;
  $('#recordList').innerHTML = items.length ? items.map(rowHtml).join('') : `<p class="muted">No searches where you set the hides yet.</p>`;
  if (typeof renderMySupervising === 'function') renderMySupervising(hist, s.name);
  const open = $('#openSheet');
  open.hidden = !s.fileId;
  if (s.fileId) open.href = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(s.fileId)}/edit`;
}

/* ---------- email helper ---------- */
function mailto(to, cc, subject, body) {
  let url = 'mailto:' + to + '?subject=' + encodeURIComponent(subject);
  if (cc) url += '&cc=' + encodeURIComponent(cc);
  return url + '&body=' + encodeURIComponent(body);
}
/* ---------- drafts (so nothing is lost if the phone closes the app) ---------- */
function draftKey(f) { return 'draft.' + f.getAttribute('id').replace('Form', ''); }
function saveDraft(f) {
  if (f.getAttribute('id') === 'logForm') {
    if (f.dataset.draftId) { putDraft(Object.assign(readLogForm(), { draftId: f.dataset.draftId })); return; }   // a reopened draft keeps saving itself
    if (!f.entryId.value) store.set('draft.log', readLogForm());
    return;
  }
  const d = {};
  Array.from(f.elements).forEach((el) => {
    if (!el.name) return;
    if (el.type === 'radio') { if (el.checked) d[el.name] = el.value; }
    else if (el.type === 'checkbox') d[el.name] = el.checked;
    else d[el.name] = el.value;
  });
  store.set(draftKey(f), d);
}
function restoreDraft(f) {
  buildChips(f);
  const d = store.get(draftKey(f), null);
  if (!d) { if (f.date && !f.date.value) f.date.value = today(); return; }
  Array.from(f.elements).forEach((el) => {
    if (!el.name || !(el.name in d)) return;
    if (el.type === 'radio') el.checked = d[el.name] === el.value;
    else if (el.type === 'checkbox') el.checked = !!d[el.name];
    else el.value = d[el.name];
  });
  const other = f.querySelector('[name=elementOther]'); if (other) other.hidden = chipValue(f, 'element') !== 'Other';
}
function clearForm(f) {
  f.reset(); localStorage.removeItem('jl.' + draftKey(f));
  const other = f.querySelector('[name=elementOther]'); if (other) other.hidden = true;
  $$('[data-chips][data-default]', f).forEach((box) => setChip(f, box.dataset.chips, box.dataset.default));
  if (f.date) f.date.value = today();
}

/* ---------- saved drafts (v44) ----------
 * "Save as draft" keeps a part-filled search on this phone only. Drafts are never sent at Sync, never counted
 * in My record, and the supervisor can't see them. Open one (Continue) to finish it, then Save as usual. */
const drafts = () => store.get('drafts', []);
function putDraft(d) {
  d.savedAt = Date.now();
  const list = drafts(); const i = list.findIndex((x) => x.draftId === d.draftId);
  if (i >= 0) list[i] = d; else list.push(d);
  return store.set('drafts', list);
}
function removeDraft(id) { store.set('drafts', drafts().filter((x) => x.draftId !== id)); }
const savedWhen = (t) => new Date(t || Date.now()).toLocaleString('en-NZ', { dateStyle: 'medium', timeStyle: 'short' });
/* What still needs filling in before the draft can be saved. */
function draftMissing(d) {
  const out = []; const training = !!TRAINING_FORMS[d.kind];
  if (!d.level) out.push('level');
  if (!d.element) out.push('element');
  if (!d.host) out.push('host organisation');
  if (training && !d.supervisor) out.push(TRAINING_FORMS[d.kind].supervisorTitle.toLowerCase());
  if (!d.setter && d.kind !== 'Stewarding with Intent') out.push('who set the hide(s)');
  if (d.teams === '' || d.teams == null) out.push('teams judged');
  if (d.kind !== 'Stewarding with Intent') {
    if (d.hides === '' || d.hides == null) out.push('hides set');
    if ((d.passes === '' || d.passes == null) && (d.kind === 'Judging' || d.setter === 'Me')) out.push('sourced');
  }
  if (training && !String(d.reflections || '').trim()) out.push('reflections');
  return out;
}
function draftTitle(d) {
  const short = { 'Stewarding with Intent': 'SWI', 'Probationary Judging': 'Probationary', Mentoring: 'Mentoring' };
  const what = [d.level, d.element].filter(Boolean).join(' ') || 'level and element not chosen yet';
  return `${short[d.kind] || 'Judging'}: ${what}`;
}
/* The drafts list. full = the Drafts page (with the date saved); otherwise a short list for My training / My record. */
function draftsHtml(note, full) {
  const list = drafts().slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  if (!list.length) return '';
  const row = (d) => {
    const miss = draftMissing(d);
    return `<div class="entry draft-row"><div class="top"><span>${esc(draftTitle(d))}</span><span>${esc(d.date ? nzDate(d.date) : '')}</span></div>
      <div class="meta">${esc([d.host, TRAINING_FORMS[d.kind] ? d.supervisor : d.location].filter(Boolean).join(' · ') || 'No trial filled in yet')}</div>
      ${full && miss.length ? `<div class="todo-list">Still to add: ${esc(miss.join(', '))}</div>` : ''}
      <div class="row-actions"><span class="pill warn">Draft</span><span class="grow small muted">${full ? 'Saved ' + esc(savedWhen(d.savedAt)) : ''}</span>
      <a class="btn small" href="#log/draft-${encodeURIComponent(d.draftId)}">Continue</a></div></div>`;
  };
  return `<h2>Drafts</h2>${note ? `<p class="small muted">${note}</p>` : ''}<div class="card">${list.map(row).join('')}</div>`;
}
function renderDrafts() {
  $('#draftsBody').innerHTML = draftsHtml('Not sent yet. Only on this phone. Your supervisor can\'t see these, and they aren\'t in your Judging Record until you finish and save them.', true)
    || `<div class="card"><p>No drafts on this phone.</p><p class="small muted">On Log a search, tap <b>Save as draft</b> to keep a search you haven't finished and come back to it later.</p></div>`;
}

/* ---------- YouTube link helpers ----------
 * "Open YouTube" opens whichever Google account is signed in on the device.
 * On a phone, youtube.com opens the YouTube app (where Shorts are made: tap +).
 * On a computer it goes straight to the upload page. */
function cleanVideoLink(s) {
  s = (s || '').trim();
  try {
    const u = new URL(s);
    if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(u.hostname)) { u.searchParams.delete('si'); u.searchParams.delete('feature'); }
    return u.toString();
  } catch (_) { return s; }
}
/* Who set the hide(s), by search type:
 *   Judging: Me (default) or Someone else, who must be named.
 *   Stewarding with Intent: not asked. A SWI trainee never sets the hides, so the coaching judge is recorded.
 *   Probationary Judging: Me or Coaching judge. Nothing pre-selected, so the trainee must tap one.
 *   Mentoring: Me (default) or Mentoring judge.
 * "Supervisor" saves the supervising judge's name (or "Coaching judge"/"Mentoring judge" if no name yet). */
function setterOptions(kind) {
  const form = TRAINING_FORMS[kind];
  if (!form) return { opts: ['Me', 'Someone else'], def: 'Me' };
  if (form.code === 'SWI') return { opts: [], def: 'Supervisor' };
  if (form.code === 'PJ') return { opts: ['Me', 'Supervisor'], def: '' };
  return { opts: ['Me', 'Supervisor'], def: 'Me' };
}
function renderSetter() {
  const f = logForm(); const kind = chipValue(f, 'kind') || 'Judging'; const form = TRAINING_FORMS[kind];
  const { opts, def } = setterOptions(kind);
  const choice = f.dataset.setterTouched ? f.dataset.setterChoice : '';
  const pick = opts.includes(choice) ? choice : def;
  $('#setterBlock').hidden = !opts.length;
  $('#setterHint').hidden = !(form && form.code === 'PJ');
  $('#setterChips').innerHTML = opts.map((o, i) => `<input type="radio" name="setterQuick" id="setterQuick-${i}" value="${o}"${o === pick ? ' checked' : ''}>` +
    `<label for="setterQuick-${i}">${esc(o === 'Supervisor' ? form.supervisorTitle : o)}</label>`).join('');
  f.setter.hidden = pick !== 'Someone else';
}
function setterChoiceFrom(kind, setter, supervisor) {
  const v = String(setter || '').trim().toLowerCase(); const form = TRAINING_FORMS[kind];
  if (!v) return '';
  if (v === 'me') return 'Me';
  if (form && (v === String(supervisor || '').trim().toLowerCase() || v === 'coaching judge' || v === 'mentoring judge')) return 'Supervisor';
  return 'Someone else';
}
function readSetter(f, kind) {
  const form = TRAINING_FORMS[kind];
  const c = form && form.code === 'SWI' ? 'Supervisor' : chipValue(f, 'setterQuick');
  if (c === 'Me') return 'Me';
  if (c === 'Supervisor') return f.supervisor.value.trim() || form.supervisorTitle;
  if (c === 'Someone else') return f.setter.value.trim();
  return '';
}
function wireSetter(f) {
  f.addEventListener('change', (ev) => {
    if (ev.target.name !== 'setterQuick') return;
    f.dataset.setterChoice = ev.target.value; f.dataset.setterTouched = '1';
    const other = ev.target.value === 'Someone else';
    f.setter.hidden = !other;
    if (other) f.setter.focus();
    saveDraft(f);
  });
}
function wireYouTube(f) {
  const phone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
  $('#openYouTube').href = phone ? 'https://www.youtube.com/' : 'https://www.youtube.com/upload';
  const paste = $('#pasteVideo');
  if (navigator.clipboard && navigator.clipboard.readText) {
    paste.hidden = false;
    paste.addEventListener('click', async () => {
      try {
        const text = (await navigator.clipboard.readText()).trim();
        if (!/^https?:\/\//.test(text)) { toast('No link copied yet. In YouTube tap Share → Copy link.'); return; }
        f.video.value = cleanVideoLink(text);
        f.video.dispatchEvent(new Event('input', { bubbles: true }));
        toast('Link added.');
      } catch (_) { toast('Couldn\'t paste. Press and hold in the box and choose Paste.'); }
    });
  }
  f.video.addEventListener('change', () => { f.video.value = cleanVideoLink(f.video.value); });
}

/* ---------- wiring ---------- */
document.addEventListener('DOMContentLoaded', () => {
  buildChips(); addVoice();
  fillSupervisors();
  window.addEventListener('hashchange', route);
  $('#backBtn').addEventListener('click', () => { location.hash = $('#backBtn').dataset.to || 'home'; });

  $('#saveDetails').addEventListener('click', () => {
    saveSettings({ name: $('#setName').value.trim(), email: $('#setEmail').value.trim(), membership: $('#setMember').value.trim() });
    toast('Details saved.');
  });
  $('#chooseRecord').addEventListener('click', () => {
    const name = $('#setName').value.trim(), email = $('#setEmail').value.trim();
    if (name || email) saveSettings({ name, email });
    choosePicker();
  });
  $('#signOut').addEventListener('click', () => {
    const wasJdsc = isJdscAccount();
    signOutGoogle(); toast(wasJdsc ? 'Signed out of the JDSC account.' : 'Signed out of Google on this phone.');
    if (wasJdsc) location.hash = 'admin'; else renderSettings();
  });
  $('#jdscSignOutHome').addEventListener('click', () => {
    signOutGoogle(); toast('Signed out of the JDSC account.'); location.hash = 'admin';   // back to the admin sign-in page
  });
  $('#syncBtnHome').addEventListener('click', syncNow);
  $('#syncBtnRecord').addEventListener('click', syncNow);

  const f = logForm();
  wireYouTube(f); wireSetter(f); wireTrialGuess(f); wireFiles(f);
  setTimeout(cleanupFiles, 5000);
  f.addEventListener('change', (ev) => {
    const n = ev.target.name;
    if (n === 'kind') showKind();
    else if (n === 'level' || n === 'element' || n === 'elementOther') renderHides(f);
    else if (n === 'hides') { f.hides.dataset.touched = '1'; renderSourced(f); }
  });
  f.addEventListener('input', () => { updateRate(); saveDraft(f); });
  f.addEventListener('change', () => saveDraft(f));
  f.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const e = readLogForm();
    if (f.dataset.editRow) { e.editRow = +f.dataset.editRow; try { e.editOrig = JSON.parse(f.dataset.editOrig || 'null'); } catch (x) { e.editOrig = null; } }
    if (!e.level) { toast('Tap a Level.'); return; }
    if (!e.element) { toast('Tap an Element.'); return; }
    if (!e.setter) {
      if (chipValue(f, 'setterQuick') === 'Someone else') { toast('Add the name of who set the hide(s).'); f.setter.focus(); }
      else { toast('Tap who set the hide(s).'); $('#setterBlock').scrollIntoView({ block: 'center' }); }
      return;
    }
    if (chipValue(f, 'setterQuick') === 'Someone else' && e.setter.toLowerCase() === 'me') { toast('Add the name of who set the hide(s).'); f.setter.focus(); return; }
    if (e.teams === '' || +e.teams < 1) { toast('Add the number of teams judged.'); f.teams.focus(); return; }
    if (e.kind !== 'Stewarding with Intent') {
      const passBox = $('#sourcedBox [data-s="pass"]');
      const what = e.hides === '0' ? 'correctly called clear' : `sourced ${e.hides} ${hidesWord(e.hides)}`;
      if (e.hides === '') { toast('Choose how many hides were set.'); f.hides.focus(); return; }
      if (e.passes === '' && (e.kind === 'Judging' || e.setter === 'Me')) { toast(`Add the number of teams that ${what}.`); if (passBox) passBox.focus(); return; }
      if (e.passes !== '') for (let k = 1; k < +e.hides && k <= 4; k++) if (e['s' + k] === '') e['s' + k] = '0';
      const rest = sourcedRest(e);
      if (rest != null && rest < 0) { toast('The sourced numbers add up to more than the teams judged.'); return; }
    }
    const form = TRAINING_FORMS[e.kind];
    if (form) {
      if (!e.supervisor) { toast(`Add your ${form.supervisorTitle.toLowerCase()}.`); return; }
      if (!form.levels.includes(e.level)) { toast(`${e.kind} is for ${form.levels.join(' or ')} level.`); return; }
      if (!['Interior', 'Exterior', 'Container', 'Vehicle'].includes(e.element)) { toast('Training is recorded for Interior, Exterior, Container or Vehicle.'); return; }
      const old = entries().find((x) => x.id === e.id);
      if (old && old.sent) { e.sent = old.sent; e.changed = true; e.signed = old.signed; }
      if (old && old.status === 'synced') e.status = 'synced';
    }
    const list = entries(); const i = list.findIndex((x) => x.id === e.id);
    if (e.status !== 'synced') e.status = 'pending';
    e.savedAt = Date.now();
    if (i >= 0) list[i] = e; else list.push(e);
    if (!saveEntries(list)) return;
    localStorage.removeItem('jl.draft.log');
    if (f.dataset.draftId) { removeDraft(f.dataset.draftId); f.dataset.draftId = ''; }
    const lt = settings().lastTrial;
    if (e.host && (!lt || e.date >= lt.date)) saveSettings({ lastTrial: { date: e.date, host: e.host, location: e.location } });
    if (e.kind === 'Judging') saveSettings({ lastTab: e.tab });
    if (form && e.changed) toast(navigator.onLine ? `Saved. Tap Sync now to send your changes. ${e.supervisor} will be emailed what changed.` : 'Saved on this phone. Sync when you have signal to send your changes.', 6000);
    else if (form) toast(navigator.onLine ? `Saved. Tap Sync now to send it to ${e.supervisor}.` : `Saved on this phone. Sync when you have signal to send it to ${e.supervisor}.`, 5000);
    else if (e.editRow) toast(navigator.onLine ? 'Saved. Tap Sync now to update your Judging Record.' : 'Saved on this phone. Sync when you have signal to update your Judging Record.', 5000);
    else toast(navigator.onLine && settings().fileId ? 'Saved. Tap Sync now to add it to your Judging Record.' : 'Saved on this phone. Sync when you have signal.');
    location.hash = form ? 'training' : 'home';
  });
  $('#logDraft').addEventListener('click', () => {
    const d = Object.assign(readLogForm(), { draftId: f.dataset.draftId || uid() });
    if (!putDraft(d)) return;
    localStorage.removeItem('jl.draft.log');
    f.dataset.draftId = '';
    toast('Saved as a draft on this phone. Open it from Drafts to finish it. Nothing is sent until then.', 5000);
    location.hash = 'home';
  });
  $('#deleteDraft').addEventListener('click', () => {
    const id = f.dataset.draftId; if (!id || !confirm('Delete this draft? What you typed will be lost.')) return;
    f.dataset.draftId = ''; removeDraft(id); localStorage.removeItem('jl.draft.log');
    toast('Draft deleted.'); location.hash = drafts().length ? 'drafts' : 'home';
  });
  $('#deleteEntry').addEventListener('click', () => {
    const id = f.entryId.value; if (!id || !confirm('Delete this entry from this phone?')) return;
    saveEntries(entries().filter((x) => x.id !== id)); toast('Entry deleted.'); location.hash = 'record';
  });

  window.addEventListener('online', () => { loadGoogle(); renderHome(); });
  window.addEventListener('offline', renderHome);
  loadGoogle();
  route();
  if ('serviceWorker' in navigator) {
    // When a new version of the app has been downloaded, switch to it: straight away if the page has only
    // just opened, otherwise offer a "Reload" so nothing being typed is interrupted.
    const openedAt = Date.now();
    const hadController = !!navigator.serviceWorker.controller;
    let switched = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || switched) return;
      switched = true;
      if (Date.now() - openedAt < 15000) { location.reload(); return; }
      const t = $('#toast');
      t.innerHTML = 'A new version of the Judge Log is ready. <button class="btn small" id="reloadNow">Reload</button>';
      t.hidden = false; clearTimeout(toastTimer);
      $('#reloadNow').addEventListener('click', () => location.reload());
    });
    navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => {});
  }
});
