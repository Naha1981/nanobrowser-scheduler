// Scheduled tasks: a saved task the extension starts on its own, once or on a repeat. Added by NahaLabs on top of
// Naha-browser. Stored in chrome.storage.local; the worker's alarms (src/extension/scheduler.ts) start them. The times
// are the computer's local time. Nothing here runs a task; it only says when the next run is due.
import { createStorage } from './storage';
import { isStartUrl } from './shortcuts';
import type { PermissionMode } from './types';

export type Repeat =
  | { kind: 'once'; at: number }
  | { kind: 'interval'; everyMinutes: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  | { kind: 'weekly'; time: string; days: number[] };

export interface Schedule {
  id: string;
  name: string;
  /** The task, sent as the user's message each run. */
  text: string;
  startUrl?: string;
  /** Ask (the default) still stops for the user before a submit, send or delete. */
  mode: PermissionMode;
  repeat: Repeat;
  enabled: boolean;
  /** When it is due next, in ms; null when it will not run again (a finished once, or disabled). */
  nextAt: number | null;
  createdAt: number;
  lastRunAt?: number;
  lastStatus?: 'started' | 'failed';
  lastNote?: string;
  lastConversationId?: string;
  runs: number;
}

/** The settings page asks the worker to run one now with this message. */
export const RUN_NOW = 'nb.schedule.run-now';
export const MIN_INTERVAL_MINUTES = 5;
export const MAX_SCHEDULES = 30;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const schedulesStorage = createStorage<Schedule[]>('nb.schedules', [], {
  merge: raw => (Array.isArray(raw) ? (raw as Schedule[]) : []),
});

/** Why a schedule cannot be saved (an English sentence), or null. */
export function checkSchedule(s: Pick<Schedule, 'name' | 'text' | 'startUrl' | 'repeat'>, now = Date.now()): string | null {
  if (!s.name.trim()) return 'Give the task a name.';
  if (!s.text.trim()) return 'Say what the task should do.';
  if (s.text.length > 8000) return 'Keep the task under 8,000 characters.';
  if (s.startUrl && !isStartUrl(s.startUrl)) return 'The start page must be a web address starting with http:// or https://.';
  const r = s.repeat;
  if (r.kind === 'interval' && !(Number.isFinite(r.everyMinutes) && r.everyMinutes >= MIN_INTERVAL_MINUTES && r.everyMinutes <= 10080))
    return `Repeat every ${MIN_INTERVAL_MINUTES} minutes to 7 days.`;
  if ((r.kind === 'daily' || r.kind === 'weekdays' || r.kind === 'weekly') && !TIME.test(r.time)) return 'Use a time like 08:30.';
  if (r.kind === 'weekly' && (!r.days.length || r.days.some(d => !Number.isInteger(d) || d < 0 || d > 6))) return 'Pick at least one day.';
  if (r.kind === 'once' && !(r.at > now)) return 'Pick a time that is still ahead.';
  return null;
}

const atTime = (base: number, time: string): number => {
  const [h, m] = time.split(':').map(Number);
  const d = new Date(base);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};

/** The first run due strictly after `from`, or null when there is none. `anchor` starts an interval. */
export function nextRunAfter(repeat: Repeat, from: number, anchor = from): number | null {
  switch (repeat.kind) {
    case 'once':
      return repeat.at > from ? repeat.at : null;
    case 'interval': {
      const step = Math.max(MIN_INTERVAL_MINUTES, repeat.everyMinutes) * 60_000;
      if (anchor > from) return anchor;
      return anchor + (Math.floor((from - anchor) / step) + 1) * step;
    }
    default: {
      const days = repeat.kind === 'daily' ? [0, 1, 2, 3, 4, 5, 6] : repeat.kind === 'weekdays' ? [1, 2, 3, 4, 5] : repeat.days;
      for (let i = 0; i <= 7; i++) {
        const day = new Date(from);
        day.setDate(day.getDate() + i);
        if (!days.includes(day.getDay())) continue;
        const at = atTime(day.getTime(), repeat.time);
        if (at > from) return at;
      }
      return null;
    }
  }
}

/** The schedule after a run (or a missed one) was taken at `now`: its next due time moves on; a once ends. */
export function afterRun(s: Schedule, now: number): Schedule {
  const nextAt = s.enabled ? nextRunAfter(s.repeat, now, s.createdAt) : null;
  return { ...s, nextAt, enabled: s.repeat.kind === 'once' ? false : s.enabled };
}

/** Due now: enabled, with a due time that has come. */
export const isDue = (s: Schedule, now: number): boolean => s.enabled && s.nextAt !== null && s.nextAt <= now;

export function describeRepeat(r: Repeat): string {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  switch (r.kind) {
    case 'once':
      return `Once, ${new Date(r.at).toLocaleString()}`;
    case 'interval':
      return r.everyMinutes % 60 === 0 ? `Every ${r.everyMinutes / 60} h` : `Every ${r.everyMinutes} min`;
    case 'daily':
      return `Every day at ${r.time}`;
    case 'weekdays':
      return `Weekdays at ${r.time}`;
    case 'weekly':
      return `${[...r.days].sort().map(d => days[d]).join(', ')} at ${r.time}`;
  }
}

export function newSchedule(
  draft: Pick<Schedule, 'name' | 'text' | 'startUrl' | 'mode' | 'repeat'>,
  now = Date.now(),
): Schedule {
  const id = `s${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    name: draft.name.trim().slice(0, 60),
    text: draft.text.trim(),
    startUrl: draft.startUrl?.trim() || undefined,
    mode: draft.mode,
    repeat: draft.repeat,
    enabled: true,
    createdAt: now,
    nextAt: nextRunAfter(draft.repeat, now, now + (draft.repeat.kind === 'interval' ? draft.repeat.everyMinutes * 60_000 : 0)),
    runs: 0,
  };
}
