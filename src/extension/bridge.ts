// The control bridge's worker side: Naha-browser stays alert for jobs from Instinct and runs them in this Chrome.
//
// It asks the queue for a job every few seconds while Chrome is open (an alarm keeps it looking across sleep, restarts
// and dropped networks, and a job queued while it was away is waiting when it comes back). A job with an `action` is a
// tab step done directly: open, switch, close, read. Any other job goes through the extension's own agent, which needs a
// model in Settings. Ask mode is the default and is kept: before anything spends, sends, deletes or changes an account
// the run stops on a card and waits for the person's yes, in the popup or in the side panel.
//
// Only the instruction, the answer and one screenshot travel over the queue. Nothing about accounts, cookies or
// passwords leaves this computer.
import { DEFAULT_SETTINGS, settingsStorage } from '@src/store/settings';
import type { PanelEvent, OpenPrompt } from '@src/ui/protocol';
import type { PanelCommand } from '@src/ui/protocol';
import {
  BRIDGE_ALARM,
  BRIDGE_ANSWER,
  BRIDGE_WAKE,
  bridgeLine,
  bridgeStatusStorage,
  bridgeStorage,
  bridgeUrl,
} from '@src/store/bridge';
import type { BridgePending, BridgeSettings, BridgeStatus } from '@src/store/bridge';
import { notifyNeeds } from './notify';
import type { RunManager } from './run-manager';

const POLL_TIMEOUT_MS = 20_000;
const JOB_TIMEOUT_MS = 10 * 60 * 1000;
const LOAD_TIMEOUT_MS = 25_000;

interface JobAction {
  kind: 'open' | 'read' | 'close' | 'switch';
  url?: string;
  read?: boolean;
}

interface Job {
  id: string;
  instruction: string;
  startUrl?: string | null;
  action?: JobAction | JobAction[] | null;
  mode?: 'ask' | 'auto';
  label?: string | null;
}

let polling = false;
let busy: Promise<void> | null = null;
let nextTimer: ReturnType<typeof setTimeout> | null = null;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function setStatus(patch: Partial<BridgeStatus>): Promise<BridgeStatus> {
  const previous = await bridgeStatusStorage.get();
  const next: BridgeStatus = { ...previous, ...patch, updatedAt: new Date().toISOString() };
  await bridgeStatusStorage.set(next);
  void badge(next);
  return next;
}

/** The toolbar badge: on and waiting, working, needs the person, or off. */
async function badge(status: BridgeStatus): Promise<void> {
  if (!globalThis.chrome?.action) return;
  const text =
    status.state === 'working' ? '···' : status.state === 'needs_approval' ? '!' : status.state === 'off' ? '' : 'on';
  const colour = status.state === 'needs_approval' ? '#b45309' : status.state === 'working' ? '#1d4ed8' : status.state === 'off' ? '#6b7280' : '#15803d';
  await chrome.action.setBadgeText({ text }).catch(() => undefined);
  await chrome.action.setBadgeBackgroundColor({ color: colour }).catch(() => undefined);
  const title =
    status.state === 'off'
      ? 'Naha-browser: not listening'
      : `${bridgeLine(status)}${status.lastJob ? ` · last: ${status.lastJob.status}` : ''}`;
  await chrome.action.setTitle({ title: title.slice(0, 200) }).catch(() => undefined);
}

