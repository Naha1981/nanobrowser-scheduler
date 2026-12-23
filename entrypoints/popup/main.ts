// The popup: the bridge's state at a glance, the key, and the yes or no on a card the run opened. Plain DOM, so the
// popup opens instantly and has nothing to load.
import {
  BRIDGE_ANSWER,
  BRIDGE_WAKE,
  bridgeLine,
  bridgeStatusStorage,
  bridgeStorage,
} from '@src/store/bridge';
import type { BridgeSettings, BridgeStatus } from '@src/store/bridge';

const root = document.getElementById('root') as HTMLElement;
let settings: BridgeSettings;
let status: BridgeStatus;

const escape = (text: string) =>
  text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

function render(): void {
  const pending = status.pending;
  const last = status.lastJob;
  root.innerHTML = `
    <header>
      <img src="/icon-32.png" alt="" />
      <b>Naha-browser</b>
      <span>NahaLabs</span>
    </header>
    <main>
      <div class="state"><span class="dot ${status.state}"></span><span id="state">${escape(
        status.state === 'off' ? 'Not listening' : status.state === 'working' ? 'Working' : status.state === 'needs_approval' ? 'Needs you' : 'Listening',
      )}</span><span class="badge" id="queue">${settings.enabled ? 'on' : 'off'}</span></div>
      <div class="line" id="line">${escape(bridgeLine(status))}</div>

      ${
        pending
          ? `<div class="card">
              <h3>Waiting for your approval</h3>
              <div class="line">${escape(pending.text)}</div>
              ${
                pending.needsPanel
                  ? `<button class="primary" id="panel">Answer in the side panel</button>`
                  : `<div class="row">
                       <button class="primary" id="approve">Approve</button>
                       <button class="danger" id="deny">No</button>
                     </div>`
              }
            </div>`
          : ''
      }

      ${
        last
          ? `<div class="card">
              <h3>Last job</h3>
              <div class="line">${escape(last.instruction)}</div>
              <pre>${escape((last.answer ?? '').slice(0, 1200))}</pre>
              <div class="line">${escape(new Date(last.at).toLocaleString())} · ${escape(last.status)}</div>
            </div>`
          : ''
      }

      <div class="card">
        <h3>Connection</h3>
        <label>Queue address<input id="url" value="${escape(settings.workerUrl)}" spellcheck="false" /></label>
        <label>Key<input id="key" type="password" value="${escape(settings.key)}" spellcheck="false" /></label>
        <label>This computer<input id="device" value="${escape(settings.deviceName)}" spellcheck="false" /></label>
        <div class="row">
          <button class="primary" id="save">${settings.enabled ? 'Save' : 'Connect'}</button>
          <button id="wake">Check now</button>
        </div>
        ${settings.enabled ? '<button class="danger" id="stop">Stop listening</button>' : ''}
      </div>
      <a href="${chrome.runtime.getURL('/options.html')}" target="_blank">Settings</a>
    </main>`;

  const on = (id: string, fn: () => void) => document.getElementById(id)?.addEventListener('click', fn);
  on('approve', () => answer('approve'));
  on('deny', () => answer('deny'));
  on('panel', () => void openPanel());
  on('wake', () => void chrome.runtime.sendMessage({ type: BRIDGE_WAKE }));
  on('save', () => void save(true));
  on('stop', () => void save(false));
}

async function save(enabled: boolean): Promise<void> {
  const url = (document.getElementById('url') as HTMLInputElement).value.trim();
  const key = (document.getElementById('key') as HTMLInputElement).value.trim();
  const device = (document.getElementById('device') as HTMLInputElement).value.trim() || 'Windows laptop';
  settings = { ...settings, workerUrl: url, key, deviceName: device, enabled: enabled && !!key };
  await bridgeStorage.set(settings);
  await chrome.runtime.sendMessage({ type: BRIDGE_WAKE });
  setTimeout(() => void refresh(), 600);
}

async function answer(decision: 'approve' | 'deny'): Promise<void> {
  const pending = status.pending;
  if (!pending) return;
  await chrome.runtime.sendMessage({ type: BRIDGE_ANSWER, promptId: pending.promptId, answer: decision });
  setTimeout(() => void refresh(), 400);
}

async function openPanel(): Promise<void> {
  const tabId = status.pending?.tabId;
  if (tabId === undefined) return;
  await chrome.sidePanel?.open({ tabId }).catch(() => undefined);
  await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  window.close();
}

async function refresh(): Promise<void> {
  settings = await bridgeStorage.get();
  status = await bridgeStatusStorage.get();
  render();
}

void refresh();
bridgeStatusStorage.subscribe(() => void refresh());
setInterval(() => void refresh(), 3000);
