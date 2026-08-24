import { collectForUrl } from '../shared/match.js';

const app = document.getElementById('app');
const toastEl = document.getElementById('toast');

const PANEL_URL = chrome.runtime.getURL('popup/popup.html#tab');

let profiles = [];
let currentTab = null;
let editing = null; // working copy of the profile being edited
let editingIsNew = false;
let draftFromStorage = false;
let draftTimer = null;
let toastTimer = null;
let keepOpen = false;
let pendingImport = null;
let searchQuery = '';
const selectedIds = new Set();

const ICONS = {
  download:
    '<path fill="currentColor" d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>',
  upload:
    '<path fill="currentColor" d="M9 16h6v-6h4l-7-7-7 7h4zm-4 2h14v2H5z"/>',
  pencil:
    '<path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>',
  trash:
    '<path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>',
  search:
    '<path fill="currentColor" d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0A4.5 4.5 0 1 1 14 9.5 4.5 4.5 0 0 1 9.5 14z"/>',
};
const svgIcon = (name, size = 13) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const CROSSHAIR =
  '<path fill="currentColor" d="M12 8c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm8.94 3c-.46-4.17-3.77-7.48-7.94-7.94V1h-2v2.06C6.83 3.52 3.52 6.83 3.06 11H1v2h2.06c.46 4.17 3.77 7.48 7.94 7.94V23h2v-2.06c4.17-.46 7.48-3.77 7.94-7.94H23v-2h-2.06zM12 19c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z"/>';

const LOCK_CLOSED =
  '<path fill="currentColor" d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/>';
const LOCK_OPEN =
  '<path fill="currentColor" d="M12 17c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm6-9h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6h1.9c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2z"/>';

const lockBtnHtml = () => `
  <button class="small lock-btn ${keepOpen ? 'active' : ''}" data-act="toggle-lock"
    title="${keepOpen
      ? 'Pinned: the toolbar icon reopens a panel window that stays up. Click to unpin.'
      : 'Pin panel: the toolbar icon will open a panel that stays open while you click on pages'}">
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">${keepOpen ? LOCK_OPEN : LOCK_CLOSED}</svg>
    ${keepOpen ? 'Pinned' : 'Pin'}
  </button>`;

async function openPanelWindow() {
  // Preferred: the worker opens/focuses it (immune to popup teardown).
  try {
    await chrome.runtime.sendMessage({ type: 'open-panel' });
    return true;
  } catch { /* worker unreachable */ }
  // Fallback: do it directly from here.
  try {
    const tabs = await chrome.tabs.query({});
    const existing = tabs.find((t) => t.url && t.url.startsWith(PANEL_URL));
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true, drawAttention: true });
      return true;
    }
    await chrome.windows.create({ url: PANEL_URL, type: 'popup', width: 460, height: 680 });
    return true;
  } catch (e) {
    console.warn('[PageInject] panel window:', e);
    return false;
  }
}

const APP_VERSION = chrome.runtime.getManifest().version;

init();

async function init() {
  if (location.hash === '#tab') document.body.classList.add('as-tab');

  try {
    const { ui } = await chrome.storage.local.get('ui');
    keepOpen = !!(ui && ui.keepOpen);
  } catch { /* ignore */ }

  // Pinned and opened as the normal popup: hand off to the stay-open panel.
  // If the handoff fails, fall through so the icon never appears "dead".
  if (keepOpen && location.hash !== '#tab') {
    if (await openPanelWindow()) {
      window.close();
      return;
    }
  }

  await reloadProfiles();
  try {
    [currentTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!currentTab) [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {
    currentTab = null;
  }

  render();
}

/* ---------------- storage ---------------- */

async function reloadProfiles() {
  const { profiles: stored } = await chrome.storage.local.get('profiles');
  profiles = Array.isArray(stored) ? stored : [];
}

function persistProfiles() {
  return chrome.storage.local.set({ profiles });
}

/* ---------------- drafts (survive popup close) ---------------- */

function scheduleDraftSave() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    if (!editing) return;
    chrome.storage.local.set({ draft: { id: editing.id, at: Date.now(), data: editing } });
    const note = document.querySelector('[data-draft-note]');
    if (note) note.textContent = 'Draft saved';
  }, 350);
}

