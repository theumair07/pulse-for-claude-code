// Pulse widget: renders ~/.pulse/status (sent by the Rust side) as cards.
// Outside Tauri (npm run dev in a browser) it shows mock data, so the layout can be checked anywhere.
import { addDesktop } from '../dev/desktop'; // browser preview only
import '@fontsource-variable/inter';
import './styles.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow, currentMonitor, primaryMonitor } from '@tauri-apps/api/window';
import { icon } from './icons';
import { createSetup } from './setup';
import { MOCK } from './mock';
import vscodeLogo from './assets/vscode.svg';
import vscodiumLogo from './assets/vscodium.svg';
import cursorRaw from './assets/cursor.svg?raw';
import windsurfRaw from './assets/windsurf.svg?raw';
import zedLogo from './assets/zed.svg';
import claudeLogo from './assets/claude.svg';
import type { Entry, Settings, View, Wallpaper } from './types';

const IN_TAURI = '__TAURI_INTERNALS__' in window;
const S = 1e3, M = 60 * S, H = 60 * M, D = 24 * H;
const STALE = 30 * M; // working with no event for 30 min = the session probably crashed or was closed
const PAD = 80; // the blurred wallpaper reaches this far past the window edge, so the blur has no faded rim

// Editors: genuine logos. VS Code and VSCodium in their colours; Cursor and Windsurf are monochrome, so they follow the text colour.
type Editor = { id: string; name: string };
let editors: Editor[] = [];
let presets: Record<string, { goal: string; steps: string[] }> = {};
const editing = new Set<string>(); // cards showing the goal form; live updates leave them alone
const mono = (svg: string) => svg.replace(/<title>.*?<\/title>/, '').replace(/fill="#\w+"/, 'fill="currentColor"').replace('<svg ', '<svg class="ed-ico" aria-hidden="true" ');
const editorLogo = (id: string) =>
  id === 'code' ? `<img class="ed-ico" src="${vscodeLogo}" alt="">`
  : id === 'codium' ? `<img class="ed-ico" src="${vscodiumLogo}" alt="">`
  : id === 'claude' ? `<img class="ed-ico" src="${claudeLogo}" alt="">`
  : id === 'zed' ? `<img class="ed-ico" src="${zedLogo}" alt="">`
  : id === 'cursor' ? mono(cursorRaw) : id === 'windsurf' ? mono(windsurfRaw) : '';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
const call = <T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args);

const META: Record<View, { label: string; order: number }> = {
  waiting: { label: 'Waiting', order: 0 },
  working: { label: 'Working', order: 1 },
  done: { label: 'Done', order: 2 },
  idle: { label: 'Idle', order: 3 },
  unknown: { label: 'Unknown', order: 4 },
  paused: { label: 'Paused', order: 5 },
};

let entries: Entry[] = [];
let settings: Settings = { locked: false, toastWaiting: false, toastDone: false, appearance: 'system' };
const expanded = new Set<string>(JSON.parse(localStorage.getItem('pulse.expanded') || '[]'));
const lastView = new Map<string, View>();
const lastSig = new Map<string, string>();

/* ---------- helpers ---------- */

function view(e: Entry, now = Date.now()): View {
  if (e.paused) return 'paused';
  const st = e.status;
  if (!st) return 'idle';
  if (st.state === 'working' && st.lastEvent && now - Date.parse(st.lastEvent) > STALE) return 'unknown';
  return st.state;
}

function fmt(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 10) return 'now';
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h';
  return Math.floor(h / 24) + 'd';
}
const ago = (iso?: string | null) => (iso ? Date.now() - Date.parse(iso) : 0);
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
const level = (iso?: string | null) => { const a = ago(iso); return !iso ? 'stale' : a < H ? 'active' : a < 3 * D ? 'quiet' : 'stale'; };

/* ---------- scene ---------- */

document.querySelector('#app')!.innerHTML = `
<section class="pulse" id="pulse" aria-label="Pulse">
  <div class="backdrop" id="backdrop"></div>
  <div class="tint"></div>
  <div class="content">
    <header class="w-head" id="wHead">
      <div class="logo">${icon('pulse')}</div>
      <div class="w-title"><b>Pulse</b><small id="wSub"></small></div>
      <div class="w-actions">
        <button class="icon-btn" id="pinBtn" aria-label="Keep on top" title="Keep on top of other windows">${icon('pin')}</button>
        <button class="icon-btn" id="compactBtn" aria-label="Compact view" title="Compact view: one line per project">${icon('rows')}</button>
        <button class="icon-btn" id="lockBtn" aria-label="Lock position" title="Lock position">${icon('unlock')}</button>
        <button class="icon-btn" id="hideBtn" aria-label="Hide to tray" title="Hide to tray">${icon('minus')}</button>
      </div>
    </header>
    <div class="setup" id="setup"></div>
    <div class="summary">
      ${(['waiting', 'working', 'done', 'idle'] as const).map(k => `
      <div class="sum" data-k="${k}">
        <span class="sum-ic">${icon({ waiting: 'shield', working: 'activity', done: 'check', idle: 'moon' }[k])}</span>
        <b>0</b><span class="lbl">${META[k].label}</span>
      </div>`).join('')}
    </div>
    <div class="cards" id="cards"></div>
    <footer class="w-foot">
      <span class="live"><i></i>Live</span>
      <span class="status" id="status"></span>
    </footer>
  </div>
  <div class="ctx" id="ctx" role="menu"></div>
  <div class="grip" id="grip" aria-hidden="true">${icon('grip')}</div>
</section>`;

