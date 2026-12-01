/* SSANZ Judge Log — applying for training appointments (v37).
 * Replaces the JDSC's three Google Forms (SWI, Probationary, Mentoring). The JDSC helper decides what each trainee
 * may apply for (current stage; Mentored only if the JDSC has approved mentoring; Intermediate SWIs only for Novice
 * trainees ticked "Next-level SWIs approved"), and keeps each application as a row in the Training Applications sheet.
 * The JDSC sets the Status in the sheet; the app shows it under My training. */
'use strict';

const APP_STATUS_CLASS = { New: '', 'Asked organiser': '', 'Organiser agreed': '', 'Supervising judge agreed': '', Confirmed: 'ok',
  'Declined by organiser': 'bad', 'No suitable judges': 'bad', 'Unable to accommodate': 'bad', 'Not required': 'bad', Withdrawn: 'bad' };
const APP_OPEN = (s) => ['Declined by organiser', 'No suitable judges', 'Unable to accommodate', 'Not required', 'Withdrawn'].indexOf(s) < 0;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

async function loadApplyOptions(force) {
  const hit = store.get('applyOpts', null);
  if (hit && !force && Date.now() - (hit.at || 0) < 60000) return hit;
  const out = await callApi('applyOptions');
  const opts = Object.assign(out, { at: Date.now() });
  store.set('applyOpts', opts);
  return opts;
}
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function trialDays(t) {
  const out = []; const end = new Date(t.end + 'T12:00:00');
  for (let d = new Date(t.start + 'T12:00:00'); d <= end && out.length < 5; d.setDate(d.getDate() + 1)) {
    out.push(`${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`);
  }
  return out;
}
function trialDatesText(t) {
  const [y1, m1, d1] = t.start.split('-'); const [y2, m2, d2] = t.end.split('-');
  if (t.start === t.end) return `${+d1} ${MONTHS_SHORT[m1 - 1]} ${y1}`;
  return m1 === m2 ? `${+d1}–${+d2} ${MONTHS_SHORT[m1 - 1]} ${y1}` : `${+d1} ${MONTHS_SHORT[m1 - 1]} – ${+d2} ${MONTHS_SHORT[m2 - 1]} ${y2}`;
}
const checkChips = (name, options, checked = [], disabled = []) => `<div class="chips">${options.map((o, i) => {
  const id = `ap-${name}-${i}`;
  return `<input type="checkbox" name="${esc(name)}" id="${id}" value="${esc(o.value ?? o)}"${checked.indexOf(o.value ?? o) >= 0 ? ' checked' : ''}${disabled.indexOf(o.value ?? o) >= 0 ? ' disabled' : ''}><label for="${id}">${esc(o.label ?? o)}</label>`;
}).join('')}</div>`;
const radioChips = (name, options, value) => `<div class="chips">${options.map((o, i) =>
  `<input type="radio" name="${esc(name)}" id="ap-${name}-${i}" value="${esc(o)}"${o === value ? ' checked' : ''}><label for="ap-${name}-${i}">${esc(o)}</label>`).join('')}</div>`;
const checkedValues = (f, name) => $$(`input[name="${name}"]:checked`, f).map((i) => i.value);

