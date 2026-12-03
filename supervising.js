/* SSANZ Judge Log — the Supervising card (v39): SWIs, Probationaries and Mentored appointments a judge has supervised,
 * on My record (the judge's own) and on the JDSC admin page for each judge.
 *  - SWIs and Probationaries: rows in the judge's SSANZ tab with column S "Training Appointment" filled in by the system
 *    (e.g. "SWI – Jo Bloggs"). On My record they come from the phone's copy of the Judging Record.
 *  - Mentored: from the JDSC Training Records sheet (the helper sends them), as they aren't added to the mentor's record.
 * One appointment: { type, trainee, date, level, element, setBy: 'supervisor'|'trainee', hides, teams, sourced[0..5] }. */
'use strict';

const SUP_TYPES = ['All', 'SWI', 'Probationary', 'Mentored'];
const SUP_LEVELS = ['Novice', 'Intermediate', 'Advanced', 'Excellent', 'Premium'];
const supState = {};   // per card: { type, level }
const supData = {};    // per card: { appts, ordinary, admin }

/* Column S of a history row (array from column A). */
const APPT_COL = 18;
const apptOf = (r) => String((r && r[APPT_COL]) || '').trim();

/* Appointments from the phone's copy of the SSANZ tab (rows with a Training Appointment). */
function supervisedFromHistory(hist, myName) {
  return hist.filter((x) => apptOf(x.r)).map((x) => {
    const m = /^(SWI|Probationary|Mentored|Mentoring)\s*[–-]\s*(.+)$/.exec(apptOf(x.r));
    const v = rowVals(x.r);
    const n = v.hides === '' || isNaN(+v.hides) ? '' : +v.hides;
    const sourced = ['', '', '', '', '', ''];
    if (n !== '' && n <= 5) { sourced[n] = v.passes === '' ? '' : +v.passes; for (let k = 1; k < n && k <= 4; k++) sourced[k] = v['s' + k] === '' ? '' : +v['s' + k]; }
    return { type: m ? (m[1] === 'Mentoring' ? 'Mentored' : m[1]) : apptOf(x.r), trainee: m ? m[2] : '', date: isoDate(x.r[0]), dateText: x.r[0],
      level: x.r[4] || '', element: x.r[5] || '', setBy: setByMe(x.r[3], myName) ? 'supervisor' : 'trainee', hides: n, teams: v.teams === '' ? '' : +v.teams, sourced };
  });
}

/* Sourced all hides (the green cell), Sourced 0 (worked out when it's a formula or blank). */
function supNumbers(a) {
  const n = a.hides === '' || a.hides == null ? null : +a.hides;
  const teams = a.teams === '' || a.teams == null ? null : +a.teams;
  const s = (a.sourced || []).map((x) => (x === '' || x == null || isNaN(+x) ? null : +x));
  const all = n == null ? null : s[n];
  if (n == null || teams == null || !teams || all == null) return { n, teams, all: null, counts: null };
  const counts = [0, 0, 0, 0, 0, 0];
  for (let k = 1; k <= n; k++) counts[k] = s[k] || 0;
  if (n === 0) counts[0] = all; else counts[0] = Math.max(0, teams - counts.slice(1).reduce((x, y) => x + y, 0));
  return { n, teams, all, counts };
}
/* Same method as My record: average of each search's "sourced all hides" (searches with no figures aren't counted). */
function supSummary(list) {
  const nums = list.map(supNumbers);
  const counted = nums.filter((x) => x.teams);
  const rated = counted.filter((x) => x.all != null);
  const pct = rated.length ? Math.round((rated.reduce((t, x) => t + x.all / x.teams, 0) / rated.length) * 100) : null;
  return { n: list.length, teams: counted.reduce((t, x) => t + x.teams, 0), pct, rated: rated.length };
}
const pctText = (p) => (p == null ? '–' : p + '%');
const typeLabel = (t) => (t === 'Probationary' ? 'Probationary' : t);
const supLevelOf = (l) => { const t = String(l || '').trim(); return SUP_LEVELS.find((x) => t.toLowerCase().startsWith(x.toLowerCase())) || t || '–'; };