async function loadDraft(id) {
  try {
    const { draft } = await chrome.storage.local.get('draft');
    if (draft && draft.id === id && draft.data) return draft.data;
  } catch { /* ignore */ }
  return null;
}

function clearDraft() {
  clearTimeout(draftTimer);
  return chrome.storage.local.remove('draft').catch(() => {});
}

/* ---------------- helpers ---------------- */

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));

function newProfile(prefill = {}) {
  return {
    id: uid(),
    name: '',
    enabled: true,
    patterns: [],
    entries: [],
    ...prefill,
  };
}

function patternsText(p) {
  if (typeof p.__ptext === 'string') return p.__ptext;
  return p.patterns.join('\n');
}

function parsePatterns(text) {
  return String(text || '')
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'));
}

function activeTabUrl() {
  const u = currentTab && currentTab.url;
  return u && /^(https?|file):/i.test(u) ? u : null;
}

function matchedProfileIds() {
  const url = activeTabUrl();
  if (!url) return [];
  return collectForUrl(profiles, url).matchedIds;
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 1600);
}

// Two-step destructive button: first click arms it, second confirms.
function armButton(btn, fn) {
  if (btn.dataset.armed) {
    delete btn.dataset.armed;
    fn();
    return;
  }
  btn.dataset.armed = '1';
  if (!btn.dataset.orig) btn.dataset.orig = btn.innerHTML;
  btn.textContent = 'Sure?';
  btn.classList.add('danger-solid');
  setTimeout(() => {
    if (!btn.isConnected || !btn.dataset.armed) return;
    delete btn.dataset.armed;
    btn.innerHTML = btn.dataset.orig;
    btn.classList.remove('danger-solid');
  }, 2500);
}

/* ---------------- rendering ---------------- */

function render() {
  if (editing) renderEditor();
  else renderList();
}

function switchHtml(id, checked, act) {
  return `<label class="switch"><input type="checkbox" data-act="${act}" data-id="${esc(id)}" ${checked ? 'checked' : ''}/><span class="track"></span></label>`;
}

function profileHaystack(p) {
  return [
    p.name || '',
    ...(p.patterns || []),
    ...(p.entries || []).map((e) => e.code || ''),
  ]
    .join(' ')
    .toLowerCase()
    .slice(0, 3000);
}

function applyProfileFilter() {
  const q = searchQuery.trim().toLowerCase();
  let visible = 0;
  app.querySelectorAll('#app .card').forEach((card) => {
    const hit = !q || (card.dataset.hay || '').includes(q);
    card.style.display = hit ? '' : 'none';
    if (hit) visible++;
  });
  const nores = document.getElementById('nores');
  if (nores) nores.style.display = profiles.length && !visible ? '' : 'none';
}

