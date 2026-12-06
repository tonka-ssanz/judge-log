/* SSANZ Judge Log — photos and files (v43).
 * Up to 3 photos, sketches or files (pictures or PDFs) on any record. Pictures are shrunk on the phone (longest side
 * 1600 px, JPEG) and kept, with any PDFs, in the phone's own storage (IndexedDB) until Sync. On Sync each one goes to
 * the JDSC helper (action "upload"), which saves it in "Photos" inside the judge's folder in Judges Documents and shares
 * it with the judge (and, for training, the supervising judge). The Judging Record gets a link to each one in its
 * "Photos & Files" column, straight after Video Link.
 * In an entry: files = [{ key, mime, caption, size }]   – still on this phone
 *                    or [{ id, url, mime, caption }]    – uploaded (key kept while the entry is on the phone). */
'use strict';

const FILES_MAX = 3;
const FILES_HEAD = 'Photos & Files';
const FILE_MAX_BYTES = 8 * 1024 * 1024;
const IMAGE_MAX_SIDE = 1600;

/* ---------- phone storage (IndexedDB: localStorage is too small for pictures) ---------- */
let fileDbOpen = null;
function fileDb() {
  if (!fileDbOpen) {
    fileDbOpen = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('This browser can\'t keep photos for the Judge Log.')); return; }
      const r = indexedDB.open('judge-log-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('blobs');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error || new Error('Photos can\'t be stored on this phone.'));
    });
  }
  return fileDbOpen;
}
function fileTx(mode, fn) {
  return fileDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction('blobs', mode);
    const req = fn(tx.objectStore('blobs'));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error || new Error('Photo storage error.'));
  }));
}
const blobPut = (key, blob) => fileTx('readwrite', (s) => s.put(blob, key));
const blobGet = (key) => fileTx('readonly', (s) => s.get(key));
const blobDel = (key) => fileTx('readwrite', (s) => s.delete(key));
const blobKeys = () => fileTx('readonly', (s) => s.getAllKeys());

/* Forget stored pictures no entry (or the unsaved form) still uses. */
async function cleanupFiles() {
  try {
    const used = new Set();
    const add = (list) => (list || []).forEach((f) => { if (f && f.key) used.add(f.key); });
    entries().forEach((e) => add(e.files));
    add((store.get('draft.log', null) || {}).files);
    (store.get('drafts', []) || []).forEach((d) => add(d.files));
    add(formFiles);
    const keys = await blobKeys();
    await Promise.all((keys || []).filter((k) => !used.has(k)).map(blobDel));
  } catch (e) { /* nothing to tidy */ }
}

/* ---------- shrinking pictures ---------- */
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, IMAGE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);   // see-through PNGs get a white background
      ctx.drawImage(img, 0, 0, w, h);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('That picture couldn\'t be made smaller.'))), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That picture couldn\'t be opened. Please choose a JPEG or PNG.')); };
    img.src = url;
  });
}

/* ---------- the form ---------- */
let formFiles = [];
let formFilesTouched = false;   // added, removed or captioned on this visit to the form
const fileIsPdf = (f) => f && f.mime === 'application/pdf';
const fileLabel = (f, i) => String((f && f.caption) || '').trim() || (fileIsPdf(f) ? 'File ' : 'Photo ') + (i + 1);

function setFormFiles(list, touched) {
  formFilesTouched = !!touched;
  formFiles = (Array.isArray(list) ? list : []).slice(0, FILES_MAX).map((f) => Object.assign({}, f));
  renderFormFiles();
}
function readFormFiles() { return formFiles.map((f) => Object.assign({}, f)); }

