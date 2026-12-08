// Storage for the Facebook Page Manager template. The Page access token is kept under its own key, apart from the rest of
// the state, so nothing that exports or shows the state can carry it.
import { emptyState, DEFAULT_SETTINGS } from '@src/bots/pagemanager/types';
import type { PageManagerState } from '@src/bots/pagemanager/types';
import type { Deps } from '@src/bots/pagemanager/actions';
import { createStorage } from './storage';

export const PAGEMANAGER_KEY = 'nb.fbpm';
export const PAGEMANAGER_SECRET_KEY = 'nb.fbpm.secret';

const rawState = createStorage<PageManagerState>(PAGEMANAGER_KEY, emptyState(), {
  liveUpdate: true,
  merge: raw => {
    const base = emptyState();
    if (!raw || typeof raw !== 'object') return base;
    const r = raw as Partial<PageManagerState>;
    return {
      ...base,
      ...r,
      settings: { ...DEFAULT_SETTINGS, ...(r.settings ?? {}) },
      products: Array.isArray(r.products) ? r.products : [],
      replies: Array.isArray(r.replies) ? r.replies : base.replies,
      queue: Array.isArray(r.queue) ? r.queue : [],
      orders: Array.isArray(r.orders) ? r.orders : [],
      processed: Array.isArray(r.processed) ? r.processed : [],
      sessions: r.sessions && typeof r.sessions === 'object' ? r.sessions : {},
      notices: Array.isArray(r.notices) ? r.notices : [],
      log: Array.isArray(r.log) ? r.log : [],
    };
  },
});

/**
 * Changes are applied one after another. Two quick taps (a double tap on Approve, a switch and a number typed together)
 * would otherwise both start from the same old state and the second would undo the first.
 */
let chain: Promise<unknown> = Promise.resolve();
export const pageManagerStorage: typeof rawState = {
  ...rawState,
  set(value) {
    const run = chain.then(() => rawState.set(value));
    chain = run.catch(() => undefined);
    return run;
  },
};

export const pageManagerSecret = createStorage<string>(PAGEMANAGER_SECRET_KEY, '', { liveUpdate: true });

export const clearPageManagerToken = () => pageManagerSecret.set('');

/** The settings page's dependencies: chrome.storage, the real clock and the browser's fetch. */
export function liveDeps(renderImage?: Deps['renderImage']): Deps {
  return {
    get: () => pageManagerStorage.get(),
    update: change => pageManagerStorage.set(change),
    token: () => pageManagerSecret.get(),
    now: () => Date.now(),
    renderImage,
  };
}