function renderList() {
  const url = activeTabUrl();
  const active = matchedProfileIds();
  let host = '';
  try {
    host = url ? new URL(url).hostname : '';
  } catch { /* ignore */ }

  const cards = profiles
    .map((p) => {
      const onTab = active.includes(p.id);
      const count = (p.entries || []).length;
      const pat = p.patterns && p.patterns.length ? p.patterns.join(', ') : 'No URL rules';
      const sel = selectedIds.has(p.id) ? 'checked' : '';
      return `
      <div class="card ${p.enabled === false ? 'off' : ''} ${onTab ? 'on-tab' : ''}" data-hay="${esc(profileHaystack(p))}">
        ${switchHtml(p.id, p.enabled !== false, 'toggle-profile')}
        <div class="meta">
          <div class="name-row">
            <span class="pname" data-act="edit" data-id="${esc(p.id)}" title="${esc(pat)}">${esc(p.name || 'Untitled profile')}</span>
            <span class="badge">${count} snippet${count === 1 ? '' : 's'}</span>
            ${onTab ? '<span class="tab-badge">on this tab</span>' : ''}
          </div>
          <div class="sub">${esc(pat)}</div>
        </div>
        <div class="actions">
          <input type="checkbox" class="pickbox" data-act="select-profile" data-id="${esc(p.id)}" ${sel} title="Select for bulk actions" />
          <button class="small iconbtn" data-act="card-export" data-id="${esc(p.id)}" title="Export this profile">${svgIcon('download')}</button>
          <button class="small iconbtn" data-act="edit" data-id="${esc(p.id)}" title="Edit">${svgIcon('pencil')}</button>
          <button class="small iconbtn" data-act="del" data-id="${esc(p.id)}" title="Delete">${svgIcon('trash')}</button>
        </div>
      </div>`;
    })
    .join('');

  const bulkbar =
    selectedIds.size > 0
      ? `<div class="bulkbar">
          <span class="count">${selectedIds.size} selected</span>
          <button class="small" data-act="clear-selection">Clear</button>
          <button class="small" data-act="export-selected" title="Export selected profiles">${svgIcon('download', 12)} Export</button>
          <button class="small" data-act="del-selected" title="Delete selected profiles">${svgIcon('trash', 12)} Delete</button>
        </div>`
      : '';

  app.innerHTML = `
    <div class="header">
      <img class="logo" src="../icons/icon.svg" alt="" />
      <h1>PageInject <span class="ver" title="Release version">v${APP_VERSION}</span></h1>
      <div class="btns">
        ${lockBtnHtml()}
        <button class="small iconbtn" data-act="import" title="Import profiles from a JSON file">${svgIcon('upload')}</button>
        <button class="small iconbtn" data-act="export" title="Export ALL profiles to a JSON file">${svgIcon('download')}</button>
        ${location.hash !== '#tab' ? '<button class="small" data-act="open-tab" title="Open in a full tab for more room">Open in tab</button>' : ''}
      </div>
    </div>
    <div class="scroll">
      ${
        url
          ? `<div class="strip">
              <span class="host">${esc(host)}${currentTab && currentTab.incognito ? ' <span class="inc-badge">private</span>' : ''}</span>
              <span class="match-count">${active.length} active here</span>
              <button class="small primary" data-act="new-for-site">New for this site</button>
            </div>`
          : ''
      }
      ${
        profiles.length
          ? `<div class="searchrow">
              ${svgIcon('search')}
              <input type="text" data-bind="search" placeholder="Search name, rules or code…" value="${esc(searchQuery)}" spellcheck="false" />
            </div>`
          : ''
      }
      ${cards || '<div class="empty">No profiles yet.<br>Create one to start injecting CSS / JS.</div>'}
      <div class="empty" id="nores" style="display:none">No profiles match your search.</div>
    </div>
    ${bulkbar}
    <div class="footer">
      <button data-act="pick" title="Hover elements with a highlight, click one to copy its XPath (page events are suppressed)"><svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">${CROSSHAIR}</svg>Pick XPath</button>
      <button class="primary" data-act="new-profile">+ New Profile</button>
    </div>`;

  if (searchQuery) applyProfileFilter();
}

function firstCodeLine(code) {
  const line = String(code || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('/*') && !l.startsWith('//'));
  return (line || '(empty)').slice(0, 60);
}

function entryHtml(e) {
  const isCss = e.type === 'css';
  const collapsed = e.collapsed === true;
  return `
  <div class="entry ${collapsed ? 'collapsed' : ''}" data-eid="${esc(e.id)}">
    <div class="entry-head">
      <button class="small chev" data-act="toggle-collapse" data-eid="${esc(e.id)}"
        title="${collapsed ? 'Expand' : 'Collapse'}">${collapsed ? '&#9656;' : '&#9662;'}</button>
      <select data-bind="type" data-eid="${esc(e.id)}">
        <option value="css" ${isCss ? 'selected' : ''}>CSS</option>
        <option value="js" ${!isCss ? 'selected' : ''}>JS</option>
      </select>
      ${switchHtml(e.id, e.enabled !== false, 'toggle-entry')}
      <span class="spacer"></span>
      <button class="small" data-act="del-entry" data-eid="${esc(e.id)}">Remove</button>
    </div>
    <div class="preview">${esc(firstCodeLine(e.code))}</div>
    <textarea class="code" spellcheck="false" data-bind="code" data-eid="${esc(e.id)}"
      placeholder="${isCss ? '/* CSS applied after the page loads */&#10;a { color: hotpink !important; }' : '// JS runs in the page context after load&#10;console.log(&quot;hello&quot;);'}">${esc(e.code)}</textarea>
  </div>`;
}

