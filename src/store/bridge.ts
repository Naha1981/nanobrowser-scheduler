// The control bridge: Naha-browser listens for jobs started by Instinct or by a person, runs them in this Chrome, and
// sends back the status, the answer and a screenshot. Built by NahaLabs. The settings and the last state live in
// chrome.storage.local so the popup, the worker and a restarted Chrome all see the same thing.
import { createStorage } from './storage';

export interface BridgeSettings {
  /** Listening on. Off until the person connects it with the key. */
  enabled: boolean;
  /** The queue's address, e.g. https://naha-browser-bridge.pages.dev */
  workerUrl: string;
  /** The shared key, made once and kept here; it never leaves this computer except to this address. */
  key: string;
  /** What this computer calls itself in the queue. */
  deviceName: string;
  /** How often it asks for a job while Chrome is open. */
  pollSeconds: number;
}

export const DEFAULT_BRIDGE: BridgeSettings = {
  enabled: false,
  workerUrl: 'https://naha-browser-bridge.pages.dev',
  key: '',
  deviceName: 'Windows laptop',
  pollSeconds: 5,
};

export const bridgeStorage = createStorage<BridgeSettings>('nb.bridge', DEFAULT_BRIDGE, {
  merge: raw => ({ ...DEFAULT_BRIDGE, ...((raw as Partial<BridgeSettings>) ?? {}) }),
});

export type BridgeState = 'off' | 'connecting' | 'connected' | 'idle' | 'working' | 'needs_approval' | 'error';

export interface BridgeJobSummary {
  id: string;
  instruction: string;
  status: string;
  answer?: string;
  at: string;
  screenshotUrl?: string;
  conversationId?: string;
}

export interface BridgePending {
  jobId: string;
  promptId: string;
  kind: string;
  /** What the extension asks in its own words. */
  text: string;
  tabId?: number;
  /** A question that needs typing is answered in the side panel, not in the popup. */
  needsPanel: boolean;
}

export interface BridgeStatus {
  state: BridgeState;
  updatedAt: string;
  /** The queue's answer to the last ask, when it failed. */
  lastError?: string;
  lastPollAt?: string;
  nextPollAt?: string;
  /** Jobs waiting in the queue, when the queue said. */
  queued?: number;
  currentJob?: { id: string; instruction: string; startedAt: string };
  lastJob?: BridgeJobSummary;
  pending?: BridgePending;
}

export const bridgeStatusStorage = createStorage<BridgeStatus>('nb.bridge.status', {
  state: 'off',
  updatedAt: new Date(0).toISOString(),
});

/** The popup asks the worker to poll now. */
export const BRIDGE_WAKE = 'nb.bridge.wake';
/** The popup answers a card the bridge opened. */
export const BRIDGE_ANSWER = 'nb.bridge.answer';
/** The alarm that keeps the worker looking while Chrome is open, and after it wakes. */
export const BRIDGE_ALARM = 'nb.bridge.poll';

export function bridgeUrl(settings: BridgeSettings, path: string): string {
  return settings.workerUrl.replace(/\/+$/, '') + path;
}

/** A plain sentence for the popup's one line, from the state. */
export function bridgeLine(status: BridgeStatus): string {
  switch (status.state) {
    case 'off':
      return 'Not connected. Add the key and switch it on.';
    case 'connecting':
      return 'Connecting to the queue…';
    case 'connected':
      return 'Connected. Waiting for a job.';
    case 'idle':
      return 'Connected. Waiting for a job.';
    case 'working':
      return status.currentJob ? `Working: ${status.currentJob.instruction}` : 'Working…';
    case 'needs_approval':
      return 'Waiting for your approval.';
    case 'error':
      return status.lastError ? `Cannot reach the queue: ${status.lastError}` : 'Cannot reach the queue.';
  }
}
