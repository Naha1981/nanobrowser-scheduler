// The rules that turn a customer's comment or message into a draft. No model, no network: the same words always give the
// same draft, and a price in a draft always comes from the owner's product list, never from a guess.
import type { ChatSession, Comment, Intent, Order, OrderDraft, PageManagerState, Person, Product, QueueItem } from './types';

const BUYING =
  /\b(price|prices|pricing|how much|cost|costs|buy|order|purchase|available|in stock|interested|i want|want to buy|can i get|dm me|pm me|inbox me|malini|ke bokae|hoeveel|kitna)\b|দাম/i;
const QUESTION = /\?|\b(where|when|what time|open|opening|hours|location|based|deliver|delivery|how do|do you|are you|can you)\b/i;
const PRAISE = /\b(love|lovely|beautiful|amazing|great|nice|awesome|wonderful|thank|thanks|congrats|congratulations|well done|best)\b|[❤😍👍🔥👏💚💕]/i;

export function detectIntent(message: string): Intent {
  const text = message.trim();
  if (!text) return 'other';
  if (BUYING.test(text)) return 'buying';
  if (QUESTION.test(text)) return 'question';
  if (PRAISE.test(text)) return 'praise';
  return 'other';
}

const words = (text: string): string[] => text.toLowerCase().match(/[a-z0-9\u0980-\u09ff]+/g) ?? [];

export type Match = { kind: 'one'; product: Product } | { kind: 'none' } | { kind: 'several' };

/** The product a message is about: every word of the product's name appears in the message. Two equally good matches mean "several". */
export function findProduct(message: string, products: Product[]): Match {
  const said = new Set(words(message));
  const scored = products
    .map(product => {
      const own = words(product.name).filter(w => w.length >= 3);
      return { product, own, hit: own.length > 0 && own.every(w => said.has(w) || said.has(w.replace(/s$/, ''))) };
    })
    .filter(x => x.hit);
  if (!scored.length) {
    // No full name matched. A single distinctive word ("bracelet" for "Beaded bracelet") counts only if it points at one product.
    const partial = products.filter(p => words(p.name).some(w => w.length >= 4 && /[a-z]{4}/.test(w) && (said.has(w) || said.has(w.replace(/s$/, '')))));
    return partial.length === 1 ? { kind: 'one', product: partial[0] } : partial.length > 1 ? { kind: 'several' } : { kind: 'none' };
  }
  const best = Math.max(...scored.map(x => x.own.length));
  const top = scored.filter(x => x.own.length === best);
  return top.length === 1 ? { kind: 'one', product: top[0].product } : { kind: 'several' };
}

export const firstName = (person: Person): string => person.name.trim().split(/\s+/)[0] || 'there';

const money = /(?:R|\$|€|£|USD|ZAR|BDT|৳)\s?\d[\d\s.,]*|\d[\d\s.,]*\s?(?:rand|dollars|taka)/gi;

/** Every money amount in a text that is not one of the owner's prices. Empty means the text invents no price. */
export function inventedPrices(text: string, products: Product[]): string[] {
  const allowed = products.map(p => p.price.replace(/\s/g, '').toLowerCase());
  return (text.match(money) ?? []).map(m => m.replace(/[\s.,]+$/, '')).filter(m => !allowed.some(a => a && a.includes(m.replace(/\s/g, '').toLowerCase())));
}

