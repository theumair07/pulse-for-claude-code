// Mock data for previewing the widget in a normal browser (npm run dev, outside Tauri).
import type { Entry, Step } from './types';

const S = 1e3, M = 60 * S, H = 60 * M, D = 24 * H;
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
const steps = (list: [string, number | null][]): Step[] =>
  list.map(([name, ago]) => (ago == null ? { name, done: false } : { name, done: true, doneAt: iso(ago) }));
const computed = (s: Step[]) => {
  const done = s.filter(x => x.done).length, current = s.findIndex(x => !x.done);
  return { total: s.length, done, current, currentName: current >= 0 ? s[current].name : null, percent: Math.round((done / s.length) * 100), reached: done === s.length };
};

function entry(id: string, name: string, path: string, o: {
  state: 'working' | 'waiting' | 'done' | 'idle'; since: number; last?: number; reason?: string; sessions?: number; paused?: boolean;
  background?: { count: number; label: string };
  goal?: string; steps?: Step[]; now?: string; next?: string; blockers?: string[];
  file?: string; fileAgo?: number; today?: number; git?: { branch: string; uncommitted: number } | null;
}): Entry {
  const sessions: Record<string, { state: 'working' | 'waiting' | 'done' | 'idle'; lastEvent: string }> = {};
  for (let i = 0; i < (o.sessions ?? 1); i++) sessions['s' + i] = { state: o.state, lastEvent: iso(o.last ?? o.since) };
  return {
    id, name, path, paused: !!o.paused,
    status: {
      id, name, path, state: o.state, stateSince: iso(o.since), lastEvent: iso(o.last ?? o.since), reason: o.reason ?? null, sessions, background: o.background ?? null,
      progress: o.steps ? { goal: o.goal, steps: o.steps, currentTask: o.now, nextTask: o.next, blockers: o.blockers ?? [], computed: computed(o.steps) } : null,
      activity: o.file ? { lastEditedFile: o.file, lastEditedAt: iso(o.fileAgo ?? M), filesChangedToday: o.today ?? 0, level: 'active' } : null,
      git: o.git ?? null, updatedAt: iso(5 * S),
    },
  };
}

export const MOCK: Entry[] = [
  entry('northwind', 'Northwind', 'C:\\Projects\\northwind-store', {
    state: 'waiting', since: 2 * M + 14 * S, reason: 'Needs permission · Bash', goal: 'Store live',
    steps: steps([['Mockup', 3 * D], ['Design system', D], ['Product pages', null], ['Checkout', null], ['Launch', null]]),
    now: 'Product gallery', next: 'Cart drawer', file: 'src/pages/Product.tsx', fileAgo: 3 * M, today: 7, git: { branch: 'main', uncommitted: 3 },
  }),
  entry('trailmap', 'Trailmap', 'C:\\Projects\\trailmap', {
    state: 'working', since: 6 * M, last: 20 * S, sessions: 2, goal: 'Beta on the app stores',
    steps: steps([['Prototype', 9 * D], ['Offline maps', 5 * D], ['Accounts', 2 * D], ['Route sharing', null], ['Beta', null], ['Release', null]]),
    now: 'Share a route by link', next: 'Invite testers', file: 'src/share/link.ts', fileAgo: 20 * S, today: 14, git: { branch: 'feat/share', uncommitted: 9 },
  }),
  entry('docs-site', 'Docs Site', 'C:\\Projects\\docs-site', {
    state: 'working', since: 18 * M, last: 2 * M, goal: 'Docs v2 published', background: { count: 2, label: 'Write the API reference pages' },
    steps: steps([['Outline', 3 * D], ['API reference', null], ['Guides', null], ['Publish', null]]),
    now: 'API reference', next: 'Quick start guide', blockers: ['Waiting for the final endpoint list'], file: 'content/api/auth.md', fileAgo: 2 * M, today: 4, git: { branch: 'v2', uncommitted: 1 },
  }),
  entry('invoice-api', 'Invoice API', 'C:\\Projects\\invoice-api', {
    state: 'done', since: 4 * M, goal: 'Version 1.0',
    steps: steps([['Data model', 9 * D], ['Endpoints', 6 * D], ['Tests', 2 * D], ['Release', 5 * M]]),
    file: 'CHANGELOG.md', fileAgo: 3 * M, today: 11, git: { branch: 'main', uncommitted: 0 },
  }),
  entry('portfolio', 'Portfolio', 'C:\\Projects\\portfolio', { state: 'idle', since: 3 * H, file: 'src/styles/main.css', fileAgo: 2 * D }),
  entry('weather-bot', 'Weather Bot', 'C:\\Projects\\weather-bot', {
    state: 'idle', since: 6 * D, paused: true, goal: 'Bot live',
    steps: steps([['Commands', 8 * D], ['Forecast alerts', null], ['Hosting', null], ['Launch', null]]),
  }),
];