function renderFormFiles() {
  const box = $('#filesList'); if (!box) return;
  box.innerHTML = formFiles.map((f, i) => `<div class="file-item" data-i="${i}">
      <div class="file-thumb${fileIsPdf(f) ? ' pdf' : ''}" data-thumb="${i}">${fileIsPdf(f) ? '<span>PDF</span>' : ''}</div>
      <div class="file-body">
        <div class="file-name">${esc(fileLabel(f, i))}</div>
        <label class="small muted" for="fileCap${i}">Caption (optional)</label>
        <input id="fileCap${i}" data-cap="${i}" maxlength="60" value="${esc(f.caption || '')}" placeholder="e.g. Hide under bench, left side">
        <div class="small ${f.url ? '' : 'muted'}">${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">In your Judging Record – open</a>` : 'On this phone – uploads when you Sync'}</div>
      </div>
      <button type="button" class="file-remove" data-remove="${i}" aria-label="Remove ${esc(fileLabel(f, i))}">✕</button>
    </div>`).join('');
  const full = formFiles.length >= FILES_MAX;
  $('#filesTake').disabled = $('#filesPick').disabled = full;
  $('#filesNote').textContent = full ? `That's ${FILES_MAX} – remove one to add another.` : '';
  // Small pictures of the ones still on the phone.
  formFiles.forEach((f, i) => {
    if (fileIsPdf(f) || !f.key) return;
    blobGet(f.key).then((b) => {
      const el = box.querySelector(`[data-thumb="${i}"]`);
      if (b && el) { const u = URL.createObjectURL(b); el.style.backgroundImage = `url("${u}")`; setTimeout(() => URL.revokeObjectURL(u), 60000); }
    }).catch(() => {});
  });
}

async function addPickedFiles(list) {
  const f = logForm();
  for (const file of Array.from(list || [])) {
    if (formFiles.length >= FILES_MAX) { toast(`Up to ${FILES_MAX} photos or files per record.`); break; }
    try {
      let blob, mime;
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        if (file.size > FILE_MAX_BYTES) throw new Error('That PDF is too big (over 8 MB).');
        blob = file; mime = 'application/pdf';
      } else if (/^image\//.test(file.type) || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(file.name)) {
        blob = await shrinkImage(file); mime = 'image/jpeg';
      } else throw new Error('Only photos, pictures and PDF files can be added.');
      const key = uid() + uid();
      await blobPut(key, blob);
      formFiles.push({ key, mime, caption: '', size: blob.size });
      formFilesTouched = true;
    } catch (e) { toast(e.message, 5000); }
  }
  renderFormFiles(); saveDraft(f);
}

function wireFiles(f) {
  const take = $('#filesTakeInput'), pick = $('#filesPickInput');
  $('#filesTake').addEventListener('click', () => take.click());
  $('#filesPick').addEventListener('click', () => pick.click());
  [take, pick].forEach((inp) => inp.addEventListener('change', () => { const files = inp.files; addPickedFiles(files).then(() => { inp.value = ''; }); }));
  $('#filesList').addEventListener('input', (ev) => {
    const i = ev.target.dataset.cap; if (i == null) return;
    formFiles[+i].caption = ev.target.value; formFilesTouched = true;
    const name = ev.target.closest('.file-item').querySelector('.file-name');
    if (name) name.textContent = fileLabel(formFiles[+i], +i);
  });
  $('#filesList').addEventListener('click', (ev) => {
    const i = ev.target.dataset.remove; if (i == null) return;
    formFiles.splice(+i, 1); formFilesTouched = true; renderFormFiles(); saveDraft(f);
  });
}

/* ---------- Sync: send pictures to the JDSC helper ---------- */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('A photo couldn\'t be read on this phone.'));
    r.readAsDataURL(blob);
  });
}
/* Upload every photo or file still on the phone for entries about to sync. Returns the ids of entries that
 * aren't ready (a photo didn't upload), so they wait for the next Sync; the rest carry on. */