const widget = $('#pulse'), cardsEl = $('#cards'), ctx = $('#ctx');

const setup = createSetup(widget, $('#setup'), $('#wSub'), async () => {
  if (IN_TAURI) presets = await cli(['presets', '--json']).then(t => JSON.parse(t)).catch(() => ({}));
  render();
}, IN_TAURI ? null : new URLSearchParams(location.search).get('setup'));
cardsEl.addEventListener('click', ev => { if ((ev.target as HTMLElement).closest('#connectBtn')) setup.open(); });

/* ---------- cards ---------- */

function statusGlyph(v: View) {
  if (v === 'done') return `<span class="st st-done">${icon('check')}</span>`;
  if (v === 'paused') return `<span class="st st-paused">${icon('pause')}</span>`;
  if (v === 'unknown') return `<span class="st st-unknown">${icon('help')}</span>`;
  return `<span class="st st-${v}"><i class="dot"></i></span>`;
}

/** Inline form: set a goal, or start the next one once a goal is reached. */
function goalFormHTML(e: Entry) {
  const reached = !!e.status?.progress?.computed?.reached;
  const chips = Object.keys(presets).map(k => `<button type="button" class="chip" data-preset="${esc(k)}">${esc(k)}</button>`).join('');
  return `<form class="goal-form" data-id="${esc(e.id)}" autocomplete="off">
    <p class="gf-title">${reached ? 'Start the next goal' : 'Set a goal'}</p>
    <label>Goal<input name="goal" required placeholder="e.g. SEO pages live"></label>
    <label>Steps, in order<input name="steps" placeholder="e.g. Keyword research, Briefs, Writing, Publish"></label>
    ${chips ? `<div class="gf-presets"><span>Preset</span>${chips}</div>` : ''}
    <div class="gf-actions">
      <button type="button" class="btn btn-ghost" data-form="cancel">Cancel</button>
      <button type="submit" class="btn btn-primary">${reached ? 'Start goal' : 'Set goal'}</button>
    </div>
  </form>`;
}

function goalHTML(e: Entry, v: View) {
  if (editing.has(e.id)) return goalFormHTML(e);
  const pr = e.status?.progress;
  if (pr?.error) return `<div class="noprog">${icon('alert')}<span>${esc(pr.error)}</span></div>`;
  const steps = pr?.steps ?? [];
  if (!pr || (!pr.goal && !steps.length)) return `<button class="noprog noprog-btn" data-form="open">${icon('flag')}<span>No goal yet. <b>Set a goal</b></span></button>`;
  const c = pr.computed ?? { total: steps.length, done: steps.filter(s => s.done).length, current: steps.findIndex(s => !s.done), currentName: null, percent: null, reached: false };
  const segs = steps.map((s, i) => `<i class="${s.done ? 'on' : i === c.current ? 'cur' : ''}"></i>`).join('');
  const head = `<div class="goal-row">
      <span class="goal">${icon('flag')}<span>${esc(pr.goal || 'No goal name')}</span></span>
      <span class="pct">${c.percent == null ? '' : c.percent + '%'}</span>
    </div>
    ${steps.length ? `<div class="seg-bar" title="${c.done} of ${c.total} steps done">${segs}</div>` : ''}`;
  if (v === 'paused' || !steps.length) return `<div class="prog">${head}</div>`;

  const line = c.reached
    ? `<span class="reached">${icon('goal')}Goal reached</span><span class="of">${c.total} of ${c.total} steps</span>`
    : `<span class="of">Step ${c.current + 1} of ${c.total}</span><span class="sname">${esc(steps[c.current]?.name)}</span>`;
  const list = steps.map((s, i) => {
    const cls = s.done ? 'done' : i === c.current ? 'cur' : '';
    const when = s.done ? day(s.doneAt) : i === c.current ? 'now' : '';
    return `<li class="${cls}" data-step="${esc(s.name)}" data-done="${s.done}" title="${s.done ? 'Click to un-tick' : 'Click to tick'}"><span class="ck">${s.done ? icon('check') : ''}</span><span class="nm">${esc(s.name)}</span><span class="dt">${when}</span></li>`;
  }).join('');
  const blockers = pr.blockers ?? [];
  return `<div class="prog">${head}
    <div class="step-line">${line}
      <button class="steps-toggle" aria-expanded="${expanded.has(e.id)}" aria-label="Show all steps" title="All steps">${icon('chevdown')}</button>
    </div>
    <div class="checklist"><ul>${list}</ul></div>
    ${c.reached ? `<button class="next-goal-btn" data-form="open">${icon('flag')}Start the next goal</button>` : ''}
    ${c.reached ? '' : `${pr.currentTask ? `<p class="task"><span class="lead">Now</span>${esc(pr.currentTask)}</p>` : ''}
    ${pr.nextTask ? `<p class="next"><span class="lead">Next</span>${esc(pr.nextTask)}</p>` : ''}`}
    ${blockers.length ? `<p class="blocker">${icon('alert')}<span>${esc(blockers[blockers.length - 1])}</span></p>` : ''}
  </div>`;
}

