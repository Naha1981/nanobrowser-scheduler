// A small client for Meta's Graph API (free to use with the owner's own Page access token). The token travels only in
// the Authorization header to the address in Settings, and never appears in a log line or an error message.
import type { Comment } from './types';

export const GRAPH_DEFAULT = 'https://graph.facebook.com';

export interface GraphConfig {
  base: string;
  token: string;
  fetchImpl?: typeof fetch;
}

export class GraphError extends Error {}

const clean = (text: string, token: string): string => (token ? text.split(token).join('***') : text).slice(0, 300);

async function call(cfg: GraphConfig, method: 'GET' | 'POST', path: string, body?: unknown): Promise<any> {
  if (!cfg.token.trim()) throw new GraphError('Add your Page access token in Settings first.');
  const base = (cfg.base.trim() || GRAPH_DEFAULT).replace(/\/+$/, '');
  const doFetch = cfg.fetchImpl ?? fetch;
  const headers: Record<string, string> = { Authorization: `Bearer ${cfg.token.trim()}` };
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let response: Response;
  try {
    response = await doFetch(`${base}${path}`, { method, headers, body: payload });
  } catch (error) {
    throw new GraphError(clean(`Could not reach Facebook: ${(error as Error).message}`, cfg.token));
  }
  const text = await response.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // Not JSON: handled below by the status.
  }
  if (!response.ok || json?.error) {
    const why = json?.error?.message ?? `HTTP ${response.status}`;
    throw new GraphError(clean(`Facebook said no: ${why}`, cfg.token));
  }
  return json;
}

/** A private reply to a comment: the buyer gets a Messenger message. */
export const sendPrivateReply = (cfg: GraphConfig, commentId: string, text: string) =>
  call(cfg, 'POST', `/${encodeURIComponent(commentId)}/private_replies`, { message: text });

/** A public reply under a comment. */
export const replyToComment = (cfg: GraphConfig, commentId: string, text: string) =>
  call(cfg, 'POST', `/${encodeURIComponent(commentId)}/comments`, { message: text });

/** A reply in an open Messenger chat (inside Meta's 24-hour window). */
export const sendMessengerMessage = (cfg: GraphConfig, psid: string, text: string) =>
  call(cfg, 'POST', '/me/messages', { recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text } });

/** A photo post on the Page, with the caption. */
export async function publishPhoto(cfg: GraphConfig, pageId: string, caption: string, png: Blob) {
  const form = new FormData();
  form.append('caption', caption);
  form.append('source', png, 'post.png');
  return call(cfg, 'POST', `/${encodeURIComponent(pageId)}/photos`, form);
}

/** Recent comments on the Page's posts. */
export async function fetchComments(cfg: GraphConfig, pageId: string): Promise<Comment[]> {
  const json = await call(cfg, 'GET', `/${encodeURIComponent(pageId)}/feed?fields=id,comments.limit(50){id,message,from}&limit=10`);
  const out: Comment[] = [];
  for (const post of json.data ?? []) {
    for (const c of post.comments?.data ?? []) {
      if (!c?.id || typeof c.message !== 'string') continue;
      // Skip the Page's own comments.
      if (c.from?.id && c.from.id === pageId) continue;
      out.push({ id: c.id, postId: post.id, from: { id: c.from?.id, name: c.from?.name ?? 'Customer' }, message: c.message });
    }
  }
  return out;
}

export interface InboxMessage {
  id: string;
  psid: string;
  name: string;
  message: string;
}

/** Recent Messenger messages sent to the Page. */
export async function fetchInbox(cfg: GraphConfig, pageId: string): Promise<InboxMessage[]> {
  const json = await call(cfg, 'GET', `/${encodeURIComponent(pageId)}/conversations?fields=messages.limit(5){id,message,from}&limit=10`);
  const out: InboxMessage[] = [];
  for (const conv of json.data ?? []) {
    for (const m of conv.messages?.data ?? []) {
      if (!m?.id || typeof m.message !== 'string' || !m.from?.id || m.from.id === pageId) continue;
      out.push({ id: m.id, psid: m.from.id, name: m.from.name ?? 'Customer', message: m.message });
    }
  }
  return out;
}