function renderEditor() {
  const p = editing;
  const restored = draftFromStorage;
  draftFromStorage = false;

  app.innerHTML = `
    <div class="topbar">
      <button class="small" data-act="back" title="Back (unsaved edits are kept as a draft)">&#8592;</button>
      <input type="text" data-bind="name" placeholder="Profile name" value="${esc(p.name)}" />
      ${switchHtml(p.id, p.enabled !== false, 'toggle-penabled')}
      <button class="small primary" data-act="save">Save</button>
    </div>
    <div class="scroll">
      ${restored ? '<div class="banner">Unsaved draft restored from your last session.</div>' : ''}
      <div class="sec">
        <div class="sec-head"><span class="sec-title">Applies to URLs</span></div>
        <textarea rows="4" spellcheck="false" data-bind="patterns" placeholder="example.com&#10;*.example.org&#10;https://api.example.com/v1/*&#10;https://example.com/dashboard/settings">${esc(patternsText(p))}</textarea>
        <div class="hint">
          One pattern per line. <code>domain.com</code> matches the domain and all its subdomains.
          Use <code>*</code> wildcards in paths, e.g. <code>domain.com/users/*</code>. Scheme (<code>https://</code>) is optional.
        </div>
      </div>
      <div class="sec">
        <div class="sec-head">
          <span class="sec-title">Code snippets (${(p.entries || []).length})</span>
          <button class="small" data-act="add-css">+ CSS</button>
          <button class="small" data-act="add-js">+ JS</button>
        </div>
        ${(p.entries || []).map(entryHtml).join('') || '<div class="empty">No snippets yet. Add CSS or JS above.</div>'}
      </div>
    </div>
    <div class="editor-foot">
      <span class="draft-note" data-draft-note></span>
      <span class="spacer"></span>
      <button data-act="back">Cancel</button>
      <button class="primary" data-act="save">Save Profile</button>
    </div>`;
}

/* ---------------- element picker (XPath sniper) ---------------- */

// Self-contained on purpose: it gets serialized and executed inside the page.
function pickerMain() {
  const w = window;
  if (w.__piPicker && w.__piPicker.active) {
    w.__piPicker.teardown();
    return 'off';
  }

  const root = document.documentElement || document.body;

  const overlay = document.createElement('div');
  overlay.style.cssText =
    'position:fixed;z-index:2147483647;pointer-events:none;display:none;' +
    'border:2px solid #4f8cff;background:rgba(79,140,255,.14);border-radius:2px;';
  const toast = document.createElement('div');
  toast.style.cssText =
    'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;display:none;' +
    'background:#1d212a;color:#e6e9ef;border-radius:8px;padding:8px 14px;max-width:70vw;' +
    'font:12px/1.4 system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' +
    'box-shadow:0 6px 24px rgba(0,0,0,.4);';
  root.appendChild(overlay);
  root.appendChild(toast);

  let lastTarget = null;
  let flashTimer = null;
  const listeners = [];

  function add(type, fn) {
    document.addEventListener(type, fn, true);
    listeners.push([type, fn]);
  }

  function show(el) {
    const r = el.getBoundingClientRect();
    overlay.style.left = r.left + 'px';
    overlay.style.top = r.top + 'px';
    overlay.style.width = r.width + 'px';
    overlay.style.height = r.height + 'px';
    overlay.style.display = 'block';
  }

  function onMove(e) {
    if (e.target && e.target.nodeType === 1 && e.target !== toast) {
      lastTarget = e.target;
      show(e.target);
    }
  }
  function onScroll() {
    overlay.style.display = 'none';
  }

  function computeXPath(el) {
    if (!el || el.nodeType !== 1) return '';
    const segs = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      let count = 0;
      let pos = 0;
      const p = cur.parentElement;
      if (p) for (const sib of p.children) { if (sib.tagName === cur.tagName) { count++; if (sib === cur) pos = count; } }
      segs.unshift(count > 1 ? cur.tagName.toLowerCase() + '[' + pos + ']' : cur.tagName.toLowerCase());
      cur = cur.parentElement;
    }
    return '/' + segs.join('/');
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  function flash(msg, ok) {
    toast.textContent = msg;
    toast.style.borderColor = ok ? '#3ecf8e' : '#ff5c66';
    toast.style.display = 'block';
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { toast.style.display = 'none'; }, 2400);
  }

  async function onClick(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const xp = computeXPath(lastTarget || e.target);
    const ok = await copyText(xp);
    flash((ok ? 'Copied XPath: ' : 'Picked: ') + xp, ok);
    api.teardown();
  }

  const api = {
    active: true,
    teardown() {
      api.active = false;
      listeners.forEach(([t, f]) => document.removeEventListener(t, f, true));
      document.documentElement.style.cursor = api.prevCursor;
      overlay.remove();
      toast.remove();
      w.__piPicker = null;
    },
  };

  // Swallow every interaction so the page never reacts while picking.
  ['pointerdown', 'mousedown', 'mouseup', 'dblclick', 'contextmenu'].forEach((t) =>
    add(t, (e) => { e.preventDefault(); e.stopImmediatePropagation(); })
  );
  add('click', onClick);
  add('mousemove', onMove);
  add('scroll', onScroll);
  add('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); api.teardown(); }
  });

  api.prevCursor = document.documentElement.style.cursor;
  document.documentElement.style.cursor = 'crosshair';

  w.__piPicker = api;
  return 'on';
}