async function renderApply() {
  const box = $('#applyBody');
  if (!CONFIG.apiUrl) { box.innerHTML = '<div class="card"><p>Applications aren\'t switched on yet. Please tell the JDSC.</p></div>'; return; }
  if (!navigator.onLine) { box.innerHTML = '<div class="status warn"><span class="grow">Applying needs signal. Try again when you\'re back online.</span></div>'; return; }
  if (!tokenReady()) { signInPrompt(box, 'Sign in with Google so the JDSC knows who is applying.', renderApply); return; }
  box.innerHTML = '<p class="muted">Loading…</p>';
  let o;
  try { o = await loadApplyOptions(true); } catch (e) { box.innerHTML = `<div class="status warn"><span class="grow">${esc(e.message)}</span></div>`; return; }
  if (!o.types || !o.types.length) {
    box.innerHTML = `<div class="card"><p>${o.trainingLevel ? 'There\'s nothing for you to apply for at your current stage. If you think that\'s wrong, contact the JDSC.' : `Training applications are for judges currently training for a level. The JDSC records show you as <b>${esc(levelName(o.level))}</b>.`}</p></div>`;
    return;
  }
  const tl = o.trainingLevel;
  const saved = (o.titled || {})[tl] || '';
  const typeOpts = o.types.map((t) => ({ value: t.key, label: t.label }));
  const first = o.types[0];
  let html = `<form id="applyForm" autocomplete="off">
    <div class="card"><b>${esc(o.name)}</b><div class="small muted">${esc(levelName(o.level))} · ${esc(o.email)}</div>
      <label class="f" for="apPhone">Phone</label><input type="tel" id="apPhone" name="phone" value="${esc(o.phone || '')}"></div>
    <label class="f">What are you applying for?<span class="hint">${o.types.some((t) => t.multi) && o.types.length > 1 ? 'Tick one or both' : 'Tick one'}</span></label>
    ${checkChips('types', typeOpts, o.types.length === 1 ? [first.key] : [])}
    <p class="small muted" id="apTypeNote">${o.types.find((t) => t.key === 'Mentored') ? 'The JDSC has approved you for mentoring, so you can apply for Probationary, Mentored or both.' : ''}</p>
    <label class="f" for="apTrial">Trial</label>
    <select id="apTrial" name="trial"><option value="">Choose a trial</option>${(o.trials || []).map((t, i) =>
      `<option value="${i}">${esc(t.host)} · ${esc(trialDatesText(t))}${t.venue ? ' · ' + esc(t.venue) : ''}</option>`).join('')}<option value="other">Not in the list</option></select>
    <div id="apOther" hidden>
      <label class="f" for="apHost">Organisation running the trial</label><input type="text" id="apHost" name="host">
      <label class="f" for="apDates">Trial date or dates</label><input type="text" id="apDates" name="dates" placeholder="17–18 April 2027">
    </div>
    <div id="apDaysBox" hidden><label class="f">Days you're available</label><div id="apDays"></div></div>
    <label class="f">Elements still needed<span class="hint" id="apElHint">Pre-ticked from your record</span></label>
    <div id="apEls"></div>
    <label class="f">Have you titled a dog at ${esc(tl)}?${saved ? `<span class="hint">Saved from your last application</span>` : ''}</label>
    ${radioChips('titled', ['Yes', 'No'], saved)}
    <label class="f">Happy to steward for additional learning if it can't be arranged?</label>
    ${radioChips('steward', ['Yes', 'No'], '')}
    <label class="f">Trialling dogs at this trial?<span class="hint">Tick all that apply</span></label>
    ${checkChips('dogs', ['No'].concat(o.dogLevels || []), [])}
    <label class="f" for="apNotes">Anything else</label>
    <textarea id="apNotes" name="notes" data-voice></textarea>
    <p class="small status bad" id="apError" hidden></p>
    <div class="actions"><button class="btn block" type="submit" id="apSend">Send application</button></div>
  </form>`;
  box.innerHTML = html;
  const f = $('#applyForm');
  addVoice(f);

  const drawElements = () => {
    const keys = checkedValues(f, 'types');
    const types = o.types.filter((t) => keys.indexOf(t.key) >= 0);
    const t = types[0] || first;
    const prev = $('#apEls').dataset.drawn === t.key ? checkedValues(f, 'els') : null;
    const disabled = t.only ? o.elements.filter((el) => t.only.indexOf(el) < 0) : [];
    $('#apEls').innerHTML = checkChips('els', o.elements, prev || t.needed.filter((el) => disabled.indexOf(el) < 0), disabled);
    $('#apEls').dataset.drawn = t.key;
    $('#apElHint').textContent = t.only ? 'One of each at Intermediate. Elements already done or applied for are greyed out.' : 'Pre-ticked from your record';
    const note = t.note || (o.types.find((x) => x.key === 'Mentored') ? 'The JDSC has approved you for mentoring, so you can apply for Probationary, Mentored or both.' : '');
    $('#apTypeNote').textContent = note;
  };
  drawElements();
  f.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.name === 'types' && el.checked) {
      // SWI and Intermediate SWI are one or the other; Probationary and Mentored can go together.
      const t = o.types.find((x) => x.key === el.value);
      if (!t.multi) $$('input[name=types]', f).forEach((i) => { if (i !== el) i.checked = false; });
      else $$('input[name=types]', f).forEach((i) => { const x = o.types.find((y) => y.key === i.value); if (!x.multi) i.checked = false; });
    }
    if (el.name === 'types') drawElements();
    if (el.name === 'dogs' && el.checked) {
      if (el.value === 'No') $$('input[name=dogs]', f).forEach((i) => { if (i !== el) i.checked = false; });
      else { const no = $('input[name=dogs][value="No"]', f); if (no) no.checked = false; }
    }
    if (el.id === 'apTrial') {
      const other = el.value === 'other';
      $('#apOther').hidden = !other;
      const t = !other && el.value !== '' ? o.trials[+el.value] : null;
      $('#apDaysBox').hidden = !(t || other);
      $('#apDays').innerHTML = t ? checkChips('days', trialDays(t), trialDays(t).length === 1 ? trialDays(t) : [])
        : '<input type="text" name="daysText" placeholder="Saturday only">';
    }
    $('#apError').hidden = true;
  });
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = (m) => { const e = $('#apError'); e.textContent = m; e.hidden = false; e.scrollIntoView({ block: 'center' }); };
    const trialVal = f.trial.value;
    const t = trialVal !== '' && trialVal !== 'other' ? o.trials[+trialVal] : null;
    const application = {
      types: checkedValues(f, 'types'), phone: f.phone.value.trim(),
      host: t ? t.host : (f.host ? f.host.value.trim() : ''), dates: t ? trialDatesText(t) : (f.dates ? f.dates.value.trim() : ''),
      days: t ? checkedValues(f, 'days').join(', ') : (f.daysText ? f.daysText.value.trim() : ''),
      elements: checkedValues(f, 'els'), titled: chipValue(f, 'titled'), steward: chipValue(f, 'steward'),
      dogs: checkedValues(f, 'dogs'), notes: f.notes.value.trim(),
    };
    if (!application.types.length) return err('Choose what you\'re applying for.');
    if (!application.host) return err(trialVal === 'other' ? 'Type the organisation running the trial.' : 'Choose the trial.');
    if (t && trialDays(t).length > 1 && !application.days) return err('Tick the days you\'re available.');
    if (!application.elements.length) return err('Tick at least one element.');
    if (!application.titled) return err(`Say whether you've titled a dog at ${tl}.`);
    if (!application.steward) return err('Say whether you\'re happy to steward if it can\'t be arranged.');
    if (!application.dogs.length) return err('Say whether you\'re trialling dogs at this trial (tick No if not).');
    const btn = $('#apSend'); btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const out = await callApi('applySubmit', { application });
      store.set('applyOpts', Object.assign(out.applyOptions, { at: Date.now() }));
      box.innerHTML = `<div class="status ok"><span class="grow"><b>Application sent.</b> A copy is on its way to your email ${esc(o.email)}. The JDSC will liaise with the organiser and potential supervising judges. <b>NOTE</b> – this can take time.</span></div>
        ${applicationsHtml(out.applyOptions.applications, out.application.id)}
        <div class="actions"><button class="btn block" type="button" data-apply-again>Apply for another</button><a class="btn ghost block" href="#training">My training</a></div>`;
      window.scrollTo(0, 0);
    } catch (e) { btn.disabled = false; btn.textContent = 'Send application'; err(e.message); }
  });
}