async function call(settings: BridgeSettings, path: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
  try {
    return await fetch(bridgeUrl(settings, path), {
      ...init,
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${settings.key}`,
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Asks the queue once. Called on the alarm, on a wake from the popup, and by the loop after each ask. */
export async function pollOnce(manager: RunManager): Promise<void> {
  if (busy) return busy;
  busy = (async () => {
    const settings = await bridgeStorage.get();
    if (!settings.enabled || !settings.key.trim() || !settings.workerUrl.trim()) {
      await setStatus({ state: 'off', nextPollAt: undefined, currentJob: undefined });
      await chrome.alarms?.clear(BRIDGE_ALARM).catch(() => undefined);
      return;
    }
    const current = await bridgeStatusStorage.get();
    if (current.state === 'working' || current.state === 'needs_approval') return;
    await setStatus({ state: current.lastPollAt ? 'idle' : 'connecting', nextPollAt: undefined });
    try {
      const response = await call(settings, `/jobs/next?device=${encodeURIComponent(settings.deviceName || 'naha-browser')}`);
      if (response.status === 204) {
        await setStatus({ state: 'idle', lastPollAt: new Date().toISOString(), lastError: undefined });
        return;
      }
      if (response.status === 401) {
        await setStatus({ state: 'error', lastError: 'the key was not accepted', lastPollAt: new Date().toISOString() });
        return;
      }
      if (!response.ok) {
        await setStatus({ state: 'error', lastError: `the queue answered ${response.status}`, lastPollAt: new Date().toISOString() });
        return;
      }
      const body = (await response.json()) as { job?: Job };
      await setStatus({ state: 'idle', lastPollAt: new Date().toISOString(), lastError: undefined });
      if (body.job) await runJob(manager, settings, body.job);
    } catch (error) {
      const message = (error as Error)?.name === 'AbortError' ? 'the queue did not answer' : String((error as Error)?.message ?? error);
      await setStatus({ state: 'error', lastError: message.slice(0, 160), lastPollAt: new Date().toISOString() });
    } finally {
      scheduleNext(settings);
    }
  })().finally(() => {
    busy = null;
  });
  return busy;
}

/** The next ask: while Chrome is open this keeps it listening without the person doing anything. */
function scheduleNext(settings: BridgeSettings): void {
  if (nextTimer) clearTimeout(nextTimer);
  if (!settings.enabled) return;
  const seconds = Math.min(Math.max(settings.pollSeconds || 5, 3), 120);
  nextTimer = setTimeout(() => {
    void pollOnce(runner).catch(() => undefined);
  }, seconds * 1000);
  // The alarm survives the worker being stopped and Chrome being restarted; the timer only covers the awake stretch.
  void chrome.alarms?.create(BRIDGE_ALARM, { periodInMinutes: 0.5, delayInMinutes: 0.5 }).catch(() => undefined);
}

// The RunManager is handed in once, when the worker starts; the timer needs it without a closure per call.
let runner: RunManager;

/** Sends one word to the queue about a job. Failure is recorded in the status, never thrown at the run. */
async function report(settings: BridgeSettings, jobId: string, body: Record<string, unknown>): Promise<void> {
  try {
    await call(settings, `/jobs/${jobId}/result`, { method: 'POST', body: JSON.stringify(body) });
  } catch (error) {
    await setStatus({ lastError: String((error as Error)?.message ?? error).slice(0, 160) });
  }
}

/** A picture of the tab the job worked in, as the person would see it. */
async function screenshot(tabId: number): Promise<string | undefined> {
  try {
    const tab = await chrome.tabs.get(tabId);
    const windowId = tab.windowId;
    const before = (await chrome.tabs.query({ active: true, windowId }))[0];
    await chrome.tabs.update(tabId, { active: true });
    await sleep(400);
    const data = await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 55 });
    if (before?.id !== undefined && before.id !== tabId) await chrome.tabs.update(before.id, { active: true });
    return data;
  } catch {
    return undefined;
  }
}

/** Waits for a tab to finish loading, or gives up after a while and reads what is there. */
function waitForLoad(tabId: number): Promise<void> {
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id: number, info: chrome.tabs.TabChangeInfo) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, LOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(listener);
    void chrome.tabs.get(tabId).then(tab => {
      if (tab.status === 'complete') finish();
    });
  });
}

interface PageRead {
  title: string;
  url: string;
  text: string;
}

/** What the page says, read from the page itself. */
async function readPage(tabId: number): Promise<PageRead> {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({
      title: document.title,
      url: location.href,
      text: (document.body?.innerText ?? document.documentElement?.innerText ?? '').replace(/\n{3,}/g, '\n\n').slice(0, 6000),
    }),
  });
  return (result?.result as PageRead) ?? { title: '', url: '', text: '' };
}

/** The tab steps a job can ask for by name, done without a model. */
async function runActions(actions: JobAction[], job: Job): Promise<{ answer: string; tabId?: number }> {
  const said: string[] = [];
  let tabId: number | undefined;
  for (const action of actions) {
    if (action.kind === 'open') {
      const url = action.url || job.startUrl || 'about:blank';
      const tab = await chrome.tabs.create({ url, active: true });
      if (tab.id === undefined) throw new Error('Chrome did not open a tab.');
      tabId = tab.id;
      await waitForLoad(tabId);
      const page = await readPage(tabId);
      said.push(`Opened ${page.url || url} (title: ${page.title || 'no title'}).`);
      if (action.read) said.push(page.text ? `The page says:\n${page.text}` : 'The page has no text to read.');
    } else if (action.kind === 'read') {
      const target = tabId ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      if (target === undefined) throw new Error('No tab to read.');
      tabId = target;
      await waitForLoad(target);
      const page = await readPage(target);
      said.push(`Read ${page.url} (title: ${page.title || 'no title'}).`);
      said.push(page.text ? `The page says:\n${page.text}` : 'The page has no text to read.');
    } else if (action.kind === 'switch') {
      const target = action.url
        ? (await chrome.tabs.query({})).find(t => (t.url ?? '').startsWith(action.url as string))?.id
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      if (target === undefined) throw new Error(`No open tab for ${action.url ?? 'this window'}.`);
      tabId = target;
      await chrome.tabs.update(target, { active: true });
      said.push(`Switched to ${action.url ?? 'the active tab'}.`);
    } else if (action.kind === 'close') {
      const target = tabId ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      if (target === undefined) throw new Error('No tab to close.');
      await chrome.tabs.remove(target);
      said.push('Closed the tab.');
      tabId = undefined;
    }
  }
  return { answer: said.join('\n\n'), tabId };
}

/** A job through the extension's own agent, in Ask mode unless the job says otherwise. */
async function runAgent(manager: RunManager, settings: BridgeSettings, job: Job): Promise<{ answer: string; tabId?: number }> {
  const stored = (await settingsStorage.get()) ?? DEFAULT_SETTINGS;
  const tab = await chrome.tabs.create({ url: job.startUrl || 'about:blank', active: false });
  if (tab.id === undefined) throw new Error('Chrome did not open a tab.');
  const tabId = tab.id;
  const conversation = { id: null as string | null };
  let answer = '';
  let failure: string | undefined;
  let finish: () => void = () => undefined;
  const finished = new Promise<void>(resolve => {
    finish = resolve;
  });

  const sink = (event: PanelEvent) => {
    if (event.type === 'bound') conversation.id = event.conversationId;
    if (event.type === 'message_update') answer = event.text;
    if (event.type === 'message_end' && event.entry.kind === 'assistant') answer = event.entry.text;
    if (event.type === 'prompt_open') void onPrompt(settings, job, event.prompt);
    if (event.type === 'prompt_closed') void setStatus({ state: 'working', pending: undefined });
    if (event.type === 'error') failure = event.message;
    if (event.type === 'run_status' && ['idle', 'done', 'failed', 'stopped', 'capped'].includes(event.status)) finish();
  };

  const command: PanelCommand = {
    type: 'send',
    tabId,
    conversationId: null,
    text: job.instruction,
    attachments: [],
    context: [],
    mode: job.mode === 'auto' ? 'auto' : 'ask',
    model: stored.defaultModel,
    reasoning: stored.reasoning,
    ...(job.startUrl ? { startUrl: job.startUrl } : {}),
  };
  const run = manager.handle({ tabId, conversationId: null, sink }, command).catch(error => {
    failure = String((error as Error)?.message ?? error);
    finish();
  });
  await Promise.race([finished, sleep(JOB_TIMEOUT_MS)]);
  await run;
  await setStatus({ currentJob: undefined, pending: undefined, state: 'idle' });
  const id = conversation.id ?? (await latestConversation());
  return { answer: failure ? `The run failed: ${failure}` : answer || 'The run finished without a written answer.', tabId, ...(id ? {} : {}) } as {
    answer: string;
    tabId?: number;
  };
}

/** The newest conversation, for a job whose run did not say which one it wrote to. */
async function latestConversation(): Promise<string | null> {
  try {
    const runs = await chrome.storage.session?.get('nb.journal.last');
    return (runs?.['nb.journal.last'] as string) ?? null;
  } catch {
    return null;
  }
}

/** A card the run opened: the person hears, and the queue says the job is waiting. */
async function onPrompt(settings: BridgeSettings, job: Job, prompt: OpenPrompt): Promise<void> {
  const data = prompt.data ?? {};
  const text =
    prompt.kind === 'write-card'
      ? `Approve ${String(data.action ?? 'a change')} on ${String(data.site ?? 'this site')}?`
      : prompt.kind === 'save-file'
        ? 'Approve saving a file?'
        : prompt.kind === 'ask-input' || prompt.kind === 'ask-takeover' || prompt.kind === 'handover'
          ? 'The run needs you to answer in the side panel.'
          : 'The run has a question.';
  const pending: BridgePending = {
    jobId: job.id,
    promptId: prompt.id,
    kind: prompt.kind,
    text,
    ...(prompt.tabId !== undefined ? { tabId: prompt.tabId } : {}),
    needsPanel: prompt.kind === 'ask-input' || prompt.kind === 'ask-takeover' || prompt.kind === 'handover',
  };
  await setStatus({ state: 'needs_approval', pending });
  await notifyNeeds(prompt, prompt.tabId);
  await report(settings, job.id, {
    status: 'needs_approval',
    approval: { promptId: prompt.id, kind: prompt.kind, text, site: data.site ?? null },
    answer: `Waiting for approval: ${text}`,
  });
}

/** Runs one job from the queue and sends back what happened, with a screenshot. */
async function runJob(manager: RunManager, settings: BridgeSettings, job: Job): Promise<void> {
  await setStatus({
    state: 'working',
    currentJob: { id: job.id, instruction: job.instruction || String(job.action ?? ''), startedAt: new Date().toISOString() },
    pending: undefined,
  });
  await report(settings, job.id, { status: 'running' });
  let answer = '';
  let tabId: number | undefined;
  let failed: string | undefined;
  try {
    const actions = job.action ? (Array.isArray(job.action) ? job.action : [job.action]) : null;
    const outcome = actions && actions.length ? await runActions(actions, job) : await runAgent(manager, settings, job);
    answer = outcome.answer;
    tabId = outcome.tabId;
  } catch (error) {
    failed = String((error as Error)?.message ?? error);
  }
  const shot = tabId !== undefined ? await screenshot(tabId) : undefined;
  await report(settings, job.id, {
    status: failed ? 'failed' : 'done',
    answer: failed ? undefined : answer.slice(0, 20_000),
    error: failed?.slice(0, 2000),
    ...(shot ? { screenshot: shot } : {}),
  });
  const status = await setStatus({
    state: 'idle',
    currentJob: undefined,
    lastJob: {
      id: job.id,
      instruction: job.instruction || 'Tab step',
      status: failed ? 'failed' : 'done',
      answer: (failed ? `Failed: ${failed}` : answer).slice(0, 4000),
      at: new Date().toISOString(),
    },
  });
  void status;
}

/** The worker's listeners: the alarm, the popup's wake and answer, and a settings change that turns it on or off. */
export function listenForBridge(manager: RunManager): void {
  runner = manager;
  chrome.alarms?.onAlarm.addListener(alarm => {
    if (alarm.name === BRIDGE_ALARM) void pollOnce(manager);
  });
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes['nb.bridge']) void pollOnce(manager);
  });
  chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
    const m = message as { type?: string; promptId?: string; answer?: unknown };
    if (sender.id !== chrome.runtime.id) return;
    if (m?.type === BRIDGE_WAKE) {
      void pollOnce(manager).then(() => reply({ ok: true }));
      return true;
    }
    if (m?.type === BRIDGE_ANSWER && typeof m.promptId === 'string') {
      const connection = { tabId: null, conversationId: null, sink: () => undefined };
      void manager
        .handle(connection, { type: 'answer', promptId: m.promptId, answer: m.answer })
        .then(() => setStatus({ state: 'working', pending: undefined }))
        .then(() => reply({ ok: true }));
      return true;
    }
    return undefined;
  });
  // On every worker start: listen again, and pick up what waited while Chrome was closed.
  void (async () => {
    const settings = await bridgeStorage.get();
    const status = await bridgeStatusStorage.get();
    if (!settings.enabled) {
      await setStatus({ state: 'off' });
      return;
    }
    if (status.state === 'working' || status.state === 'needs_approval') await setStatus({ state: 'idle', pending: undefined, currentJob: undefined });
    await pollOnce(manager);
    scheduleNext(settings);
  })().catch(error => console.error('[bridge] start failed', error));
}