async function uploadPendingFiles() {
  const waiting = new Set();
  const todo = entries().filter((e) => (e.files || []).some((x) => x.key && !x.url) && (e.status !== 'synced' || e.changed));
  if (!todo.length) return { waiting, sent: 0, problem: '' };
  if (!CONFIG.apiUrl) { todo.forEach((e) => waiting.add(e.id)); return { waiting, sent: 0, problem: 'Photos can\'t be sent yet. Please tell the JDSC.' }; }
  let sent = 0, problem = '';
  for (const e of todo) {
    for (let i = 0; i < e.files.length; i++) {
      const x = e.files[i];
      if (!x.key || x.url) continue;
      try {
        const blob = await blobGet(x.key);
        if (!blob) {   // gone from the phone (e.g. browser storage cleared): drop it rather than block the record
          const list = entries(); const y = list.find((z) => z.id === e.id);
          if (y) { y.files = (y.files || []).filter((z) => z.key !== x.key); saveEntries(list); }
          problem = 'A photo was no longer on this phone, so it was left out.';
          continue;
        }
        const out = await callApi('upload', {
          file: { key: x.key, mime: x.mime, caption: x.caption || '', n: i + 1, data: await blobToBase64(blob) },
          meta: { date: e.date, level: e.level, element: e.element, kind: e.kind, supervisor: e.supervisor || '' },
        });
        const list = entries(); const y = list.find((z) => z.id === e.id);
        if (y) {
          const j = (y.files || []).findIndex((z) => z.key === x.key);
          if (j >= 0) y.files[j] = Object.assign({}, y.files[j], { id: out.file.id, url: out.file.url, mime: out.file.mime || x.mime });
          saveEntries(list);
        }
        sent++;
      } catch (err) {
        waiting.add(e.id);
        problem = 'Some photos didn\'t upload (' + err.message + '). Those records are still on this phone – tap Sync again.';
        break;
      }
    }
  }
  return { waiting, sent, problem };
}
const uploadedFiles = (list) => (list || []).filter((f) => f && f.url).slice(0, FILES_MAX)
  .map((f) => ({ id: f.id || '', url: f.url, mime: f.mime || '', caption: String(f.caption || '').trim() }));

/* The "Photos & Files" cell: one link per line (Sheets API updateCells request). No files: cleared. */
function fileCellRequest(sheetId, row, col, files) {
  const list = uploadedFiles(files);
  const range = { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: col, endColumnIndex: col + 1 };
  if (!list.length) return { updateCells: { range, rows: [{ values: [{ userEnteredValue: { stringValue: '' } }] }], fields: 'userEnteredValue,textFormatRuns' } };
  const labels = list.map(fileLabel);
  const runs = []; let at = 0;
  labels.forEach((l, i) => {
    runs.push({ startIndex: at, format: { link: { uri: list[i].url } } });
    at += l.length;
    if (i < labels.length - 1) { runs.push({ startIndex: at, format: {} }); at += 1; }
  });
  return { updateCells: { range, rows: [{ values: [{ userEnteredValue: { stringValue: labels.join('\n') }, textFormatRuns: runs }] }], fields: 'userEnteredValue,textFormatRuns' } };
}

/* Links in the Photos & Files column, read back from the Judging Record (for My record and editing). */
async function fetchFileLinks(fileId, tab) {
  const got = await api(`${fileId}?ranges=${q(tab)}!Q2:Q&fields=sheets.data.rowData.values(formattedValue,hyperlink,textFormatRuns(startIndex,format(link)))`);
  const rows = (((got.sheets || [])[0] || {}).data || [])[0];
  const out = {};
  ((rows && rows.rowData) || []).forEach((rd, i) => {
    const cell = ((rd && rd.values) || [])[0];
    if (!cell) return;
    const text = String(cell.formattedValue || '');
    const files = [];
    const runs = cell.textFormatRuns || [];
    runs.forEach((r, j) => {
      const uri = r.format && r.format.link && r.format.link.uri;
      if (!uri) return;
      const end = j + 1 < runs.length ? runs[j + 1].startIndex : text.length;
      files.push({ url: uri, label: text.slice(r.startIndex || 0, end).trim() });
    });
    if (!files.length && cell.hyperlink) files.push({ url: cell.hyperlink, label: text.trim() });
    if (files.length) {
      out[i + 2] = files.slice(0, FILES_MAX).map((x, k) => {
        const m = /\/d\/([^/?#]+)/.exec(x.url);
        const auto = /^(Photo|File) \d+$/.exec(x.label);
        return { id: m ? m[1] : '', url: x.url, mime: auto && auto[1] === 'File' ? 'application/pdf' : '', caption: auto ? '' : x.label };
      });
    }
  });
  return out;
}

/* Links for a record shown in My record or a training record. */
function filesLinksHtml(files) {
  const list = (files || []).slice(0, FILES_MAX);
  if (!list.length) return '';
  const waiting = list.filter((f) => !f.url).length;
  const links = list.map((f, i) => (f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(fileLabel(f, i))}</a>` : '')).filter(Boolean);
  return `<div class="small">${links.length ? 'Photos and files: ' + links.join(' · ') : ''}${waiting ? `${links.length ? ' · ' : ''}<span class="muted">${waiting} photo${waiting === 1 ? '' : 's'} or file${waiting === 1 ? '' : 's'} to upload</span>` : ''}</div>`;
}
