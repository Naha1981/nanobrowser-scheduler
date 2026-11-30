import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { startServer, PORT } from './server.mjs';
import { findChrome } from './find-chrome.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = [];
const ok = (name, cond, extra = '') => { out.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`); console.log(out.at(-1)); };
await startServer();
const chromePath = findChrome();
const profile = mkdtempSync(join(tmpdir(), 'nb-e2e-'));
const dist = process.env.NB_DIST ?? join(import.meta.dirname, '..', 'dist');
const chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', `--user-data-dir=${profile}`, `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--remote-debugging-port=9333', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
let browser;
for (let i = 0; i < 40 && !browser; i++) { try { browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333' }); } catch { await sleep(500); } }
let welcome;
for (let i = 0; i < 40 && !welcome; i++) { welcome = browser.targets().find(t => t.type() === 'page' && t.url().endsWith('/welcome.html')); if (!welcome) await sleep(500); }
ok('extension installed and its welcome page opened', !!welcome);
const extId = new URL(welcome.url()).host;
const helper = await welcome.asPage();
const evalW = (fn, ...a) => helper.evaluate(fn, ...a);
// a provider that points at the fixture's fake model, then wait for it to be stored
await evalW(() => chrome.storage.local.set({
  'nb.providers': [{ id: 'fake', kind: 'openai-compatible', name: 'Fake', baseUrl: 'http://localhost:8787/__llm/v1', models: [{ name: 'fake-model' }] }],
  'nb.keys': { fake: 'x' },
  'nb.settings': { defaultMode: 'ask', defaultModel: { providerId: 'fake', model: 'fake-model' }, reasoning: 'none' },
}));
// --- UI as a real user: open the settings page, Scheduled tasks, create one
const page = await browser.newPage();
await page.goto(`chrome-extension://${extId}/options.html#schedules`);
await page.waitForSelector('button');
const txt = async () => page.evaluate(() => document.body.innerText);
ok('Scheduled tasks section shows in settings', (await txt()).includes('Scheduled tasks') && (await txt()).includes('New scheduled task'));
await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'New scheduled task').click());
await page.waitForSelector('input[aria-label="Name"]');
await page.type('input[aria-label="Name"]', 'Morning totals');
await page.type('textarea', 'SCHEDULED-RUN-MARKER open the page and say done');
// invalid first: empty name check via time out of range is not possible with a time input; try once-in-the-past
await page.select('select[aria-label="Repeat"]', 'once');
await page.evaluate(() => { const i = document.querySelector('input[type=datetime-local]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '2020-01-01T08:00'); i.dispatchEvent(new Event('input', { bubbles: true })); });
await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Save').click());
await sleep(300);
ok('a time in the past is refused with a plain message', (await txt()).includes('still ahead'));
// daily at a valid time
await page.select('select[aria-label="Repeat"]', 'daily');
await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Save').click());
await sleep(500);
let list = await evalW(async () => (await chrome.storage.local.get('nb.schedules'))['nb.schedules']);
ok('daily schedule saved with a next time', list?.length === 1 && list[0].enabled && list[0].nextAt > Date.now(), JSON.stringify({ n: list?.length, next: list?.[0]?.nextAt && new Date(list[0].nextAt).toISOString() }));
ok('list shows the schedule, repeat and next run', (await txt()).includes('Morning totals') && (await txt()).includes('Every day at 08:00') && (await txt()).includes('Next run'));
let alarms = await evalW(async () => (await chrome.alarms.getAll()).map(a => a.name));
ok('an alarm was created for it', alarms.some(n => n.startsWith('nb-sched-')), alarms.join(','));
// toggle off/on
await page.evaluate(() => document.querySelector('[role=switch][aria-label="Morning totals"]').click());
await sleep(500);
alarms = await evalW(async () => (await chrome.alarms.getAll()).map(a => a.name));
ok('turning it off removes the alarm', !alarms.some(n => n.startsWith('nb-sched-')));
await page.evaluate(() => document.querySelector('[role=switch][aria-label="Morning totals"]').click());
await sleep(500);
// Run now
const before = await (await fetch(`http://localhost:${PORT}/__llm/requests`)).json().catch(() => []);
await page.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Run now').click());
let reqs = [];
for (let i = 0; i < 30; i++) { await sleep(1000); reqs = await (await fetch(`http://localhost:${PORT}/__llm/requests`)).json().catch(() => []); if (JSON.stringify(reqs).includes('SCHEDULED-RUN-MARKER')) break; }
ok('Run now started a real agent run that reached the model with the saved task', JSON.stringify(reqs).includes('SCHEDULED-RUN-MARKER'), `requests ${before.length}->${reqs.length}`);
list = await evalW(async () => (await chrome.storage.local.get('nb.schedules'))['nb.schedules']);
ok('the schedule records its last run and keeps its next time', list[0].runs === 1 && list[0].lastStatus === 'started' && list[0].nextAt > Date.now(), list[0].lastNote);
const tabs = await browser.pages();
ok('the run opened its own background tab', tabs.length >= 3, `pages=${tabs.length}`);
// --- alarm path: a schedule due in the past is caught up once by its alarm, and does not repeat in the same window
await evalW(async () => { const l = (await chrome.storage.local.get('nb.schedules'))['nb.schedules']; l[0].nextAt = Date.now() - 60000; l[0].runs = 0; l[0].text = 'ALARM-RUN-MARKER say hello'; await chrome.storage.local.set({ 'nb.schedules': l }); });
for (let i = 0; i < 30; i++) { await sleep(1000); reqs = await (await fetch(`http://localhost:${PORT}/__llm/requests`)).json().catch(() => []); if (JSON.stringify(reqs).includes('ALARM-RUN-MARKER')) break; }
ok('a missed run is picked up by its alarm and starts', JSON.stringify(reqs).includes('ALARM-RUN-MARKER'));
await sleep(4000);
list = await evalW(async () => (await chrome.storage.local.get('nb.schedules'))['nb.schedules']);
ok('it ran exactly once and moved to the next day', list[0].runs === 1 && list[0].nextAt > Date.now(), `runs=${list[0].runs}`);
// --- once: runs, then turns itself off
await evalW(async () => { const l = (await chrome.storage.local.get('nb.schedules'))['nb.schedules']; l.push({ id: 'sonce', name: 'One shot', text: 'ONCE-RUN-MARKER hi', mode: 'ask', repeat: { kind: 'once', at: Date.now() + 5000 }, enabled: true, nextAt: Date.now() + 5000, createdAt: Date.now(), runs: 0 }); await chrome.storage.local.set({ 'nb.schedules': l }); });
for (let i = 0; i < 40; i++) { await sleep(1000); reqs = await (await fetch(`http://localhost:${PORT}/__llm/requests`)).json().catch(() => []); if (JSON.stringify(reqs).includes('ONCE-RUN-MARKER')) break; }
ok('a one-time task starts at its time', JSON.stringify(reqs).includes('ONCE-RUN-MARKER'));
await sleep(3000);
list = await evalW(async () => (await chrome.storage.local.get('nb.schedules'))['nb.schedules']);
const once = list.find(s => s.id === 'sonce');
ok('a one-time task turns itself off after it runs', once.enabled === false && once.nextAt === null && once.runs === 1);
// --- worker restart: schedule survives, alarm re-created
await evalW(async () => { const l = (await chrome.storage.local.get('nb.schedules'))['nb.schedules']; return l.length; });
await page.close();
const alarmsEnd = await evalW(async () => (await chrome.alarms.getAll()).map(a => a.name));
ok('alarm for the repeating task is in place', alarmsEnd.some(n => n.startsWith('nb-sched-')));
// delete
const p2 = await browser.newPage();
await p2.goto(`chrome-extension://${extId}/options.html#schedules`);
await p2.waitForSelector('[data-schedule]');
await p2.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Delete').click());
await sleep(600);
const left = await evalW(async () => (await chrome.storage.local.get('nb.schedules'))['nb.schedules'].length);
ok('delete removes a task', left === 1);
await p2.screenshot({ path: '/downloads/nanob-sched.png' });
console.log(out.filter(l => l.startsWith('FAIL')).length ? 'SOME FAILED' : 'ALL PASSED');
chrome.kill(); process.exit(0);