let counter = 0;
const newId = (prefix: string, now: number): string => `${prefix}${now.toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const pick = (list: string[], seed: string): string => {
  if (!list.length) return '';
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
};

const fill = (text: string, person: Person): string => text.replace(/\{name\}/g, firstName(person));

function base(now: number): Pick<QueueItem, 'status' | 'auto' | 'createdAt'> {
  return { status: 'pending', auto: false, createdAt: now };
}

/** The drafts for one comment. Nothing is sent: they go to the approval queue. */
export function draftForComment(comment: Comment, state: Pick<PageManagerState, 'products' | 'replies'>, now: number): QueueItem[] {
  const intent = detectIntent(comment.message);
  const who = comment.from;
  const common = { source: 'comment' as const, original: comment.message, to: who, commentId: comment.id };
  if (intent === 'buying') {
    const match = findProduct(comment.message, state.products);
    if (match.kind === 'one' && match.product.price.trim()) {
      const p = match.product;
      const extra = [p.stock.trim(), p.note.trim()].filter(Boolean).join('. ');
      return [
        {
          ...base(now),
          ...common,
          id: newId('q', now),
          kind: 'private-reply',
          text: `Hi ${firstName(who)}! ${p.name} is ${p.price.trim()}.${extra ? ` ${extra}.` : ''} Reply here if you would like to order.`,
          reason: `Buying intent. Price taken from your list: ${p.name}, ${p.price.trim()}.`,
          needsOwner: false,
        },
      ];
    }
    return [
      {
        ...base(now),
        ...common,
        id: newId('q', now),
        kind: 'private-reply',
        text: `Hi ${firstName(who)}, thanks for asking! The owner will confirm the price and message you shortly.`,
        reason:
          match.kind === 'several'
            ? 'Buying intent, but the comment matches more than one product. No price was guessed.'
            : 'Buying intent, but no product in your list matches. No price was guessed.',
        needsOwner: true,
      },
    ];
  }
  if (intent === 'praise') {
    const text = fill(pick(state.replies, comment.id) || 'Thank you {name}!', who);
    return [{ ...base(now), ...common, id: newId('q', now), kind: 'comment-reply', text, reason: 'Friendly comment. Reply from your list.', needsOwner: false }];
  }
  if (intent === 'question') {
    return [
      {
        ...base(now),
        ...common,
        id: newId('q', now),
        kind: 'comment-reply',
        text: `Thanks for your question, ${firstName(who)}. The owner will reply to you soon.`,
        reason: 'A question the template cannot answer. The owner decides.',
        needsOwner: true,
      },
    ];
  }
  return [];
}

// ---- Messenger: a short chat that collects an order. The owner approves every reply and the order itself.

const YES = /^(yes|y|yeah|yebo|ja|confirm|confirmed|ok|okay|correct|sure)\b/i;
const NO = /^(no|n|nope|cancel|stop|nee)\b/i;

export const newSession = (psid: string, name: string): ChatSession => ({ psid, name, step: 'ask-item', item: '', customer: '', address: '' });

export interface ChatTurn {
  session: ChatSession;
  reply: string;
  needsOwner: boolean;
  reason: string;
  order?: OrderDraft;
}

/** One customer message in a Messenger chat. Returns the next state and the draft reply; an order is only drafted at the end. */
export function chatStep(session: ChatSession, message: string, products: Product[]): ChatTurn {
  const text = message.trim();
  const s: ChatSession = { ...session };
  const m = findProduct(text, products);
  const asksStock = /\b(in stock|available|have|stock|do you have)\b/i.test(text);
  if (s.step === 'ask-item' || s.step === 'done') {
    if (m.kind === 'one') {
      const p = m.product;
      if (asksStock && !/\b(order|buy|take|want)\b/i.test(text)) {
        s.item = p.name;
        const stock = p.stock.trim();
        return {
          session: s,
          reply: stock ? `${p.name}: ${stock}. It is ${p.price.trim()}. Would you like to order it?` : `${p.name} is ${p.price.trim()}. The owner will confirm stock. Would you like to order it?`,
          needsOwner: !stock,
          reason: stock ? 'Stock and price from your product list.' : 'No stock note in your list, so the owner confirms.',
        };
      }
      s.item = p.name;
      s.step = 'ask-name';
      return { session: s, reply: `Lovely, ${p.name} (${p.price.trim()}). What name should the order be under?`, needsOwner: false, reason: 'Collecting order details.' };
    }
    if (/\b(order|buy|want|take)\b/i.test(text) && s.item) {
      s.step = 'ask-name';
      return { session: s, reply: `Great. What name should the order for ${s.item} be under?`, needsOwner: false, reason: 'Collecting order details.' };
    }
    return {
      session: s,
      reply: m.kind === 'several' ? 'Which one do you mean? Please say the full product name.' : 'Thanks for your message! Which product would you like? The owner will help with anything else.',
      needsOwner: true,
      reason: m.kind === 'several' ? 'More than one product matches.' : 'No product matched. The owner decides what to say.',
    };
  }
  if (s.step === 'ask-name') {
    s.customer = text.slice(0, 80);
    s.step = 'ask-address';
    return { session: s, reply: `Thanks ${s.customer.split(/\s+/)[0]}. What delivery address should we use?`, needsOwner: false, reason: 'Collecting order details.' };
  }
  if (s.step === 'ask-address') {
    s.address = text.slice(0, 200);
    s.step = 'confirm';
    return {
      session: s,
      reply: `Please check: ${s.item} for ${s.customer}, delivered to ${s.address}. Reply YES to confirm or NO to cancel.`,
      needsOwner: false,
      reason: 'Asking the customer to confirm the order.',
    };
  }
  // confirm
  if (YES.test(text)) {
    s.step = 'done';
    return {
      session: s,
      reply: `Thank you ${s.customer.split(/\s+/)[0]}! Your order is with the owner, who will confirm it with you.`,
      needsOwner: true,
      reason: 'Customer confirmed. The owner approves the order before it is recorded.',
      order: { customer: s.customer, item: s.item, address: s.address, psid: s.psid },
    };
  }
  if (NO.test(text)) {
    s.step = 'ask-item';
    s.item = '';
    return { session: s, reply: 'No problem, the order is cancelled. Message us any time.', needsOwner: false, reason: 'Customer cancelled.' };
  }
  return { session: s, reply: 'Please reply YES to confirm the order or NO to cancel.', needsOwner: false, reason: 'Waiting for yes or no.' };
}

export function draftForChat(turn: ChatTurn, person: Person, original: string, now: number): QueueItem[] {
  const items: QueueItem[] = [
    { ...base(now), id: newId('q', now), kind: 'messenger', source: 'messenger', to: person, original, text: turn.reply, reason: turn.reason, needsOwner: turn.needsOwner },
  ];
  if (turn.order) {
    items.push({
      ...base(now),
      id: newId('q', now),
      kind: 'order',
      source: 'messenger',
      to: person,
      original,
      text: `Order: ${turn.order.item} for ${turn.order.customer}, delivered to ${turn.order.address}.`,
      reason: 'Confirmed by the customer in Messenger. Approving records the order and alerts you.',
      needsOwner: true,
      order: turn.order,
    });
  }
  return items;
}

export function orderFromItem(item: QueueItem, products: Product[], now: number): Order {
  const o = item.order as OrderDraft;
  const p = products.find(x => x.name.toLowerCase() === o.item.toLowerCase());
  return { ...o, id: newId('o', now), createdAt: now, price: p?.price.trim() ?? '' };
}

// ---- Daily post and weekly report

const PHRASES: Record<string, string> = {
  en: 'Today: {name} at {price}. Message us to order!',
  bn: 'আজকের বিশেষ: {name}, মূল্য {price}। অর্ডার করতে মেসেজ করুন!',
  zu: 'Namhlanje: {name}, intengo {price}. Thumela umlayezo ukuze uode!',
  st: 'Kajeno: {name}, theko {price}. Re romelle molaetsa ho odara!',
  af: "Vandag: {name} teen {price}. Stuur 'n boodskap om te bestel!",
};
export const LANGUAGES: Record<string, string> = { en: 'English', bn: 'Bangla', zu: 'isiZulu', st: 'Sesotho', af: 'Afrikaans' };

/** The caption: the owner's language, then English. These are fixed phrases the owner can edit, not machine translation. */
export function captionFor(product: Product, language: string): string {
  const fillIt = (t: string) => t.replace('{name}', product.name).replace('{price}', product.price.trim());
  const own = language !== 'en' && PHRASES[language] ? fillIt(PHRASES[language]) : '';
  const note = product.note.trim();
  return [own, fillIt(PHRASES.en), note].filter(Boolean).join('\n');
}

/** The product for a day: they take turns, so a catalogue of any size gets posted. */
export function productOfTheDay(products: Product[], now: number): Product | null {
  const priced = products.filter(p => p.price.trim());
  if (!priced.length) return null;
  return priced[Math.floor(now / 86_400_000) % priced.length];
}

export function draftDailyPost(state: Pick<PageManagerState, 'products' | 'settings'>, now: number): QueueItem | null {
  const p = productOfTheDay(state.products, now);
  if (!p) return null;
  return {
    ...base(now),
    id: newId('q', now),
    kind: 'post',
    source: 'daily',
    text: captionFor(p, state.settings.language),
    reason: `Daily post for ${p.name}. Edit the words if you like.`,
    needsOwner: false,
    image: { title: p.name, price: p.price.trim() },
  };
}

export interface WeeklyReport {
  from: number;
  to: number;
  commentsHandled: number;
  sent: number;
  rejected: number;
  failed: number;
  waitingForOwner: number;
  orders: number;
  ordersTotalNote: string;
  topProducts: Array<{ name: string; asked: number }>;
  text: string;
}

const WEEK = 7 * 86_400_000;

export function weeklyReport(state: PageManagerState, now: number): WeeklyReport {
  const from = now - WEEK;
  const items = state.queue.filter(q => q.createdAt >= from);
  const asked = new Map<string, number>();
  for (const q of items) {
    if (q.source !== 'comment' || !q.original) continue;
    const m = findProduct(q.original, state.products);
    if (m.kind === 'one') asked.set(m.product.name, (asked.get(m.product.name) ?? 0) + 1);
  }
  const topProducts = [...asked].map(([name, n]) => ({ name, asked: n })).sort((a, b) => b.asked - a.asked).slice(0, 5);
  const orders = state.orders.filter(o => o.createdAt >= from);
  const r = {
    from,
    to: now,
    commentsHandled: new Set(items.filter(q => q.source === 'comment').map(q => q.commentId)).size,
    sent: items.filter(q => q.status === 'sent').length,
    rejected: items.filter(q => q.status === 'rejected').length,
    failed: items.filter(q => q.status === 'failed').length,
    waitingForOwner: state.queue.filter(q => q.status === 'pending' && q.needsOwner).length,
    orders: orders.length,
    ordersTotalNote: orders.length ? orders.map(o => `${o.item} (${o.price || 'price not recorded'})`).join(', ') : 'none',
    topProducts,
  };
  const lines = [
    `Weekly report for ${state.settings.pageName || 'your Page'}, ${new Date(from).toDateString()} to ${new Date(now).toDateString()}`,
    `Comments handled: ${r.commentsHandled}. Messages and posts sent: ${r.sent}. Rejected: ${r.rejected}. Failed: ${r.failed}.`,
    `Waiting for you right now: ${r.waitingForOwner}.`,
    `Orders: ${r.orders}${r.orders ? ` - ${r.ordersTotalNote}` : ''}.`,
    topProducts.length ? `Most asked about: ${topProducts.map(t => `${t.name} (${t.asked})`).join(', ')}.` : 'No product questions this week.',
  ];
  return { ...r, text: lines.join('\n') };
}