/* Hides sourced: one row for each level and number of hides set. */
function hidesSourcedHtml(list) {
  const groups = {};
  list.forEach((a) => {
    const x = supNumbers(a); if (!x.counts) return;
    const key = supLevelOf(a.level) + '|' + x.n;
    const g = groups[key] || (groups[key] = { level: supLevelOf(a.level), n: x.n, teams: 0, counts: [0, 0, 0, 0, 0, 0] });
    g.teams += x.teams; x.counts.forEach((c, i) => { g.counts[i] += c; });
  });
  const order = (l) => { const i = SUP_LEVELS.indexOf(l); return i < 0 ? 99 : i; };
  const rows = Object.values(groups).sort((a, b) => order(a.level) - order(b.level) || b.n - a.n);
  if (!rows.length) return '';
  return `<div class="sup-block"><h4>Hides sourced</h4><p class="small muted">One row for each level and number of hides set. Green = sourced all hides.</p>` +
    rows.map((g) => {
      const cells = [];
      if (g.n === 0) cells.push(['Called clear', g.counts[0], true]);
      else for (let k = g.n; k >= 0; k--) cells.push([`${k} ${hidesWord(k)}`, g.counts[k], k === g.n]);
      return `<div class="sup-group"><div class="sup-group-head"><b>${esc(g.level)} · ${g.n} ${hidesWord(g.n)} set</b><span class="small muted">${g.teams} teams</span></div>
        <div class="sup-cells">${cells.map(([label, v, all]) => `<div class="sup-cell${all ? ' all' : ''}"><b>${v}</b><span>${esc(label)}</span></div>`).join('')}</div></div>`;
    }).join('') + `</div>`;
}