function applicationRow(a, highlight) {
  const open = APP_OPEN(a.status);
  const withdraw = open && a.status !== 'Confirmed' ? `<button class="btn small ghost" data-app-withdraw="${esc(a.id)}">Withdraw</button>` : '';
  return `<div class="entry${a.id === highlight ? ' fresh' : ''}"><div class="top"><span>${esc(a.type)}: ${esc(a.level)}</span><span>${esc(a.dates || '')}</span></div>
    <div class="meta">${esc(a.host)}${a.days ? ' · ' + esc(a.days) : ''} · ${esc(a.elements)}</div>
    ${a.statusNote ? `<div class="small muted" style="margin-top:4px">${esc(a.statusNote).replace(/\n/g, '<br>')}</div>` : ''}
    <div class="row-actions"><span class="pill ${APP_STATUS_CLASS[a.status] || ''}">${esc(a.status)}</span>${withdraw}</div></div>`;
}
function applicationsHtml(list, highlight) {
  if (!list || !list.length) return '';
  const open = list.filter((a) => APP_OPEN(a.status));
  const closed = list.filter((a) => !APP_OPEN(a.status));
  return `<h2>My applications</h2>` +
    (open.length ? `<div class="card">${open.map((a) => applicationRow(a, highlight)).join('')}</div>` : '') +
    (closed.length ? `<details class="card"><summary class="small">Closed (${closed.length})</summary>${closed.map((a) => applicationRow(a, highlight)).join('')}</details>` : '') +
    `<p class="small muted">The JDSC updates these as they hear from organisers and supervising judges. Once confirmed, the appointment also shows under My approved appointments.</p>`;
}
/* Home: show the Apply tile only to trainees with something left to apply for (what the helper last said;
 * refreshed quietly when signed in). Until we know, it's shown. */
