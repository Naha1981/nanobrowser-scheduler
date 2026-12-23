// Proof of the control bridge end to end: a real Chrome, the built extension loaded, a job queued on the live queue, and
// the extension's own poller opening the tab, reading the page and sending the answer and a screenshot back.
import { readFileSync, writeFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const WORKER = process.env.BRIDGE_URL || 'https://naha-browser-bridge.pages.dev';
const KEY = readFileSync('/tmp/bridge_key', 'utf8').trim();
const DIST = '/tmp/nbbuild/dist';

const auth = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' };
const say = (...a) => console.log('[proof]', ...a);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    `--disable-extensions-except=${DIST}`,
    `--load-extension=${DIST}`,
    '--window-size=1280,900',
  ],
});

try {
  const target = await browser.waitForTarget(t => t.type() === 'service_worker', { timeout: 45000 });
  say('service worker:', target.url());
  const worker = await target.worker();

  const version = await worker.evaluate(() => chrome.runtime.getManifest().version);
  say('extension version:', version);

  // Connect it the way the popup does: the queue address, the key, and listening on.
  await worker.evaluate(
    cfg => chrome.storage.local.set({ 'nb.bridge': cfg }),
    { enabled: true, workerUrl: WORKER, key: KEY, deviceName: 'proof chrome', pollSeconds: 5 },
  );
  say('bridge connected in the extension');

  // Queue the job the way Instinct would.
  const created = await (
    await fetch(`${WORKER}/jobs`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        label: 'proof: build id',
        instruction: 'Open https://claimtrace.nahalabs.co.za and read the build id from /api/health',
        action: [
          { kind: 'open', url: 'https://claimtrace.nahalabs.co.za' },
          { kind: 'open', url: 'https://claimtrace.nahalabs.co.za/api/health', read: true },
        ],
      }),
    })
  ).json();
  const id = created.job.id;
  say('queued', id);

  let job = null;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const body = await (await fetch(`${WORKER}/jobs/${id}`, { headers: auth })).json();
    job = body.job;
    if (i % 3 === 0) say('status', job.status);
    if (['done', 'failed', 'stopped'].includes(job.status)) break;
  }

  say('final status:', job.status);
  say('answer:', (job.answer || job.error || '').slice(0, 1200));
  say('screenshot url:', job.screenshotUrl || 'none');
  if (job.screenshotUrl) {
    const png = await fetch(job.screenshotUrl);
    const bytes = Buffer.from(await png.arrayBuffer());
    writeFileSync('/tmp/proof-shot.jpg', bytes);
    say('screenshot bytes:', bytes.length, png.headers.get('content-type'));
  }
  const status = await worker.evaluate(() => chrome.storage.local.get('nb.bridge.status'));
  say('extension state:', JSON.stringify(status['nb.bridge.status']).slice(0, 400));
} finally {
  await browser.close();
}