/** "1 agent running" / "3 agents running" (in the background; the tooltip names the first) */
const bgText = (b: { count: number }) => `${b.count} agent${b.count === 1 ? '' : 's'}<i class="bg-word"> running</i>`;

/** Compact view: one line per project. */
function compactHTML(e: Entry, v: View) {
  const st = e.status, c = st?.progress?.computed;
  const since = v === 'paused' || v === 'unknown' || !st ? '' : st.stateSince;
  const pill = since ? `${META[v].label} · ${fmt(ago(since))}` : META[v].label;
  const tip = v === 'waiting' ? (st?.reason || 'Needs you') : v === 'working' && st?.background ? `${st.background.count} agent${st.background.count === 1 ? '' : 's'} running in the background: ${st.background.label}` : st?.progress?.goal ? `${st.progress.goal}${c?.currentName ? ' · ' + c.currentName : ''}` : e.path;
  return `<div class="row" title="${esc(tip)}">${statusGlyph(v)}
      <h3>${esc(e.name)}</h3>
      ${c && c.percent != null ? `<span class="c-bar"><i style="width:${c.percent}%"></i></span><span class="c-pct">${c.percent}%</span>` : ''}
      <span class="pill" data-since="${since}" data-label="${META[v].label}"><i class="pd"></i><span class="pt">${pill}</span></span>
    </div>`;
}

function cardHTML(e: Entry, v: View) {
  if (settings.compact && !editing.has(e.id)) return compactHTML(e, v);
  const st = e.status;
  const live = st ? Object.values(st.sessions || {}).filter(s => s.state !== 'idle').length : 0;
  let sub: string;
  if (v === 'waiting') sub = `<p class="sub sub-alert">${icon('shield')}<span>${esc(st?.reason || 'Needs you')}</span></p>`;
  else if (v === 'unknown') sub = `<p class="sub sub-muted">${icon('clock')}<span title="The session probably crashed or was closed">No event for <span data-ago="${st?.lastEvent}">${fmt(ago(st?.lastEvent))}</span></span></p>`;
  else if (v === 'working' && st?.background) sub = `<p class="sub sub-bg" title="${esc(`In the background: ${st.background.label}`)}">${icon('bot')}<span>${bgText(st.background)}</span></p>`;
  else sub = `<p class="sub path"><span>${esc(e.path)}</span>${live > 1 ? `<em class="sess">${live} sessions</em>` : ''}</p>`;

  const a = st?.activity;
  const foot = v === 'paused' || !a?.lastEditedFile ? '' : `<div class="foot">
    <span class="f-file" title="${esc(a.lastEditedFile)}">${icon('file')}<span class="fn">${esc(a.lastEditedFile.split('/').pop())}</span><span class="f-age" data-ago="${a.lastEditedAt}">${fmt(ago(a.lastEditedAt))}</span></span>
    <span class="f-today lvl-${level(a.lastEditedAt)}" title="Files changed today">${icon('pencil')}<span>${a.filesChangedToday} today</span></span>
    ${st?.git ? `<span class="f-git" title="${st.git.uncommitted} uncommitted">${icon('branch')}<span class="br">${esc(st.git.branch)}</span>${st.git.uncommitted ? `<span class="unc">+${st.git.uncommitted}</span>` : ''}</span>` : ''}
  </div>`;

  const since = v === 'paused' || v === 'unknown' || !st ? '' : st.stateSince;
  const pill = since ? `${META[v].label} · ${fmt(ago(since))}` : META[v].label;
  return `<div class="top">${statusGlyph(v)}
      <div class="ttl"><h3>${esc(e.name)}</h3>${sub}</div>
      <span class="pill" data-since="${since}" data-label="${META[v].label}"><i class="pd"></i><span class="pt">${pill}</span></span>
    </div>${goalHTML(e, v)}${foot}`;
}

