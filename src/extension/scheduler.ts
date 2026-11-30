// Scheduled tasks, in the service worker. One Chrome alarm per schedule wakes the worker at its due time; the worker
// then starts the task the way a person would from the side panel: a new background tab, the saved text sent as the
// user's message, in the schedule's mode. A run missed because Chrome was closed or the computer slept starts once when
// the worker next starts. Ask mode still stops for a person before a submit, send, delete or upload; the finished or
// waiting run raises the usual notification. Chrome must be open for a schedule to run.
import { DEFAULT_SETTINGS, settingsStorage } from '@src/store/settings';
import { afterRun, isDue, RUN_NOW, schedulesStorage } from '@src/store/schedules';
import type { Schedule } from '@src/store/schedules';
import type { RunManager } from './run-manager';

export const ALARM_PREFIX = 'nb-sched-';
let busy: Promise<void> = Promise.resolve();

/** One alarm per enabled schedule with a due time; alarms of schedules that are gone or off are cleared. */
export async function syncAlarms(now = Date.now()): Promise<void> {
  if (!globalThis.chrome?.alarms) return;
  const schedules = await schedulesStorage.get();
  const wanted = new Map(schedules.filter(s => s.enabled && s.nextAt !== null).map(s => [ALARM_PREFIX + s.id, s.nextAt as number]));
  for (const alarm of await chrome.alarms.getAll()) {
    if (alarm.name.startsWith(ALARM_PREFIX) && !wanted.has(alarm.name)) await chrome.alarms.clear(alarm.name);
  }
  for (const [name, at] of wanted) {
    const existing = await chrome.alarms.get(name);
    if (!existing || Math.abs(existing.scheduledTime - Math.max(at, now + 1000)) > 1000)
      await chrome.alarms.create(name, { when: Math.max(at, now + 1000) });
  }
}

async function start(manager: RunManager, s: Schedule): Promise<{ ok: boolean; note: string; conversationId?: string }> {
  try {
    const settings = (await settingsStorage.get()) ?? DEFAULT_SETTINGS;
    const tab = await chrome.tabs.create({ url: s.startUrl || 'about:blank', active: false });
    if (tab.id === undefined) throw new Error('Chrome did not open a tab.');
    await manager.handle(
      { tabId: tab.id, conversationId: null, sink: () => undefined },
      {
        type: 'send',
        tabId: tab.id,
        conversationId: null,
        text: s.text,
        attachments: [],
        context: [],
        mode: s.mode,
        model: settings.defaultModel,
        reasoning: settings.reasoning,
        ...(s.startUrl ? { startUrl: s.startUrl } : {}),
      },
    );
    return { ok: true, note: `Started in a background tab (${s.mode} mode).` };
  } catch (error) {
    return { ok: false, note: String((error as Error)?.message ?? error).slice(0, 200) };
  }
}

/** Starts every schedule that is due, moving its next time on before the task starts so it can never run twice. */
export function runDue(manager: RunManager, now = Date.now(), only?: string): Promise<void> {
  busy = busy.then(async () => {
    const all = await schedulesStorage.get();
    const due = all.filter(s => (only ? s.id === only : isDue(s, now)));
    for (const s of due) {
      await schedulesStorage.set(list => list.map(x => (x.id === s.id ? (only ? { ...x } : afterRun(x, now)) : x)));
      const result = await start(manager, s);
      await schedulesStorage.set(list =>
        list.map(x =>
          x.id === s.id
            ? { ...x, lastRunAt: now, lastStatus: result.ok ? 'started' : 'failed', lastNote: result.note, runs: x.runs + 1 }
            : x,
        ),
      );
    }
    await syncAlarms();
  });
  return busy.catch(error => console.error('[schedules] run failed', error));
}

export function listenForSchedules(manager: RunManager): void {
  chrome.alarms?.onAlarm.addListener(alarm => {
    if (alarm.name.startsWith(ALARM_PREFIX)) void runDue(manager);
  });
  // The settings page changes the list; alarms follow it. "Run now" comes as a message from the settings page.
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes['nb.schedules']) void syncAlarms().catch(() => undefined);
  });
  chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
    const m = message as { type?: string; id?: string };
    if (m?.type !== RUN_NOW || sender.id !== chrome.runtime.id || typeof m.id !== 'string') return;
    runDue(manager, Date.now(), m.id).then(() => reply({ ok: true }));
    return true;
  });
  // At worker start: what came due while Chrome was closed runs once, then the alarms are set.
  void runDue(manager);
}