async function startPick() {
  if (!currentTab || !activeTabUrl()) {
    showToast('Focus a normal web page first');
    return;
  }
  try {
    const res = await chrome.scripting.executeScript({
      target: { tabId: currentTab.id },
      func: pickerMain,
    });
    showToast(res && res[0] && res[0].result === 'off' ? 'Sniper OFF' : 'Sniper ON — hover, then click an element (Esc to cancel)');
  } catch (e) {
    const msg = e && e.message ? e.message : 'restricted page';
    const hint =
      currentTab && currentTab.incognito
        ? ' — for private windows, enable "Allow in incognito" on the extensions page'
        : '';
    showToast('Cannot pick here: ' + msg + hint);
  }
}

/* ---------------- list actions ---------------- */

async function toggleProfile(id, checked) {
  const p = profiles.find((x) => x.id === id);
  if (!p) return;
  p.enabled = checked;
  await persistProfiles();
  render();
}

function openEditor(id) {
  const src = profiles.find((x) => x.id === id);
  if (!src) return;
  editingIsNew = false;
  prepareEditingCopy(src);
}

async function prepareEditingCopy(src) {
  const draft = await loadDraft(src.id);
  editing = structuredClone(draft || src);
  draftFromStorage = !!draft;
  render();
}

function startNewProfile(prefill = {}) {
  editing = newProfile(prefill);
  editingIsNew = true;
  draftFromStorage = false;
  scheduleDraftSave();
  render();
}

function newForSite() {
  const url = activeTabUrl();
  if (!url) return;
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return;
  }
  startNewProfile({ name: host, patterns: [host] });
}

/* ---------------- import / export ---------------- */

function exportProfiles(ids) {
  const list = Array.isArray(ids) && ids.length ? profiles.filter((p) => ids.includes(p.id)) : profiles;
  if (!list.length) {
    showToast('Nothing to export yet');
    return;
  }
  const data = JSON.stringify(
    { app: 'PageInject', version: 1, exportedAt: new Date().toISOString(), profiles: list },
    null,
    2
  );
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download =
    list.length === 1
      ? `pageinject-profile-${(list[0].name || 'profile').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}.json`
      : `pageinject-profiles-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported ${list.length} profile${list.length === 1 ? '' : 's'}`);
}

function sanitizeProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    name: String(raw.name || 'Imported profile').slice(0, 120),
    enabled: raw.enabled !== false,
    patterns: Array.isArray(raw.patterns)
      ? raw.patterns.map((s) => String(s).trim()).filter(Boolean).slice(0, 50)
      : [],
    entries: Array.isArray(raw.entries)
      ? raw.entries.slice(0, 100).map((e) => ({
          id: uid(),
          type: e && e.type === 'css' ? 'css' : 'js',
          enabled: !(e && e.enabled === false),
          code: String((e && e.code) || ''),
        }))
      : [],
  };
}

