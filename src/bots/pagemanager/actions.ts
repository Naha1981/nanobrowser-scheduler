// What the owner can do with the template. Every action reads and writes the state through `Deps`, so the same code runs
// in the settings page and in the tests. The only way anything leaves the computer is `approve`.
import { draftDailyPost, draftForChat, draftForComment, chatStep, newSession, orderFromItem } from './engine';
import { publishPhoto, replyToComment, sendMessengerMessage, sendPrivateReply } from './graph';
import type { GraphConfig, InboxMessage } from './graph';
import type { Comment, LogLine, Notice, PageManagerState, QueueItem } from './types';
import { emptyState } from './types';

export interface Deps {
  get(): Promise<PageManagerState>;
  update(change: (state: PageManagerState) => PageManagerState): Promise<void>;
  token(): Promise<string>;
  fetchImpl?: typeof fetch;
  now(): number;
  /** Turns a post draft's picture into a PNG; only the settings page can draw one. */
  renderImage?: (item: QueueItem) => Promise<Blob>;
}

export const MAX_QUEUE = 500;
export const MAX_LOG = 200;

const line = (kind: LogLine['kind'], text: string, at: number): LogLine => ({ at, kind, text });
const trim = (state: PageManagerState): PageManagerState => ({
  ...state,
  queue: state.queue.slice(-MAX_QUEUE),
  log: state.log.slice(-MAX_LOG),
  processed: state.processed.slice(-2000),
  notices: state.notices.slice(-50),
});

async function graphConfig(deps: Deps, state: PageManagerState): Promise<GraphConfig> {
  return { base: state.settings.graphBase, token: await deps.token(), fetchImpl: deps.fetchImpl };
}

/** Comments in: each new one becomes drafts in the queue. Comments seen before are skipped. Nothing is sent. */
export async function processComments(deps: Deps, comments: Comment[]): Promise<{ added: number; skipped: number }> {
  let added = 0;
  let skipped = 0;
  await deps.update(state => {
    const seen = new Set(state.processed);
    const items: QueueItem[] = [];
    const log: LogLine[] = [];
    const now = deps.now();
    for (const c of comments) {
      if (seen.has(c.id)) {
        skipped++;
        continue;
      }
      seen.add(c.id);
      const drafts = draftForComment(c, state, now);
      items.push(...drafts);
      log.push(line('comment', `${c.from.name}: ${c.message.slice(0, 80)} -> ${drafts.length ? drafts.map(d => d.kind).join(', ') : 'no reply needed'}`, now));
    }
    added = items.length;
    return trim({ ...state, processed: [...seen], queue: [...state.queue, ...items], log: [...state.log, ...log] });
  });
  return { added, skipped };
}

/** One Messenger message in: the next step of that customer's chat, drafted for approval. */
export async function processMessage(deps: Deps, msg: InboxMessage): Promise<number> {
  let added = 0;
  await deps.update(state => {
    if (state.processed.includes(msg.id)) return state;
    const now = deps.now();
    const before = state.sessions[msg.psid] ?? newSession(msg.psid, msg.name);
    const turn = chatStep(before, msg.message, state.products);
    const items = draftForChat(turn, { id: msg.psid, name: msg.name }, msg.message, now);
    added = items.length;
    return trim({
      ...state,
      processed: [...state.processed, msg.id],
      sessions: { ...state.sessions, [msg.psid]: turn.session },
      queue: [...state.queue, ...items],
      log: [...state.log, line('draft', `Messenger from ${msg.name}: ${items.length} draft(s)`, now)],
    });
  });
  return added;
}

export async function draftPost(deps: Deps): Promise<boolean> {
  let made = false;
  await deps.update(state => {
    const item = draftDailyPost(state, deps.now());
    if (!item) return state;
    made = true;
    return trim({ ...state, queue: [...state.queue, item], log: [...state.log, line('draft', `Daily post drafted: ${item.image?.title}`, deps.now())] });
  });
  return made;
}

const patch = (state: PageManagerState, id: string, change: Partial<QueueItem>): PageManagerState => ({
  ...state,
  queue: state.queue.map(q => (q.id === id ? { ...q, ...change } : q)),
});

export async function editText(deps: Deps, id: string, text: string): Promise<void> {
  await deps.update(state => patch(state, id, { text: text.slice(0, 2000) }));
}

export async function reject(deps: Deps, id: string): Promise<void> {
  await deps.update(state => {
    const q = state.queue.find(x => x.id === id);
    if (!q || q.status === 'sent' || q.status === 'sending') return state;
    return trim({ ...patch(state, id, { status: 'rejected' }), log: [...state.log, line('rejected', `Rejected: ${q.kind} to ${q.to?.name ?? 'Page'}`, deps.now())] });
  });
}

