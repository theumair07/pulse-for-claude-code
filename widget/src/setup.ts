// First run: connect Pulse to Claude Code. Nothing is changed until "Connect" is pressed.
import { invoke } from '@tauri-apps/api/core';
import { icon } from './icons';
import claudeLogo from './assets/claude.svg';

type State = { node: string | null; claude?: boolean; connected?: boolean; changes?: string; error?: string | null };
type Screen = 'connect' | 'working' | 'connected' | 'node' | 'error' | 'off';

const PHRASE = 'track this project in Pulse';
const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
const ITEMS = [
  ['shield', 'Back up your settings', 'A copy of settings.json is saved first'],
  ['activity', 'Add live status', '8 hooks tell Pulse when Claude works, waits or finishes'],
  ['chat', 'Let Claude update progress', '4 commands, 1 skill and 1 permission rule'],
];
const SUB: Record<Screen, string> = { connect: 'Not connected yet', working: 'Connecting', connected: 'Ready', node: 'Needs Node.js', error: 'Not connected', off: '' };

const list = (cls = '') => `<div class="su-box">${ITEMS.map(([i, b, s]) => `<div class="su-row ${cls}">${icon(i)}<span><b>${b}</b><small>${s}</small></span></div>`).join('')}</div>`;
const pair = `<div class="su-pair"><span class="logo">${icon('pulse')}</span>${icon('arrow')}<span class="logo su-claude"><img src="${claudeLogo}" alt="Claude"></span></div>`;

/** The changed lines only, without the file header. */
const changed = (diff = '') => diff.split('\n').slice(2).filter(l => /^[+-]/.test(l)).join('\n');

export function createSetup(root: HTMLElement, el: HTMLElement, sub: HTMLElement, onConnected: () => void, demo: string | null) {
  let state: State = { node: null };
  let screen: Screen = 'off';

  function show(next: Screen, message = '') {
    screen = next;
    root.classList.toggle('setting-up', next !== 'off');
    if (next === 'off') { el.innerHTML = ''; return; }
    sub.textContent = SUB[next];
    const old = !!state.node;
    el.innerHTML = {
      connect: () => `${pair}<h2>Connect to Claude Code</h2>
        <p class="su-lead">${state.claude === false ? 'Claude Code was not found on this PC. You can connect now and install it later.' : 'Pulse needs your OK before it changes anything.'}</p>
        ${list()}
        <pre class="su-pre" hidden>${esc(changed(state.changes))}</pre>
        <button class="su-link" data-su="changes" aria-expanded="false">See the exact changes</button>
        <div class="su-acts"><button class="su-btn su-main" data-su="connect">Connect</button><button class="su-btn" data-su="later">Not now</button>
        <p class="su-note">Uninstalling Pulse removes all of this.</p></div>`,
      working: () => `${pair}<h2>Connecting</h2><p class="su-lead">This takes a few seconds.</p>${list('wait')}`,
      connected: () => `<div class="su-badge">${icon('check')}</div><h2>Pulse is connected</h2><p class="su-lead">Now choose the first project to follow.</p>
        <p class="su-step">Open a new Claude Code session in your project and say:</p>
        <div class="su-say"><span>${PHRASE}</span><button data-su="copy">Copy</button></div>
        <div class="su-acts"><button class="su-btn su-main" data-su="done">Done</button></div>`,
      node: () => `<div class="su-badge warn">${icon('alert')}</div><h2>${old ? 'Node.js is too old' : 'Node.js is missing'}</h2>
        <p class="su-lead">Pulse uses it to listen to Claude Code. It is free.</p>
        <div class="su-box"><div class="su-row">${icon('download')}<span><b>Install Node.js 20 or newer</b><small>${old ? `This PC has ${esc(state.node!)}` : 'From nodejs.org, then come back here'}</small></span></div></div>
        <div class="su-acts"><button class="su-btn su-main" data-su="node">Get Node.js</button><button class="su-btn" data-su="check">Check again</button>
        <p class="su-note">Nothing has been changed yet.</p></div>`,
      error: () => `<div class="su-badge warn">${icon('alert')}</div><h2>Pulse could not connect</h2><p class="su-lead">${esc(message)}</p>
        <div class="su-acts"><button class="su-btn su-main" data-su="check">Try again</button><button class="su-btn" data-su="later">Not now</button></div>`,
    }[next]();
    el.scrollTop = 0;
  }

  async function check() {
    if (demo) { state = { node: demo === 'node' ? null : '22.0.0', claude: true, changes: '\n\n+  "hooks": {\n+    "Stop": [ … ]\n+  }' }; return show(demo as Screen); }
    try { state = await invoke<State>('setup_state'); } catch (e) { return show('error', String(e)); }
    if (!state.node || parseInt(state.node, 10) < 20) show('node');
    else if (state.error) show('error', state.error);
    else if (state.connected) show('off');
    else show('connect');
  }

  async function connect() {
    show('working');
    const pause = new Promise(r => setTimeout(r, 900)); // long enough to read what is happening
    try {
      if (!demo) state = await invoke<State>('setup_connect');
      await pause;
      show('connected');
      onConnected();
    } catch (e) { show('error', String(e)); }
  }

  el.addEventListener('click', ev => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-su]');
    if (!b) return;
    switch (b.dataset.su) {
      case 'connect': connect(); break;
      case 'check': demo = demo && 'connect'; check(); break;
      case 'later': case 'done': show('off'); onConnected(); break;
      case 'node': if (!demo) invoke('open_node_site'); break;
      case 'copy': navigator.clipboard.writeText(PHRASE).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Press Ctrl+C'; getSelection()?.selectAllChildren(b.previousElementSibling!); }); break;
      case 'changes': {
        const pre = el.querySelector<HTMLElement>('.su-pre')!;
        pre.hidden = !pre.hidden;
        el.querySelector<HTMLElement>(".su-box")!.hidden = !pre.hidden; // the lines take the place of the list
        b.textContent = pre.hidden ? 'See the exact changes' : 'Hide the changes';
        b.setAttribute('aria-expanded', String(!pre.hidden));
      }
    }
  });

  return {
    check,
    open: () => show('connect'),
    active: () => screen !== 'off',
    needed: () => !demo && !state.connected,
    /** The first project arrived while "Pulse is connected" was showing. */
    projectsArrived: () => { if (screen === 'connected') show('off'); },
  };
}
