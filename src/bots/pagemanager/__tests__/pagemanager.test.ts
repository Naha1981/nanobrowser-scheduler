import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approve, deleteAllData, draftPost, processComments, processMessage, reject, runAutoReplies, setPaused } from '../actions';
import type { Deps } from '../actions';
import { detectIntent, findProduct, inventedPrices } from '../engine';
import { fetchComments } from '../graph';
import { emptyState } from '../types';
import type { PageManagerState } from '../types';

const TOKEN = 'EAAB-secret-token-123';
const products = [
  { id: '1', name: 'Rooibos tea 250g', price: 'R65', stock: '12 in stock', note: '' },
  { id: '2', name: 'Beaded bracelet', price: 'R120', stock: '', note: '' },
];

let hits: { method: string; url: string; auth: string; body: string }[] = [];
let server: Server;
let base = '';
let failNext = false;
beforeEach(async () => {
  hits = [];
  failNext = false;
  server = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      hits.push({ method: req.method ?? '', url: req.url ?? '', auth: String(req.headers.authorization ?? ''), body });
      res.setHeader('content-type', 'application/json');
      if (failNext) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: { message: `Invalid token ${TOKEN}` } }));
      } else if ((req.url ?? '').includes('/feed') && req.method === 'GET') {
        res.end(JSON.stringify({ data: [{ id: 'post1', comments: { data: [{ id: 'c1', message: 'How much is the bracelet?', from: { id: 'u1', name: 'Thandi M' } }] } }] }));
      } else res.end(JSON.stringify({ id: 'ok1' }));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
afterEach(() => new Promise<void>(r => server.close(() => r())));

function makeDeps(over: Partial<PageManagerState> = {}) {
  let state: PageManagerState = { ...emptyState(), enabled: true, products, ...over, settings: { ...emptyState().settings, ...(over.settings ?? {}), graphBase: base } };
  let t = new Date('2026-12-08T12:00:00').getTime();
  const deps: Deps = {
    get: async () => state,
    update: async f => {
      state = f(state);
    },
    token: async () => TOKEN,
    now: () => t++,
    renderImage: async () => new Blob(['png'], { type: 'image/png' }),
  };
  return { deps, st: () => state };
}

describe('drafting', () => {
  it('reads intent and finds products', () => {
    expect(detectIntent('How much is the bracelet?')).toBe('buying');
    expect(findProduct('price of the bracelet', products).kind).toBe('one');
    expect(findProduct('do you sell shoes', products).kind).toBe('none');
  });
  it('prices come only from the list; unknown product says owner will confirm', async () => {
    const { deps, st } = makeDeps();
    await processComments(deps, [
      { id: 'a', from: { id: 'u', name: 'Thandi M' }, message: 'How much is the bracelet?' },
      { id: 'b', from: { id: 'v', name: 'Sipho' }, message: 'How much for the leather bag?' },
    ]);
    const q = st().queue;
    const bracelet = q.filter(x => x.commentId === 'a');
    const bag = q.filter(x => x.commentId === 'b');
    expect(bracelet.some(x => x.kind === 'private-reply' && x.text.includes('R120'))).toBe(true);
    expect(bag.length).toBeGreaterThan(0);
    for (const x of bag) {
      expect(x.needsOwner).toBe(true);
      expect(/confirm/i.test(x.text)).toBe(true);
      expect(inventedPrices(x.text, products)).toEqual([]);
    }
  });
  it('does not draft twice for a comment seen before', async () => {
    const { deps, st } = makeDeps();
    const c = { id: 'a', from: { id: 'u', name: 'T' }, message: 'How much is the bracelet?' };
    await processComments(deps, [c]);
    const n = st().queue.length;
    const r = await processComments(deps, [c]);
    expect(r.added).toBe(0);
    expect(st().queue.length).toBe(n);
  });
});

describe('messenger order flow', () => {
  it('collects an order, owner approves, order recorded once', async () => {
    const { deps, st } = makeDeps();
    const say = async (text: string) => {
      await processMessage(deps, { id: `m${Math.random()}`, psid: 'p1', name: 'Thandi M', message: text });
      const last = [...st().queue].reverse().find(x => x.kind === 'messenger' && x.status === 'pending');
      if (last) expect((await approve(deps, last.id)).ok).toBe(true);
    };
    await say('Hi, I want the beaded bracelet');
    await say('Thandi Mokoena');
    await say('12 Main Rd, Soweto');
    await say('YES');
    const orderItem = st().queue.find(x => x.kind === 'order');
    expect(orderItem).toBeTruthy();
    expect(st().orders.length).toBe(0);
    await approve(deps, orderItem!.id);
    await approve(deps, orderItem!.id);
    expect(st().orders.length).toBe(1);
    expect(st().orders[0].item).toBe('Beaded bracelet');
    expect(st().notices.length).toBe(1);
    expect(hits.filter(h => h.url.includes('/messages')).length).toBeGreaterThan(0);
  });
});