function mailto(state: PageManagerState, subject: string, body: string): string {
  return state.settings.ownerEmail ? `mailto:${state.settings.ownerEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : '';
}

/**
 * The owner approved this draft. Sends it once. A draft already sent or being sent is never sent again; a failed one can be
 * tried again. An order is not sent anywhere: approving records it and puts an alert in the panel.
 */
export async function approve(deps: Deps, id: string): Promise<{ ok: boolean; error?: string }> {
  let item: QueueItem | undefined;
  let state0: PageManagerState | undefined;
  // Claim the item: pending/failed -> sending, in one step, so a double tap cannot send twice.
  await deps.update(state => {
    const q = state.queue.find(x => x.id === id);
    if (!q || (q.status !== 'pending' && q.status !== 'failed')) return state;
    if (state.settings.paused) return state;
    item = q;
    state0 = state;
    return patch(state, id, { status: 'sending', error: undefined });
  });
  if (!item || !state0) {
    const q = (await deps.get()).queue.find(x => x.id === id);
    return { ok: false, error: q?.status === 'sent' ? 'Already sent.' : (await deps.get()).settings.paused ? 'Paused. Turn Pause off first.' : 'Nothing to send.' };
  }
  const claimed = item as QueueItem;
  const state = state0 as PageManagerState;
  try {
    if (claimed.kind === 'order') {
      const now = deps.now();
      await deps.update(s => {
        const order = orderFromItem(claimed, s.products, now);
        const notice: Notice = { id: `n${now.toString(36)}`, at: now, text: `New order: ${order.item} for ${order.customer}, ${order.address}.` };
        return trim({
          ...patch(s, id, { status: 'sent', sentAt: now }),
          orders: [...s.orders, order],
          notices: [...s.notices, notice],
          log: [...s.log, line('order', notice.text, now)],
        });
      });
      return { ok: true };
    }
    const cfg = await graphConfig(deps, state);
    const to = claimed.to;
    if (claimed.kind === 'private-reply') {
      if (!claimed.commentId) throw new Error('This draft has no comment to answer.');
      await sendPrivateReply(cfg, claimed.commentId, claimed.text);
    } else if (claimed.kind === 'comment-reply') {
      if (!claimed.commentId) throw new Error('This draft has no comment to answer.');
      await replyToComment(cfg, claimed.commentId, claimed.text);
    } else if (claimed.kind === 'messenger') {
      if (!to?.id) throw new Error('This draft has no Messenger recipient.');
      await sendMessengerMessage(cfg, to.id, claimed.text);
    } else if (claimed.kind === 'post') {
      if (!state.settings.pageId.trim()) throw new Error('Add your Page ID in Settings first.');
      if (!deps.renderImage) throw new Error('The picture could not be drawn here.');
      await publishPhoto(cfg, state.settings.pageId.trim(), claimed.text, await deps.renderImage(claimed));
    }
    const now = deps.now();
    await deps.update(s => trim({ ...patch(s, id, { status: 'sent', sentAt: now }), log: [...s.log, line('sent', `Sent ${claimed.kind} to ${to?.name ?? 'the Page'}`, now)] }));
    return { ok: true };
  } catch (error) {
    const message = (error as Error).message;
    const now = deps.now();
    await deps.update(s => trim({ ...patch(s, id, { status: 'failed', error: message }), log: [...s.log, line('failed', `${claimed.kind} failed: ${message}`, now)] }));
    return { ok: false, error: message };
  }
}

/**
 * Auto-reply for simple comments, only when the owner turned it on. It sends only drafts that need no decision and are
 * friendly replies from the owner's own list, never prices or orders, and stops at the daily cap.
 */
export async function runAutoReplies(deps: Deps): Promise<{ sent: number; capped: boolean }> {
  const state = await deps.get();
  if (!state.settings.autoReply || state.settings.paused) return { sent: 0, capped: false };
  const startOfDay = new Date(deps.now());
  startOfDay.setHours(0, 0, 0, 0);
  let sentToday = state.queue.filter(q => q.auto && q.status === 'sent' && (q.sentAt ?? 0) >= startOfDay.getTime()).length;
  let sent = 0;
  let capped = false;
  for (const q of state.queue.filter(x => x.status === 'pending' && x.kind === 'comment-reply' && !x.needsOwner && x.source === 'comment')) {
    if (sentToday >= state.settings.dailyCap) {
      capped = true;
      break;
    }
    await deps.update(s => patch(s, q.id, { auto: true }));
    const result = await approve(deps, q.id);
    if (result.ok) {
      sent++;
      sentToday++;
    }
  }
  return { sent, capped };
}

export const setPaused = (deps: Deps, paused: boolean) => deps.update(s => ({ ...s, settings: { ...s.settings, paused } }));

/** Wipes everything this template stored: products, replies, queue, orders, chats, log and the token. */
export async function deleteAllData(deps: Deps, clearToken: () => Promise<void>): Promise<void> {
  await deps.update(() => emptyState());
  await clearToken();
}

export function ownerAlertLink(state: PageManagerState, notice: Notice): { email: string; whatsapp: string } {
  const digits = state.settings.ownerWhatsApp.replace(/[^\d]/g, '');
  return { email: mailto(state, 'New order', notice.text), whatsapp: digits ? `https://wa.me/${digits}?text=${encodeURIComponent(notice.text)}` : '' };
}
