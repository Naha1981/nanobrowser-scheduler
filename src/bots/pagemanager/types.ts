// Facebook Page Manager, a saved bot template in Naha-browser's Bots tab. Built by NahaLabs. Everything here is local:
// the state lives in chrome.storage.local, nothing is sent until the owner taps Approve on the queue.
export interface Product {
  id: string;
  name: string;
  /** The price exactly as the owner wrote it, for example "R120". The only prices a draft may contain. */
  price: string;
  /** For example "in stock" or "out of stock"; empty means the owner confirms. */
  stock: string;
  note: string;
}

export interface Person {
  /** Facebook id: a user id on comments, a page-scoped id on Messenger. */
  id?: string;
  name: string;
}

export interface Comment {
  id: string;
  postId?: string;
  from: Person;
  message: string;
}

export type Intent = 'buying' | 'question' | 'praise' | 'other';
export type ItemKind = 'private-reply' | 'comment-reply' | 'messenger' | 'post' | 'order';
export type ItemStatus = 'pending' | 'sending' | 'sent' | 'rejected' | 'failed';

export interface PostImage {
  title: string;
  price: string;
  /** A PNG data URL once the image was drawn; the draft shows it on the approval screen. */
  dataUrl?: string;
}

export interface QueueItem {
  id: string;
  kind: ItemKind;
  status: ItemStatus;
  /** The exact words that will be sent. The owner may edit them before approving. */
  text: string;
  to?: Person;
  commentId?: string;
  /** Where the draft came from: a comment, a Messenger chat or the daily post. */
  source: 'comment' | 'messenger' | 'daily';
  /** The customer's own words, shown beside the draft. */
  original?: string;
  /** Why this draft was made, in plain words. */
  reason: string;
  /** True when the owner must decide: no price or answer was guessed. */
  needsOwner: boolean;
  auto: boolean;
  image?: PostImage;
  order?: OrderDraft;
  createdAt: number;
  sentAt?: number;
  error?: string;
}

export interface OrderDraft {
  customer: string;
  item: string;
  address: string;
  psid?: string;
}

export interface Order extends OrderDraft {
  id: string;
  createdAt: number;
  price: string;
}

export interface ChatSession {
  psid: string;
  name: string;
  step: 'ask-item' | 'ask-name' | 'ask-address' | 'confirm' | 'done';
  item: string;
  customer: string;
  address: string;
}

export interface Notice {
  id: string;
  at: number;
  text: string;
}

export interface Settings {
  pageId: string;
  pageName: string;
  /** The owner's language for the daily caption, shown beside English: en, bn, zu, st or af. */
  language: string;
  autoReply: boolean;
  dailyCap: number;
  paused: boolean;
  /** The Graph API address. Empty means Meta's. A local test server can be set here. */
  graphBase: string;
  ownerEmail: string;
  ownerWhatsApp: string;
}

export interface LogLine {
  at: number;
  kind: 'comment' | 'draft' | 'sent' | 'rejected' | 'failed' | 'order' | 'note';
  text: string;
}

export interface PageManagerState {
  enabled: boolean;
  settings: Settings;
  products: Product[];
  replies: string[];
  queue: QueueItem[];
  orders: Order[];
  processed: string[];
  sessions: Record<string, ChatSession>;
  notices: Notice[];
  log: LogLine[];
}

export const DEFAULT_REPLIES = [
  'Thank you {name}, we love hearing that!',
  'Thanks so much {name}, it means a lot to us.',
  'Much appreciated {name}!',
];

export const DEFAULT_SETTINGS: Settings = {
  pageId: '',
  pageName: '',
  language: 'en',
  autoReply: false,
  dailyCap: 20,
  paused: false,
  graphBase: '',
  ownerEmail: '',
  ownerWhatsApp: '',
};

export const emptyState = (): PageManagerState => ({
  enabled: false,
  settings: { ...DEFAULT_SETTINGS },
  products: [],
  replies: [...DEFAULT_REPLIES],
  queue: [],
  orders: [],
  processed: [],
  sessions: {},
  notices: [],
  log: [],
});