const cmp = (a: Entry, b: Entry) =>
  (META[view(a)].order - META[view(b)].order) || (Date.parse(b.status?.lastEvent || '0') - Date.parse(a.status?.lastEvent || '0'));

function sortCards() {
  const els = [...cardsEl.querySelectorAll<HTMLElement>('.card:not(.leaving)')];
  const before = new Map(els.map(el => [el, el.getBoundingClientRect().top]));
  const sorted = [...entries].sort(cmp)
    .map(e => cardsEl.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(e.id)}"]`))
    .filter((x): x is HTMLElement => !!x);
  sorted.forEach(el => cardsEl.appendChild(el));
  sorted.forEach(el => {
    const dy = (before.get(el) ?? 0) - el.getBoundingClientRect().top;
    if (!dy || !before.has(el)) return;
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = 'transform .55s cubic-bezier(.2,.8,.2,1), border-color .2s, background-color .2s';
      el.style.transform = '';
    }));
  });
}

function renderSummary() {
  const c = { waiting: 0, working: 0, done: 0, idle: 0 };
  let paused = 0;
  for (const e of entries) {
    const v = view(e);
    if (v === 'paused') paused++;
    else if (v === 'unknown') c.idle++;
    else c[v]++;
  }
  for (const k of Object.keys(c) as (keyof typeof c)[]) {
    const t = $(`.sum[data-k="${k}"]`);
    $('b', t).textContent = String(c[k]);
    t.classList.toggle('hot', k === 'waiting' && c[k] > 0);
  }
  if (setup.active()) return; // the setup screen has its own line
  const parts = [`${entries.length} tracked`];
  if (c.waiting) parts.push(`${c.waiting} need${c.waiting > 1 ? '' : 's'} you`);
  else if (paused) parts.push(`${paused} paused`);
  $('#wSub').textContent = parts.join(' · ');
}

function render() {
  const now = Date.now();
  const ids = new Set(entries.map(e => e.id));
  cardsEl.querySelectorAll<HTMLElement>('.card').forEach(el => {
    if (!ids.has(el.dataset.id!) && !el.classList.contains('leaving')) { el.remove(); lastSig.delete(el.dataset.id!); }
  });
  for (const e of entries) {
    const v = view(e, now);
    const st = e.status;
    const sig = JSON.stringify([v, e.name, e.path, st?.reason, st?.background, st?.stateSince, st?.lastEvent && v === 'unknown', st?.progress,
      st?.activity?.lastEditedFile, st?.activity?.lastEditedAt, st?.activity?.filesChangedToday, st?.git,
      st ? Object.values(st.sessions || {}).filter(s => s.state !== 'idle').length : 0, !!settings.compact, editing.has(e.id)]);
    let el = cardsEl.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(e.id)}"]`);
    if (el && lastSig.get(e.id) === sig) continue;
    if (el && editing.has(e.id) && el.querySelector('.goal-form')) continue; // don't wipe what you are typing
    if (!el) {
      el = document.createElement('article');
      el.dataset.id = e.id;
      el.tabIndex = 0;
      cardsEl.appendChild(el);
    }
    const reached = !!st?.progress?.computed?.reached;
    const compact = settings.compact && !editing.has(e.id);
    el.className = `card s-${v}${expanded.has(e.id) ? ' open' : ''}${reached ? ' goal-reached' : ''}${compact ? ' compact' : ''}`;
    el.innerHTML = cardHTML(e, v);
    const prev = lastView.get(e.id);
    if (prev && prev !== v) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
    lastView.set(e.id, v);
    lastSig.set(e.id, sig);
  }
  if (entries.length) setup.projectsArrived();
  $('#empty')?.remove();
  if (!entries.length) {
    cardsEl.insertAdjacentHTML('beforeend', setup.needed() ? `<div class="empty" id="empty">${icon('activity')}<b>Not connected yet</b>
      <span>Pulse can't see your projects until you connect it to Claude Code.</span><button class="btn btn-primary" id="connectBtn">Connect</button></div>`
      : `<div class="empty" id="empty">${icon('flag')}<b>No projects yet</b>
      <span>In a project, tell Claude “track this project in Pulse”, or run <code>/track</code>.</span></div>`);
  }
  sortCards();
  renderSummary();
  if (!$('#status').classList.contains('msg')) setUpdated();
}

/* ---------- footer status ---------- */

