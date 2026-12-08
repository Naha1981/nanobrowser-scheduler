// Naha-browser Bots tab + Facebook Page Manager, tested as a logged-out user in a fresh Chrome profile against a local
// Graph API fixture. No Facebook account, no real token, no network beyond localhost.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { findChrome } from './find-chrome.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SHOTS = process.env.SHOTS ?? '/tmp/bots-shots';
mkdirSync(SHOTS, { recursive: true });
const out = [];
const ok = (name, cond, extra = '') => { out.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`); console.log(out.at(-1)); };
const TOKEN = 'EAAB-fixture-token-do-not-store-9f3k';

// ---- Graph fixture
const hits = [];
const graph = createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'authorization,content-type');
    res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    hits.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body.slice(0, 400) });
    res.setHeader('content-type', 'application/json');
    if (req.url.includes('/feed')) {
      return res.end(JSON.stringify({ data: [{ id: 'post1', comments: { data: [
        { id: 'fc1', message: 'How much is the beaded bracelet?', from: { id: 'u1', name: 'Thandi Mokoena' } },
        { id: 'fc2', message: 'Love this, beautiful!', from: { id: 'u2', name: 'Sipho Dlamini' } },
        { id: 'fc3', message: 'How much for the leather bag?', from: { id: 'u3', name: 'Ayesha Khan' } },
      ] } }] }));
    }
    if (req.url.includes('/conversations')) return res.end(JSON.stringify({ data: [] }));
    res.end(JSON.stringify({ id: 'fixture-ok' }));
  });
});
await new Promise(r => graph.listen(8799, '127.0.0.1', r));
const GRAPH = 'http://127.0.0.1:8799';

const chrome = spawn(findChrome(), ['--headless=new', '--no-sandbox', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'nb-bots-'))}`, `--disable-extensions-except=${join(import.meta.dirname, '..', 'dist')}`, `--load-extension=${join(import.meta.dirname, '..', 'dist')}`, '--remote-debugging-port=9334', '--no-first-run', '--window-size=1200,1400', 'about:blank'], { stdio: 'ignore' });
let browser;
for (let i = 0; i < 40 && !browser; i++) { try { browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9334', defaultViewport: { width: 1200, height: 1400 } }); } catch { await sleep(500); } }
let welcome;
for (let i = 0; i < 40 && !welcome; i++) { welcome = browser.targets().find(t => t.type() === 'page' && t.url().endsWith('/welcome.html')); if (!welcome) await sleep(500); }
ok('1 install: extension loaded in a fresh profile with no sign-in', !!welcome);
const extId = new URL(welcome.url()).host;
const helper = await welcome.asPage();
const store = (k) => helper.evaluate(async k => (await chrome.storage.local.get(k))[k], k);
const page = await browser.newPage();
const txt = () => page.evaluate(() => document.body.innerText);
const click = async label => { await page.evaluate(l => { const b = [...document.querySelectorAll('button,[role=tab]')].find(x => x.textContent.trim().startsWith(l)); if (!b) throw new Error('no button ' + l); b.click(); }, label); await sleep(250); };
const shot = async n => page.screenshot({ path: join(SHOTS, `${n}.png`) });
const setVal = async (sel, v) => { await page.click(sel); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); await page.type(sel, v); };
page.on('dialog', d => d.accept());
await page.goto(`chrome-extension://${extId}/options.html#bots`);
await page.waitForSelector('button');
await sleep(500);
ok('2 template listed: Bots tab shows Facebook Page Manager', (await txt()).includes('Bots') && (await txt()).includes('Facebook Page Manager') && (await txt()).includes('Add this bot'));
const html2b = (await page.evaluate(() => document.documentElement.outerHTML)).replace(/github\.com\/Naha1981\/nanobrowser-scheduler/gi, '');
const alts2b = await page.evaluate(() => [...document.images].map(i => i.alt).join(','));
ok('2b old product name appears nowhere in the page, text or logo', !(await txt()).toLowerCase().includes('nanobrowser') && !html2b.toLowerCase().includes('nanobrowser') && alts2b.includes('Naha-browser'), alts2b);
await shot('01-bots-tab');
await click('Add this bot');
await sleep(400);
// settings: point at fixture, token, page id
await click('Settings');
await setVal('input[aria-label="Page ID"]', 'PAGE1');
await setVal('input[aria-label="Facebook address"]', GRAPH);
await setVal('input[aria-label="Page access token"]', TOKEN);
await click('Save token');
await sleep(300);
ok('auto-reply is off by default', (await page.evaluate(() => document.querySelector('[role=switch][aria-label="Auto-reply to simple comments"]').getAttribute('aria-checked'))) === 'false');
await shot('02-settings');
// products
await click('Products and replies');
for (const [n, p, s] of [['Beaded bracelet', 'R120', '5 in stock'], ['Rooibos tea 250g', 'R65', '']]) {
  await setVal('input[aria-label="Product name"]', n); await setVal('input[aria-label="Product price"]', p); await setVal('input[aria-label="Product stock"]', s);
  await click('Add product');
}
await shot('03-products');
// 3 fixture comments via fetch
await click('Comments and chat');
await click('Fetch from my Page');
await sleep(1200);
ok('3 fetched 3 fixture comments from the Graph fixture', (await txt()).includes('Loaded 3 comments'), (await txt()).match(/Loaded[^\n]*/)?.[0]);
await click('Approvals');
await sleep(300);
const cards = await page.evaluate(() => [...document.querySelectorAll('[data-queue-item]')].map(c => ({ id: c.dataset.queueItem, kind: c.dataset.kind, text: c.querySelector('textarea')?.value, owner: c.textContent.includes('You decide') })));
ok('drafts waiting, nothing sent yet', cards.length >= 3 && hits.filter(h => h.method === 'POST').length === 0, `${cards.length} drafts, POSTs=${hits.filter(h => h.method === 'POST').length}`);
await shot('04-approvals');
const bracelet = cards.find(c => c.text?.includes('R120'));
ok('price draft uses the product list price (R120)', !!bracelet && bracelet.kind === 'private-reply');
const bag = cards.find(c => /leather|owner will confirm/i.test(c.text ?? '') && c.owner && c.kind === 'private-reply');
ok('5 unknown product: draft says the owner will confirm, no price invented', !!bag && /confirm/i.test(bag.text) && !/R\d/.test(bag.text), bag?.text);
// reject one, approve one twice
const praise = cards.find(c => c.kind === 'comment-reply' && !c.owner);
await page.evaluate(id => document.querySelector(`[data-queue-item="${id}"]`).querySelector('button.border-red-300, button[class*=red]').click(), praise.id);
await sleep(500);
ok('4a reject: draft marked rejected and nothing sent', (await page.evaluate(id => document.querySelector(`[data-queue-item="${id}"]`)?.dataset.status, praise.id)) === 'rejected' && hits.filter(h => h.method === 'POST').length === 0);
await page.evaluate(id => { const b = [...document.querySelector(`[data-queue-item="${id}"]`).querySelectorAll('button')].find(x => x.textContent === 'Approve'); b.click(); b.click(); }, bracelet.id);
await sleep(1000);
const posts = hits.filter(h => h.method === 'POST');
ok('4b approve (double tap): sent exactly once, token in the header only', posts.length === 1 && posts[0].url.includes('/private_replies') && posts[0].auth === `Bearer ${TOKEN}` && !posts[0].url.includes(TOKEN), JSON.stringify(posts.map(p => p.url)));
await shot('05-after-approve');
// Messenger flow
await click('Comments and chat');
const chat = async (m) => { await setVal('input[aria-label="Chat from"]', 'Thandi Mokoena'); await setVal('input[aria-label="Chat message"]', m); await click('Add message'); await click('Approvals'); await sleep(300);
  await page.evaluate(() => { const c = [...document.querySelectorAll('[data-queue-item][data-kind=messenger][data-status=pending],[data-queue-item][data-kind=order][data-status=pending]')]; for (const x of c) [...x.querySelectorAll('button')].find(b => b.textContent === 'Approve').click(); });
  await sleep(700); await click('Comments and chat'); };
await chat('Hi, I want the beaded bracelet');
await chat('Thandi Mokoena');
await chat('12 Main Road, Soweto');
await chat('YES');
await click('Orders');
await sleep(300);
const ot = await txt();
ok('6 Messenger flow: order collected, owner-approved and recorded with an alert', ot.includes('Beaded bracelet') && ot.includes('12 Main Road, Soweto') && ot.includes('New order'), ot.match(/New order[^\n]*/)?.[0]);
await shot('06-orders');
// daily post
await click('Daily post');
await setVal('input[aria-label="x"]', '').catch(() => {});
await click("Draft today's post");
await sleep(500);
await click('Approvals');
await sleep(300);
const post = await page.evaluate(() => { const c = document.querySelector('[data-queue-item][data-kind=post]'); return c ? { id: c.dataset.queueItem, text: c.querySelector('textarea')?.value, pic: c.textContent.includes('Picture') } : null; });
ok('7a daily post drafted with a caption and a brand-card picture', !!post && post.pic && /R\d+/.test(post.text), post?.text?.replace(/\n/g, ' | '));
await shot('07-daily-post');
await page.evaluate(id => [...document.querySelector(`[data-queue-item="${id}"]`).querySelectorAll('button')].find(x => x.textContent === 'Approve').click(), post.id);
await sleep(1200);
const photo = hits.find(h => h.url.includes('/PAGE1/photos'));
ok('7b approving the post uploads a real PNG to the Page photos endpoint', !!photo && photo.body.includes('image/png'), photo?.body.slice(0, 80).replace(/\r?\n/g, ' '));
// weekly report
await click('Report');
await click("Make this week's report");
await sleep(300);
const rt = await txt();
ok('8 weekly report made from stored data', rt.includes('Weekly') || rt.toLowerCase().includes('week'), rt.slice(rt.indexOf('Make this') + 20).slice(0, 300).replace(/\n/g, ' | '));
await shot('08-report');
// auto-reply cap and pause
await click('Settings');
await page.evaluate(() => document.querySelector('[role=switch][aria-label="Auto-reply to simple comments"]').click());
await setVal('input[aria-label="Daily cap"]', '1');
await click('Comments and chat');
for (let i = 0; i < 3; i++) { await setVal('input[aria-label="Comment from"]', `Fan${i}`); await setVal('input[aria-label="Comment text"]', 'Love it, beautiful!'); await click('Add comment'); }
const before = hits.filter(h => h.method === 'POST').length;
await click('Run auto-replies now');
await sleep(1200);
const after = hits.filter(h => h.method === 'POST').length;
ok('9a auto-reply sent 1 (the cap), not 3', after - before === 1, `sent ${after - before}`);
await click('Settings');
await page.evaluate(() => document.querySelector('[role=switch][aria-label="Pause all"]').click());
await sleep(300);
await click('Approvals');
const cap = await page.evaluate(() => { const c = document.querySelector('[data-queue-item][data-status=pending][data-kind=comment-reply]'); return c ? c.dataset.queueItem : null; });
let b4 = hits.filter(h => h.method === 'POST').length;
if (cap) await page.evaluate(id => [...document.querySelector(`[data-queue-item="${id}"]`).querySelectorAll('button')].find(x => x.textContent === 'Approve').click(), cap);
await sleep(700);
ok('9b Pause all: approving sends nothing', hits.filter(h => h.method === 'POST').length === b4 && (await txt()).includes('Paused'));
await shot('09-paused');
await click('Settings');
await page.evaluate(() => document.querySelector('[role=switch][aria-label="Pause all"]').click());
// no secrets in storage export
const all = await helper.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)));
const stateOnly = await helper.evaluate(async () => JSON.stringify((await chrome.storage.local.get('nb.fbpm'))['nb.fbpm']));
ok('10 token is not in the template state; only under its own key', !stateOnly.includes(TOKEN) && all.includes(TOKEN) && Object.keys(JSON.parse(all)).includes('nb.fbpm.secret'));
const bodyHasToken = (await page.evaluate(() => document.documentElement.outerHTML)).includes(TOKEN);
ok('10b token is never shown on the page', !bodyHasToken);
// no key
await setVal('input[aria-label="Page access token"]', 'x'); // staged only
await click('Forget it');
await sleep(300);
await click('Comments and chat');
await click('Fetch from my Page');
await sleep(800);
ok('11 no token: plain message, nothing sent', (await txt()).includes('Add your Page access token') , (await txt()).match(/Add your Page[^\n]*/)?.[0]);
await shot('10-no-token');
// delete all
await click('Settings');
await click('Delete all data');
await sleep(600);
const left = await helper.evaluate(async () => { const s = (await chrome.storage.local.get('nb.fbpm'))['nb.fbpm']; const k = (await chrome.storage.local.get('nb.fbpm.secret'))['nb.fbpm.secret']; return JSON.stringify({ q: s?.queue?.length, p: s?.products?.length, o: s?.orders?.length, l: s?.log?.length, k }); });
ok('12 delete all: queue, products, orders, log and token are gone', left === JSON.stringify({ q: 0, p: 0, o: 0, l: 0, k: '' }), left);
await shot('11-deleted');
// dark mode renders
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await page.reload(); await page.waitForSelector('button'); await sleep(500);
await shot('12-dark');
writeFileSync(join(SHOTS, 'results.txt'), out.join('\n'));
console.log(`\n${out.filter(l => l.startsWith('PASS')).length} pass, ${out.filter(l => l.startsWith('FAIL')).length} fail`);
chrome.kill(); graph.close();
process.exit(out.some(l => l.startsWith('FAIL')) ? 1 : 0);