/* The card. id: 'mine' (My record) or 'admin'. */
function supervisingCardHtml(id) {
  const d = supData[id];
  if (!d || !d.appts.length) return '';
  const st = supState[id] || (supState[id] = { type: 'All', level: 'All' });
  const levels = ['All'].concat(SUP_LEVELS.filter((l) => d.appts.some((a) => supLevelOf(a.level) === l)));
  if (!levels.includes(st.level)) st.level = 'All';
  const list = d.appts.filter((a) => (st.type === 'All' || a.type === st.type) && (st.level === 'All' || supLevelOf(a.level) === st.level));
  const tot = supSummary(list);
  const bySetter = (who) => supSummary(list.filter((a) => a.setBy === who));
  const sup = bySetter('supervisor'), trn = bySetter('trainee');
  const chip = (group, v, label, on) => `<button type="button" class="chipbtn" data-sup="${id}" data-sup-${group}="${esc(v)}" aria-pressed="${on}">${esc(label)}</button>`;
  let html = `<h2>Supervising</h2><div class="card sup-card">`;
  html += `<div class="chips sup-types" role="group" aria-label="Appointment type">` +
    SUP_TYPES.filter((t) => t === 'All' || d.appts.some((a) => a.type === t)).map((t) => chip('type', t, t === 'All' ? `All (${d.appts.length})` : `${t === 'Probationary' ? 'Prob.' : t} (${d.appts.filter((a) => a.type === t).length})`, st.type === t)).join('') + `</div>`;
  if (levels.length > 2) html += `<div class="chips sup-levels" role="group" aria-label="Level">` + levels.map((l) => chip('level', l, l === 'All' ? 'All levels' : l, st.level === l)).join('') + `</div>`;
  if (!list.length) return html + `<p class="muted">None for this choice.</p></div>`;
  html += `<div class="stats"><div class="stat"><b>${tot.n}</b><span>appointments</span></div><div class="stat"><b>${tot.teams}</b><span>teams judged</span></div><div class="stat"><b>${pctText(tot.pct)}</b><span>sourced all hides</span></div></div>`;
  if (d.admin && st.type === 'All') {
    html += `<table class="split-table"><thead><tr><th>Type</th><th>Appts</th><th>Teams</th><th>Sourced all</th></tr></thead><tbody>` +
      ['SWI', 'Probationary', 'Mentored'].map((t) => { const r = supSummary(list.filter((a) => a.type === t)); return r.n ? `<tr><td>${esc(typeLabel(t))}</td><td>${r.n}</td><td>${r.teams}</td><td><b>${pctText(r.pct)}</b></td></tr>` : ''; }).join('') +
      `</tbody></table>`;
  }
  const bar = (r, cls) => `<div class="sup-bar" role="img" aria-label="${pctText(r.pct)} sourced all hides"><i class="${cls}" style="width:${r.pct || 0}%"></i></div>`;
  const line = (r) => (r.n ? `${r.n} appt${r.n === 1 ? '' : 's'} · ${r.teams} teams · ${pctText(r.pct)}` : 'None');
  html += `<div class="sup-block"><h4>Who set the hides</h4>
    <div class="sup-who"><div class="sup-who-head"><span><i class="sup-key sup"></i>${d.admin ? 'Supervisor' : 'Me (supervisor)'}</span><span class="small">${line(sup)}</span></div>${bar(sup, 'sup')}</div>
    <div class="sup-who"><div class="sup-who-head"><span><i class="sup-key trn"></i>Trainee</span><span class="small">${line(trn)}</span></div>${bar(trn, 'trn')}</div>
    <p class="small muted">Bar = % of teams that sourced all hides.</p>`;
  if (d.admin && d.ordinary) {
    const o = supSummary(d.ordinary.filter((a) => st.level === 'All' || supLevelOf(a.level) === st.level));
    html += `<p class="small muted">Ordinary judging (no trainee): ${pctText(o.pct)} sourced all hides over ${o.n} search${o.n === 1 ? '' : 'es'}</p>`;
  }
  html += `</div>`;
  html += hidesSourcedHtml(list);
  if (d.admin) {
    const by = {};
    list.forEach((a) => { const k = a.trainee || '–'; (by[k] = by[k] || []).push(a); });
    html += `<div class="sup-block"><h4>By trainee</h4>` + Object.keys(by).sort().map((k) => {
      const types = {}; by[k].forEach((a) => { types[a.type] = (types[a.type] || 0) + 1; });
      const what = Object.keys(types).map((t) => `${t === 'Probationary' ? 'PJ' : t} × ${types[t]}`).join(', ');
      return `<div class="sup-row"><span>${esc(k)} <span class="muted">· ${esc(what)}</span></span><b>${pctText(supSummary(by[k]).pct)}</b></div>`;
    }).join('') + `</div>`;
  } else {
    html += `<div class="sup-block"><h4>Appointments</h4>` + list.map((a) => {
      const x = supNumbers(a);
      return `<div class="sup-appt"><div><b>${esc(a.trainee || '–')}</b> <span class="pill ${a.type === 'SWI' ? 'swi' : a.type === 'Mentored' ? 'ment' : 'pj'}">${esc(a.type === 'Probationary' ? 'PJ' : a.type)}</span>
        <div class="small muted">${esc(a.dateText || nzDate(a.date))} · ${esc(a.level)} ${esc(a.element)}</div><div class="small muted">Hides set by ${a.setBy === 'supervisor' ? 'me' : 'the trainee'}</div></div>
        <div class="sup-appt-res">${x.all != null ? `<b>${Math.round((x.all / x.teams) * 100)}%</b><span class="small muted">${x.teams} teams</span>` : `<span class="small muted">${x.teams ? x.teams + ' teams · ' : ''}no results yet</span>`}</div></div>`;
    }).join('') + `</div>`;
  }
  return html + `</div>`;
}
/* Redraw one card in place. */
function drawSupervising(id) {
  const box = document.getElementById(id === 'admin' ? 'adminSupervising' : 'recordSupervising');
  if (box) box.innerHTML = supervisingCardHtml(id);
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-sup]'); if (!b) return;
  const id = b.dataset.sup; const st = supState[id] || (supState[id] = { type: 'All', level: 'All' });
  if (b.dataset.supType) st.type = b.dataset.supType;
  if (b.dataset.supLevel) st.level = b.dataset.supLevel;
  drawSupervising(id);
});

/* My record: from the phone's copy of the SSANZ tab, plus Mentored from the helper. */
function renderMySupervising(hist, myName) {
  const me = cachedMe() || {};
  const appts = supervisedFromHistory(hist, myName).concat((me.mentored || []).map((a) => Object.assign({}, a, { dateText: nzDate(a.date) })));
  appts.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  supData.mine = { appts, admin: false };
  drawSupervising('mine');
}
/* JDSC admin page: the helper reads the judge's Judging Record. */
function adminSupervisingHtml(out) {
  const s = out.supervising;
  if (!s || s.error || !s.appointments || !s.appointments.length) {
    return s && s.error ? `<p class="small muted">Supervising figures couldn't be loaded: ${esc(s.error)}</p>` : '';
  }
  supData.admin = { appts: s.appointments.map((a) => Object.assign({}, a, { dateText: nzDate(a.date) })), ordinary: s.ordinary || [], admin: true };
  supState.admin = { type: 'All', level: 'All' };
  return `<div id="adminSupervising">${supervisingCardHtml('admin')}</div>`;
}