function normalizeImport(parsed) {
  let arr = [];
  if (Array.isArray(parsed)) arr = parsed;
  else if (parsed && Array.isArray(parsed.profiles)) arr = parsed.profiles;

  const list = arr.map(sanitizeProfile).filter(Boolean);

  // Guarantee ids don't collide with existing profiles or each other.
  const used = new Set(profiles.map((p) => p.id));
  for (const p of list) {
    while (used.has(p.id)) p.id = uid();
    used.add(p.id);
  }
  return list;
}

function triggerImport() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      const list = normalizeImport(parsed);
      if (!list.length) {
        showToast('No valid profiles found in file');
        return;
      }
      showImportConfirm(list);
    } catch (e) {
      showToast('Invalid JSON file');
    }
  };
  inp.click();
}

function showImportConfirm(list) {
  pendingImport = list;
  const items = list
    .map(
      (p) => `<li>
        <strong>${esc(p.name)}</strong> — ${p.entries.length} snippet${p.entries.length === 1 ? '' : 's'},
        ${p.patterns.length} rule${p.patterns.length === 1 ? '' : 's'}
        <div class="imp-pats">${esc(p.patterns.join(', ') || 'no URL rules')}</div>
      </li>`
    )
    .join('');

  app.insertAdjacentHTML(
    'beforeend',
    `<div class="modal-backdrop">
      <div class="modal" role="alertdialog" aria-modal="true">
        <div class="sec-title">Confirm import</div>
        <ul class="imp-list">${items}</ul>
        <div class="warn">
          Imported snippets run their CSS/JS automatically on matching pages.
          Make sure you trust this file and have reviewed its code.
        </div>
        <div class="modal-btns">
          <button data-act="import-cancel">Cancel</button>
          <button class="primary" data-act="import-confirm" data-count="${list.length}">
            Import ${list.length} profile${list.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>`
  );
}

function closeImportConfirm() {
  const m = app.querySelector('.modal-backdrop');
  if (m) m.remove();
}

/* ---------------- editor mutations ---------------- */

function findEntry(id) {
  return (editing.entries || []).find((e) => e.id === id);
}

function bindEditorInput(el) {
  const bind = el.dataset.bind;
  if (!editing) return;

  if (bind === 'name') editing.name = el.value;
  else if (bind === 'patterns') editing.__ptext = el.value;
  else if (bind === 'code') {
    const e = findEntry(el.dataset.eid);
    if (e) e.code = el.value;
  }
  scheduleDraftSave();

  const note = document.querySelector('[data-draft-note]');
  if (note && !note.textContent) note.textContent = 'Editing…';
}

function bindEditorChange(el) {
  const bind = el.dataset.bind;
  if (!editing) return;

  if (bind === 'type') {
    const e = findEntry(el.dataset.eid);
    if (e) {
      e.type = el.value;
      scheduleDraftSave();
      render(); // update placeholder
    }
  } else if (el.dataset.act === 'toggle-entry') {
    const e = findEntry(el.dataset.id);
    if (e) {
      e.enabled = el.checked;
      scheduleDraftSave();
    }
  } else if (el.dataset.act === 'toggle-penabled') {
    editing.enabled = el.checked;
    scheduleDraftSave();
  }
}

async function saveEditing() {
  if (!editing) return;
  editing.name = String(editing.name || '').trim() || 'Untitled profile';
  editing.patterns = parsePatterns(patternsText(editing));
  delete editing.__ptext;
  editing.entries = (editing.entries || []).filter((e) => e && typeof e.code === 'string');

  const i = profiles.findIndex((x) => x.id === editing.id);
  if (i >= 0) profiles[i] = editing;
  else profiles.push(editing);

  await persistProfiles();
  await clearDraft();
  showToast('Saved');
  editing = null;
  render();
}

/* ---------------- events ---------------- */