let statusTimer = 0;
function setUpdated() {
  const last = Math.max(0, ...entries.map(e => Date.parse(e.status?.updatedAt || e.status?.lastEvent || '') || 0));
  $('#status').innerHTML = last ? `Updated <span data-ago="${new Date(last).toISOString()}">${fmt(Date.now() - last)}</span>` : 'Waiting for the first event';
}
function flashStatus(html: string, ms = 2800) {
  clearTimeout(statusTimer);
  const st = $('#status');
  st.innerHTML = html;
  st.classList.add('msg');
  statusTimer = window.setTimeout(() => { st.classList.remove('msg'); setUpdated(); }, ms);
}

function tick() {
  const now = Date.now();
  document.querySelectorAll<HTMLElement>('[data-since]').forEach(el => {
    if (!el.dataset.since) return;
    const pt = el.querySelector('.pt');
    if (pt) pt.textContent = `${el.dataset.label} · ${fmt(now - Date.parse(el.dataset.since))}`;
  });
  document.querySelectorAll<HTMLElement>('[data-ago]').forEach(el => {
    const t = Date.parse(el.dataset.ago || '');
    if (t) el.textContent = fmt(now - t);
  });
}

/* ---------- actions ---------- */

const byId = (id?: string) => entries.find(e => e.id === id);

async function openIn(e: Entry, ed: Editor) {
  flashStatus(`Opening ${esc(e.name)} in ${esc(ed.name)}…`);
  if (IN_TAURI) await call('open_in_editor', { path: e.path, editor: ed.id }).catch(err => flashStatus(esc(err), 5000));
}

async function cli(args: string[]) {
  if (!IN_TAURI) return '';
  return call<string>('pulse_cli', { args });
}

let removed: Entry | null = null;
async function stopTracking(e: Entry) {
  const el = cardsEl.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(e.id)}"]`);
  if (el) {
    el.style.height = el.offsetHeight + 'px';
    void el.offsetWidth;
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 380);
  }
  removed = e;
  entries = entries.filter(x => x !== e);
  lastSig.delete(e.id);
  renderSummary();
  flashStatus(`Stopped tracking ${esc(e.name)}. <button class="undo" id="undoBtn">Undo</button>`, 6000);
  await cli(['untrack', e.id]).catch(err => flashStatus(esc(err), 5000));
}

/** Goal items for the card menu: set / start the next goal, clear Now-Next, clear blockers. */
function goalItems(e: Entry) {
  const pr = e.status?.progress;
  const hasGoal = !!(pr && !pr.error && (pr.goal || (pr.steps ?? []).length));
  const items: string[] = [];
  if (!hasGoal) items.push(`<button role="menuitem" data-act="goal">${icon('flag')}Set a goal…</button>`);
  else if (pr?.computed?.reached) items.push(`<button role="menuitem" data-act="goal">${icon('flag')}Start the next goal…</button>`);
  if (pr?.currentTask || pr?.nextTask) items.push(`<button role="menuitem" data-act="clear-task">${icon('eraser')}Clear Now / Next</button>`);
  if ((pr?.blockers ?? []).length) items.push(`<button role="menuitem" data-act="clear-blockers">${icon('xcircle')}Clear blockers</button>`);
  return items.length ? items.join('') + '<div class="ctx-gap"></div>' : '';
}

function openGoalForm(id: string) {
  editing.add(id);
  lastSig.delete(id);
  render();
  const input = cardsEl.querySelector<HTMLInputElement>(`.card[data-id="${CSS.escape(id)}"] input[name="goal"]`);
  input?.focus();
}
function closeGoalForm(id: string) {
  editing.delete(id);
  lastSig.delete(id);
  render();
}

/** Browser preview only: change the mock data the way the CLI would change the file. */
function mockProgress(e: Entry, change: (p: NonNullable<NonNullable<Entry['status']>['progress']>) => void) {
  if (!e.status) return;
  const p = e.status.progress ?? (e.status.progress = { goal: null, steps: [], blockers: [] });
  change(p);
  const steps = p.steps ?? [];
  const done = steps.filter(s => s.done).length, current = steps.findIndex(s => !s.done);
  p.computed = { total: steps.length, done, current, currentName: current >= 0 ? steps[current].name : null, percent: steps.length ? Math.round(done / steps.length * 100) : null, reached: steps.length > 0 && done === steps.length };
  lastSig.delete(e.id);
  render();
}

