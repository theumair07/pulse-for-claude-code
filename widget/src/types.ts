// Shapes of ~/.pulse files as the Rust side passes them on (see cli/lib/status.js).
export type SessionState = 'working' | 'waiting' | 'done' | 'idle';
export type View = SessionState | 'unknown' | 'paused';

export interface Step { name: string; done: boolean; doneAt?: string }

export interface Computed {
  total: number; done: number; current: number; currentName: string | null; percent: number | null; reached: boolean;
}

export interface Progress {
  goal?: string | null;
  steps?: Step[];
  currentTask?: string | null;
  nextTask?: string | null;
  blockers?: string[];
  computed?: Computed;
  error?: string;
}

export interface Activity {
  lastEditedFile: string | null; lastEditedAt: string | null; filesChangedToday: number; level: string;
}

export interface Status {
  id: string; name: string; path: string;
  state: SessionState; stateSince: string; lastEvent: string | null; reason: string | null;
  sessions: Record<string, { state: SessionState; lastEvent: string; reason?: string }>;
  /** Agents still running in the background after the reply ended (state stays working). */
  background?: { count: number; label: string } | null;
  progress: Progress | null; activity: Activity | null; git: { branch: string; uncommitted: number } | null;
  updatedAt?: string;
}

export interface Entry { id: string; name: string; path: string; paused: boolean; addedAt?: string; status: Status | null }

export interface Settings { locked: boolean; pinned?: boolean; compact?: boolean; toastWaiting: boolean; toastDone: boolean; appearance: 'system' | 'light' | 'dark'; visible?: boolean }

export interface Wallpaper { dataUrl: string; style: string }