app.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;

  switch (act) {
    case 'open-tab':
      chrome.tabs.create({ url: chrome.runtime.getURL('popup/popup.html#tab') });
      window.close();
      break;
    case 'toggle-lock': {
      keepOpen = !keepOpen;
      await chrome.storage.local.set({ ui: { keepOpen } });
      // Badge is kept in sync by the background worker (storage.onChanged).
      if (keepOpen) {
        // Turn this popup into the detached panel right away: popups always
        // close on blur, so open the stay-open window and drop the popup.
        const opened = await openPanelWindow();
        window.close();
        if (!opened) render(); // rare fallback: show normal UI
      } else {
        showToast('Unpinned');
        render();
      }
      break;
    }
    case 'new-profile':
      startNewProfile();
      break;
    case 'export':
      exportProfiles();
      break;
    case 'card-export':
      exportProfiles([el.dataset.id]);
      break;
    case 'export-selected':
      exportProfiles([...selectedIds]);
      break;
    case 'clear-selection':
      selectedIds.clear();
      renderList();
      break;
    case 'del-selected':
      armButton(el, async () => {
        profiles = profiles.filter((p) => !selectedIds.has(p.id));
        selectedIds.clear();
        await persistProfiles();
        renderList();
      });
      break;
    case 'import':
      triggerImport();
      break;
    case 'import-cancel':
      pendingImport = null;
      closeImportConfirm();
      break;
    case 'import-confirm': {
      const list = pendingImport || [];
      pendingImport = null;
      closeImportConfirm();
      if (list.length) {
        profiles.push(...list);
        await persistProfiles();
        showToast(`Imported ${list.length} profile${list.length === 1 ? '' : 's'}`);
        render();
      }
      break;
    }
    case 'pick':
      await startPick();
      break;
    case 'new-for-site':
      newForSite();
      break;
    case 'edit':
      openEditor(el.dataset.id);
      break;
    case 'del':
      armButton(el, async () => {
        profiles = profiles.filter((x) => x.id !== el.dataset.id);
        selectedIds.delete(el.dataset.id);
        await clearDraft();
        await persistProfiles();
        renderList();
      });
      break;
    case 'toggle-collapse': {
      const e = findEntry(el.dataset.eid);
      if (!e) break;
      e.collapsed = !(e.collapsed === true);
      scheduleDraftSave();
      const entryEl = el.closest('.entry');
      entryEl.classList.toggle('collapsed', e.collapsed);
      el.textContent = e.collapsed ? '\u25B8' : '\u25BE';
      el.title = e.collapsed ? 'Expand' : 'Collapse';
      break;
    }
    case 'del-entry':
      armButton(el, () => {
        editing.entries = (editing.entries || []).filter((e) => e.id !== el.dataset.eid);
        scheduleDraftSave();
        render();
      });
      break;
    case 'add-css':
    case 'add-js': {
      editing.entries = editing.entries || [];
      editing.entries.push({
        id: uid(),
        type: act === 'add-css' ? 'css' : 'js',
        enabled: true,
        code: '',
      });
      scheduleDraftSave();
      render();
      break;
    }
    case 'save':
      saveEditing();
      break;
    case 'back':
      if (draftTimer) flushDraft();
      editing = null;
      render();
      break;
  }
});

function flushDraft() {
  clearTimeout(draftTimer);
  if (!editing) return;
  chrome.storage.local.set({ draft: { id: editing.id, at: Date.now(), data: editing } }).catch(() => {});
}

app.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.dataset.bind === 'search') {
    searchQuery = el.value;
    applyProfileFilter();
    return;
  }
  if (el.tagName === 'TEXTAREA' || el.dataset.bind === 'name') bindEditorInput(el);
});

app.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.dataset.act === 'select-profile') {
    if (el.checked) selectedIds.add(el.dataset.id);
    else selectedIds.delete(el.dataset.id);
    renderList();
    return;
  }
  if (el.matches('.switch input')) {
    const act = el.dataset.act;
    if (act === 'toggle-profile') toggleProfile(el.dataset.id, el.checked);
    else bindEditorChange(el);
    return;
  }
  if (el.tagName === 'SELECT') bindEditorChange(el);
});

document.addEventListener('keydown', (ev) => {
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's' && editing) {
    ev.preventDefault();
    saveEditing();
  }
});