function openCtx(e: Entry, x: number, y: number) {
  ctx.innerHTML = `
    <div class="ctx-head"><b>${esc(e.name)}</b><span>${esc(e.path)}</span></div>
    ${editors.map(ed => `<button role="menuitem" data-act="open" data-editor="${ed.id}">${editorLogo(ed.id)}Open in ${esc(ed.name)}</button>`).join('')}
    <button role="menuitem" data-act="folder">${icon('folder')}Open folder</button>
    <div class="ctx-gap"></div>
    ${goalItems(e)}
    <button role="menuitem" data-act="pause">${e.paused ? icon('play') + 'Resume tracking' : icon('pause') + 'Pause tracking'}</button>
    <button role="menuitem" data-act="stop" class="danger">${icon('stop')}Stop tracking</button>`;
  ctx.dataset.id = e.id;
  ctx.classList.add('open');
  const wr = widget.getBoundingClientRect();
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  ctx.style.left = clamp(x - wr.left, 8, wr.width - ctx.offsetWidth - 8) + 'px';
  ctx.style.top = clamp(y - wr.top, 8, wr.height - ctx.offsetHeight - 8) + 'px';
}
const closeCtx = () => ctx.classList.remove('open');

ctx.addEventListener('click', async ev => {
  const b = (ev.target as HTMLElement).closest<HTMLElement>('button[data-act]');
  if (!b) return;
  const e = byId(ctx.dataset.id);
  closeCtx();
  if (!e) return;
  try {
    switch (b.dataset.act) {
      case 'open': {
        const ed = editors.find(x => x.id === b.dataset.editor);
        if (ed) await openIn(e, ed);
        break;
      }
      case 'folder': flashStatus(`Opening ${esc(e.path)}`); if (IN_TAURI) await call('open_folder', { path: e.path }); break;
      case 'pause': {
        const wasPaused = e.paused;
        flashStatus(wasPaused ? `Resumed ${esc(e.name)}` : `Paused ${esc(e.name)}`);
        if (!IN_TAURI) { e.paused = !wasPaused; render(); }
        await cli([wasPaused ? 'resume' : 'pause', e.id]);
        break;
      }
      case 'stop': await stopTracking(e); break;
      case 'goal': openGoalForm(e.id); break;
      case 'clear-task':
        flashStatus(`Cleared Now / Next for ${esc(e.name)}`);
        if (IN_TAURI) await cli(['task', '--clear', '--project', e.id]);
        else mockProgress(e, p => { p.currentTask = null; p.nextTask = null; });
        break;
      case 'clear-blockers':
        flashStatus(`Cleared blockers for ${esc(e.name)}`);
        if (IN_TAURI) await cli(['blocker', '--clear', '--project', e.id]);
        else mockProgress(e, p => { p.blockers = []; });
        break;
    }
  } catch (err) { flashStatus(esc(err), 5000); }
});

/* ---------- goal form + ticking steps by clicking them ---------- */

cardsEl.addEventListener('submit', async ev => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  const id = form.dataset.id!;
  const e = byId(id);
  const goal = (form.elements.namedItem('goal') as HTMLInputElement).value.trim();
  const steps = (form.elements.namedItem('steps') as HTMLInputElement).value.split(/\s*[,;]\s*/).map(s => s.trim()).filter(Boolean);
  if (!e || !goal) return;
  const reached = !!e.status?.progress?.computed?.reached;
  editing.delete(id);
  flashStatus(`${reached ? 'Started' : 'Set'} goal for ${esc(e.name)}: ${esc(goal)}`);
  if (IN_TAURI) {
    await cli(['goal', '--new', steps.length ? `${goal}: ${steps.join(', ')}` : goal, '--project', id]).catch(err => flashStatus(esc(err), 5000));
  } else {
    mockProgress(e, p => { p.goal = goal; p.steps = steps.map(name => ({ name, done: false })); p.currentTask = null; p.nextTask = null; p.blockers = []; });
  }
  lastSig.delete(id);
  render();
});

async function toggleStep(e: Entry, name: string, done: boolean) {
  flashStatus(`${done ? 'Un-ticked' : 'Ticked'} ${esc(name)}`);
  if (IN_TAURI) await cli(['step', done ? 'undo' : 'done', name, '--project', e.id]).catch(err => flashStatus(esc(err), 5000));
  else mockProgress(e, p => { const s = (p.steps ?? []).find(x => x.name === name); if (s) { s.done = !done; s.doneAt = s.done ? new Date().toISOString() : undefined; } });
}