let applyTileChecked = 0;
function updateApplyTile(notTrainee) {
  const tile = $('#applyTile'); if (!tile) return;
  const o = store.get('applyOpts', null);
  tile.hidden = notTrainee || !!(o && o.types && !o.types.length);
  if (notTrainee || !CONFIG.apiUrl || !navigator.onLine || !tokenReady() || Date.now() - applyTileChecked < 60000) return;
  applyTileChecked = Date.now();
  loadApplyOptions().then((x) => { tile.hidden = !(x.types && x.types.length); }).catch(() => {});
}
/* My training: the Apply button and the trainee's applications (loaded quietly when signed in). */
async function fillMyApplications() {
  const slot = $('#myApps'); if (!slot) return;
  const draw = (o) => { slot.innerHTML = (o && o.types && o.types.length ? `<div class="actions"><a class="btn block" href="#apply/new">Apply for training</a></div>` : '') + applicationsHtml(o && o.applications); };
  draw(store.get('applyOpts', null));
  if (!CONFIG.apiUrl || !navigator.onLine || !tokenReady()) return;
  try { draw(await loadApplyOptions()); } catch (e) { /* keep what we had */ }
}
document.addEventListener('click', async (ev) => {
  if (ev.target.closest('[data-apply-again]')) { renderApply(); return; }
  const b = ev.target.closest('[data-app-withdraw]'); if (!b) return;
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to withdraw'; return; }
  b.disabled = true; b.textContent = 'Withdrawing…';
  try {
    const out = await callApi('applyWithdraw', { id: b.dataset.appWithdraw });
    store.set('applyOpts', Object.assign(out.applyOptions, { at: Date.now() }));
    toast('Application withdrawn. The JDSC will see it in tomorrow\'s summary.');
    if (!$('[data-view=training]').hidden) fillMyApplications(); else renderApply();
  } catch (e) { b.disabled = false; b.textContent = 'Withdraw'; delete b.dataset.sure; toast(e.message, 6000); }
});