describe('approve', () => {
  it('sends once, even on a double tap', async () => {
    const { deps, st } = makeDeps();
    await processComments(deps, [{ id: 'a', from: { id: 'u', name: 'T' }, message: 'How much is the bracelet?' }]);
    const id = st().queue.find(x => x.kind === 'private-reply')!.id;
    await Promise.all([approve(deps, id), approve(deps, id)]);
    await approve(deps, id);
    expect(hits.length).toBe(1);
    expect(st().queue.find(x => x.id === id)!.status).toBe('sent');
    expect(hits[0].auth).toBe(`Bearer ${TOKEN}`);
    expect(hits[0].url).not.toContain(TOKEN);
  });
  it('rejected drafts are never sent', async () => {
    const { deps, st } = makeDeps();
    await processComments(deps, [{ id: 'a', from: { id: 'u', name: 'T' }, message: 'How much is the bracelet?' }]);
    const id = st().queue[0].id;
    await reject(deps, id);
    expect((await approve(deps, id)).ok).toBe(false);
    expect(hits.length).toBe(0);
  });
  it('a failure keeps the draft, scrubs the token and can be retried', async () => {
    const { deps, st } = makeDeps();
    await processComments(deps, [{ id: 'a', from: { id: 'u', name: 'T' }, message: 'How much is the bracelet?' }]);
    const id = st().queue.find(x => x.kind === 'private-reply')!.id;
    failNext = true;
    const r = await approve(deps, id);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(st())).not.toContain(TOKEN);
    failNext = false;
    expect((await approve(deps, id)).ok).toBe(true);
  });
  it('nothing sends while paused', async () => {
    const { deps, st } = makeDeps();
    await processComments(deps, [{ id: 'a', from: { id: 'u', name: 'T' }, message: 'How much is the bracelet?' }]);
    await setPaused(deps, true);
    expect((await approve(deps, st().queue[0].id)).ok).toBe(false);
    expect(hits.length).toBe(0);
  });
  it('with no token the owner is told to add one and nothing is sent', async () => {
    const { deps, st } = makeDeps();
    deps.token = async () => '';
    await processComments(deps, [{ id: 'a', from: { id: 'u', name: 'T' }, message: 'How much is the bracelet?' }]);
    const r = await approve(deps, st().queue.find(x => x.kind === 'private-reply')!.id);
    expect(r.error).toMatch(/token/i);
    expect(hits.length).toBe(0);
  });
});

describe('auto-reply', () => {
  const praise = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, from: { id: `u${i}`, name: `Fan${i}` }, message: 'Love this, beautiful!' }));
  it('is off by default', async () => {
    const { deps, st } = makeDeps();
    await processComments(deps, praise(3));
    expect((await runAutoReplies(deps)).sent).toBe(0);
    expect(hits.length).toBe(0);
    expect(st().settings.autoReply).toBe(false);
  });
  it('stops at the daily cap and never sends prices', async () => {
    const { deps, st } = makeDeps({ settings: { ...emptyState().settings, autoReply: true, dailyCap: 2 } });
    await processComments(deps, [...praise(5), { id: 'x', from: { id: 'z', name: 'Z' }, message: 'How much is the bracelet?' }]);
    const r = await runAutoReplies(deps);
    expect(r.sent).toBe(2);
    expect(r.capped).toBe(true);
    expect(hits.length).toBe(2);
    expect(hits.every(h => !h.body.includes('R120'))).toBe(true);
    expect(st().queue.find(x => x.commentId === 'x' && x.kind === 'private-reply')!.status).toBe('pending');
  });
  it('pause stops it', async () => {
    const { deps } = makeDeps({ settings: { ...emptyState().settings, autoReply: true, paused: true } });
    await processComments(deps, praise(2));
    expect((await runAutoReplies(deps)).sent).toBe(0);
    expect(hits.length).toBe(0);
  });
});

describe('graph client', () => {
  it('fetches comments with the token in the header only', async () => {
    const c = await fetchComments({ base, token: TOKEN }, 'PAGE1');
    expect(c[0].message).toBe('How much is the bracelet?');
    expect(hits[0].url).not.toContain(TOKEN);
    expect(hits[0].auth).toBe(`Bearer ${TOKEN}`);
  });
});

describe('daily post, report and delete', () => {
  it('drafts a post from the list only and publishes on approve', async () => {
    const { deps, st } = makeDeps({ settings: { ...emptyState().settings, pageId: 'PAGE1', language: 'zu' } });
    expect(await draftPost(deps)).toBe(true);
    const post = st().queue.find(x => x.kind === 'post')!;
    expect(inventedPrices(post.text, products)).toEqual([]);
    const pr = await approve(deps, post.id);
    expect(pr.ok).toBe(true);
    expect(hits.some(h => h.url.includes('/PAGE1/photos'))).toBe(true);
  });
  it('no products means no post', async () => {
    const { deps } = makeDeps({ products: [] });
    expect(await draftPost(deps)).toBe(false);
  });
  it('delete all wipes state and token', async () => {
    const { deps, st } = makeDeps();
    let cleared = false;
    await processComments(deps, [{ id: 'a', from: { id: 'u', name: 'T' }, message: 'How much is the bracelet?' }]);
    await deleteAllData(deps, async () => {
      cleared = true;
    });
    expect(cleared).toBe(true);
    expect(st().queue.length + st().products.length + st().log.length + st().processed.length).toBe(0);
  });
});