cardsEl.addEventListener('contextmenu', ev => {
  const card = (ev.target as HTMLElement).closest<HTMLElement>('.card');
  if (!card) return;
  ev.preventDefault();
  const e = byId(card.dataset.id);
  if (e) openCtx(e, ev.clientX, ev.clientY);
});
cardsEl.addEventListener('click', ev => {
  const card = (ev.target as HTMLElement).closest<HTMLElement>('.card');
  if (!card) return;
  const t = ev.target as HTMLElement;
  const tog = t.closest('.steps-toggle');
  const id = card.dataset.id!;
  const entry = byId(id);
  // inside the goal form: presets, cancel; everything else belongs to the form itself
  if (t.closest('.goal-form')) {
    ev.stopPropagation();
    const form = t.closest<HTMLFormElement>('.goal-form')!;
    const chip = t.closest<HTMLElement>('[data-preset]');
    if (chip) {
      const p = presets[chip.dataset.preset!];
      (form.elements.namedItem('goal') as HTMLInputElement).value = p.goal;
      (form.elements.namedItem('steps') as HTMLInputElement).value = p.steps.join(', ');
    }
    if (t.closest('[data-form="cancel"]')) closeGoalForm(id);
    return;
  }
  if (t.closest('[data-form="open"]')) { ev.stopPropagation(); openGoalForm(id); return; }
  const li = t.closest<HTMLElement>('.checklist li[data-step]');
  if (li && entry) { ev.stopPropagation(); toggleStep(entry, li.dataset.step!, li.dataset.done === 'true'); return; }
  if (tog) {
    expanded.has(id) ? expanded.delete(id) : expanded.add(id);
    localStorage.setItem('pulse.expanded', JSON.stringify([...expanded]));
    card.classList.toggle('open', expanded.has(id));
    tog.setAttribute('aria-expanded', String(expanded.has(id)));
    return;
  }
  // left-click shows the same menu as right-click: you pick the editor, nothing opens by itself
  const e = byId(id);
  if (e) { ev.stopPropagation(); openCtx(e, ev.clientX, ev.clientY); }
});
cardsEl.addEventListener('keydown', ev => {
  const card = ev.target as HTMLElement;
  const form = card.closest?.('.goal-form') as HTMLElement | null;
  if (form && ev.key === 'Escape') { ev.stopPropagation(); closeGoalForm(form.dataset.id!); return; }
  if (!card.classList.contains('card')) return;
  if (ev.key === 'Enter' || ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10')) {
    ev.preventDefault();
    const r = card.getBoundingClientRect();
    const e = byId(card.dataset.id);
    if (e) openCtx(e, r.left + 40, r.top + 30);
  }
});
$('.w-foot').addEventListener('click', async ev => {
  if ((ev.target as HTMLElement).id !== 'undoBtn' || !removed) return;
  const e = removed;
  removed = null;
  if (!IN_TAURI) { entries.push(e); render(); }
  flashStatus(`Tracking ${esc(e.name)} again`);
  await cli(['track', e.path, '--name', e.name]).catch(err => flashStatus(esc(err), 5000));
});

document.addEventListener('click', ev => { if (!(ev.target as HTMLElement).closest('#ctx')) closeCtx(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeCtx(); });
document.addEventListener('contextmenu', ev => { if (!(ev.target as HTMLElement).closest('.card')) ev.preventDefault(); });

/* ---------- window: lock, hide, drag, resize ---------- */

function applySettings(s: Settings) {
  settings = s;
  widget.classList.toggle('locked', s.locked);
  const b = $('#lockBtn');
  b.innerHTML = icon(s.locked ? 'lock' : 'unlock');
  b.classList.toggle('on', s.locked);
  b.title = s.locked ? 'Unlock position' : 'Lock position';
  const p = $('#pinBtn');
  p.classList.toggle('on', !!s.pinned);
  p.title = s.pinned ? 'Stop keeping on top' : 'Keep on top of other windows';
  p.setAttribute('aria-pressed', String(!!s.pinned));
  const cb = $('#compactBtn');
  cb.classList.toggle('on', !!s.compact);
  cb.setAttribute('aria-pressed', String(!!s.compact));
  cb.title = s.compact ? 'Full view' : 'Compact view: one line per project';
  applyTheme();
  render(); // compact on/off changes every card
}

const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = settings.appearance === 'system' ? (darkQuery.matches ? 'dark' : 'light') : settings.appearance;
  document.documentElement.dataset.theme = t;
}
darkQuery.addEventListener('change', applyTheme);

$('#lockBtn').addEventListener('click', () => {
  if (IN_TAURI) call('set_locked', { locked: !settings.locked });
  else applySettings({ ...settings, locked: !settings.locked });
});
$('#pinBtn').addEventListener('click', () => {
  if (IN_TAURI) call('set_pinned', { pinned: !settings.pinned });
  else applySettings({ ...settings, pinned: !settings.pinned });
});
$('#compactBtn').addEventListener('click', () => {
  if (IN_TAURI) call('set_compact', { compact: !settings.compact });
  else applySettings({ ...settings, compact: !settings.compact });
});
$('#hideBtn').addEventListener('click', () => { if (IN_TAURI) call('set_visible', { visible: false }); });

$('#wHead').addEventListener('mousedown', ev => {
  if (ev.button !== 0 || ev.detail > 1 || settings.locked || (ev.target as HTMLElement).closest('button') || !IN_TAURI) return;
  getCurrentWindow().startDragging();
});
$('#wHead').addEventListener('dblclick', ev => ev.preventDefault()); // a title-bar double-click would maximize
$('#grip').addEventListener('mousedown', ev => {
  if (ev.button !== 0 || settings.locked || !IN_TAURI) return;
  ev.preventDefault();
  getCurrentWindow().startResizeDragging('SouthEast');
});

/* ---------- glass: the desktop wallpaper, blurred and lined up with the window ---------- */

let wp: { w: number; h: number; style: string } | null = null;

async function loadWallpaper() {
  const data: Wallpaper | null = IN_TAURI
    ? await call<Wallpaper | null>('get_wallpaper').catch(() => null)
    : { dataUrl: '/dev/wallpaper.jpg', style: '10' };
  if (!data) return; // the solid base colour stays: never see-through
  const img = new Image();
  img.src = data.dataUrl;
  try { await img.decode(); } catch { return; }
  wp = { w: img.naturalWidth, h: img.naturalHeight, style: data.style };
  $('#backdrop').style.backgroundImage = `url("${data.dataUrl}")`;
  if (!IN_TAURI) document.body.style.backgroundImage = `url("${data.dataUrl}")`;
  await placeBackdrop();
}

let placing = 0;
async function placeBackdrop(pos?: { x: number; y: number }) {
  if (!wp) return;
  let monW: number, monH: number, winX: number, winY: number;
  if (IN_TAURI) {
    const mon = (await currentMonitor()) ?? (await primaryMonitor());
    if (!mon) return;
    const k = mon.scaleFactor;
    const p = pos ?? (await getCurrentWindow().outerPosition());
    monW = mon.size.width / k; monH = mon.size.height / k;
    winX = (p.x - mon.position.x) / k; winY = (p.y - mon.position.y) / k;
  } else {
    const r = $('.pulse').getBoundingClientRect(); // the page plays the desktop
    monW = innerWidth; monH = innerHeight; winX = r.left; winY = r.top;
  }
  let w = monW, h = monH;
  if (wp.style === '6') { const k = Math.min(monW / wp.w, monH / wp.h); w = wp.w * k; h = wp.h * k; } // Fit
  else if (wp.style !== '2') { const k = Math.max(monW / wp.w, monH / wp.h); w = wp.w * k; h = wp.h * k; } // Fill (default)
  const ox = (monW - w) / 2, oy = (monH - h) / 2;
  const bd = $('#backdrop');
  bd.style.backgroundSize = `${w}px ${h}px`;
  bd.style.backgroundPosition = `${ox - winX + PAD}px ${oy - winY + PAD}px`;
  if (!IN_TAURI) {
    document.body.style.backgroundSize = `${w}px ${h}px`;
    document.body.style.backgroundPosition = `${ox}px ${oy}px`;
  }
}

/* ---------- start ---------- */

async function start() {
  if (IN_TAURI) {
    applySettings(await call<Settings>('get_settings'));
    editors = await call<Editor[]>('get_editors').catch(() => []);
    presets = await cli(['presets', '--json']).then(t => JSON.parse(t)).catch(() => ({}));
    entries = await call<Entry[]>('get_snapshot');
    await listen<Entry[]>('snapshot', ev => { entries = ev.payload; render(); });
    await listen<Settings>('settings', ev => applySettings(ev.payload));
    const win = getCurrentWindow();
    await win.onMoved(({ payload }) => {
      cancelAnimationFrame(placing);
      placing = requestAnimationFrame(() => placeBackdrop(payload));
    });
    await win.onResized(() => placeBackdrop());
    await win.onScaleChanged(() => placeBackdrop());
  } else {
    document.documentElement.classList.add('mock');
    addDesktop();
    const q = new URLSearchParams(location.search);
    applySettings({ ...settings, appearance: (q.get('theme') as Settings['appearance']) || 'light', compact: q.get('view') === 'compact' });
    addEventListener('resize', () => placeBackdrop());
    entries = MOCK;
    editors = [{ id: 'claude', name: 'Claude' }, { id: 'code', name: 'VS Code' }, { id: 'cursor', name: 'Cursor' }, { id: 'codium', name: 'VSCodium' }];
    presets = { website: { goal: 'Website live', steps: ['Mockup', 'Design system', 'Homepage', 'Publish', 'Live'] } };
    if (!localStorage.getItem('pulse.expanded')) expanded.add('northwind');
  }
  if (IN_TAURI) await setup.check();
  else if (new URLSearchParams(location.search).has('setup')) { entries = []; await setup.check(); }
  render();
  loadWallpaper();
  setInterval(tick, 1000);
  setInterval(render, 30 * S); // staleness ("unknown") and level colours age without events
}

start();
