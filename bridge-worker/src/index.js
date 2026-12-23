// Naha-browser control bridge, built by NahaLabs.
//
// A small queue between an Instinct job and Naha-browser on the person's own computer. The extension asks for a job
// every few seconds while Chrome is open, runs it in the person's own browser, and posts back the status, the answer
// and a screenshot. Nothing about the person's accounts, cookies or passwords passes through here: the extension does
// the work locally, so a job holds an instruction and a result holds text and one picture.
//
// Every route but /health needs the shared key (Authorization: Bearer <key>), so a stranger can neither queue a job nor
// read one. The key lives in the extension's settings and in this Worker's secret, never in the repository.

const SERVICE = 'Naha-browser control bridge';
const VERSION = '1.0.0';
const MAX_BODY = 3_000_000; // a screenshot rides in a result body
const STALE_MS = 5 * 60 * 1000; // a run with no word for this long goes back to the queue
const MAX_ANSWER = 20_000;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const now = () => Date.now();
const id = () => 'job_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);

// A screenshot link anyone with the job's address can open needs no key, but it is not guessable: the token is made from
// the job's id and the key, so only this Worker and the extension can produce it.
async function shotToken(env, jobId) {
  const bytes = new TextEncoder().encode(`${env.BRIDGE_KEY || ''}:${jobId}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest).slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function shotUrl(env, jobId, origin) {
  return `${origin}/jobs/${jobId}/screenshot?t=${await shotToken(env, jobId)}`;
}

const row = r =>
  r && {
    id: r.id,
    instruction: r.instruction,
    startUrl: r.start_url || null,
    action: r.action ? JSON.parse(r.action) : null,
    mode: r.mode,
    label: r.label || null,
    status: r.status,
    device: r.device || null,
    answer: r.answer || null,
    error: r.error || null,
    steps: r.steps ? JSON.parse(r.steps) : [],
    approval: r.approval ? JSON.parse(r.approval) : null,
    hasScreenshot: !!r.screenshot,
    screenshotUrl: null,
    createdAt: r.created_at,
    claimedAt: r.claimed_at || null,
    finishedAt: r.finished_at || null,
    seenAt: r.seen_at || null,
  };

function authorised(request, env) {
  const header = request.headers.get('authorization') || '';
  const given = header.replace(/^Bearer\s+/i, '').trim();
  const key = (env.BRIDGE_KEY || '').trim();
  if (!key || !given) return false;
  // Same length and same bytes, compared without an early exit.
  if (given.length !== key.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error('body too large');
  if (!text) return {};
  return JSON.parse(text);
}

async function nextJob(env, device) {
  // A run whose extension went away (Chrome closed, the laptop slept) goes back to the queue so it is not lost.
  await env.DB.prepare(
    `UPDATE jobs SET status='queued', claimed_at=NULL, device=NULL
     WHERE status IN ('running') AND (seen_at IS NULL OR seen_at < ?)`,
  )
    .bind(now() - STALE_MS)
    .run();
  const claimed = await env.DB.prepare(
    `UPDATE jobs SET status='running', claimed_at=?, seen_at=?, device=?
     WHERE id = (SELECT id FROM jobs WHERE status='queued' ORDER BY created_at LIMIT 1)
     RETURNING *`,
  )
    .bind(now(), now(), device || null)
    .first();
  return claimed ? row(claimed) : null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (path === '/health')
      return json({ ok: true, service: SERVICE, version: VERSION, time: new Date().toISOString() });
    const tokenOk = url.searchParams.get('t') && (await shotToken(env, (path.match(/^\/jobs\/([A-Za-z0-9_]+)\/screenshot$/) || [])[1] || ''));
    const withToken = url.searchParams.get('t') && tokenOk === url.searchParams.get('t') && /^\/jobs\/[A-Za-z0-9_]+\/screenshot$/.test(path);
    if (!authorised(request, env) && !withToken) return json({ error: 'unauthorised' }, 401);

    try {
      // Queue a job. `instruction` is what to do in words; `action` asks for one tab step by name.
      if (path === '/jobs' && request.method === 'POST') {
        const body = await readBody(request);
        const instruction = String(body.instruction || '').trim();
        const action = body.action && typeof body.action === 'object' ? body.action : null;
        if (!instruction && !action) return json({ error: 'instruction or action is required' }, 400);
        if (instruction.length > 8000) return json({ error: 'instruction is too long' }, 400);
        const mode = body.mode === 'auto' ? 'auto' : 'ask';
        const jobId = id();
        await env.DB.prepare(
          `INSERT INTO jobs (id, instruction, start_url, action, mode, label, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)`,
        )
          .bind(
            jobId,
            instruction,
            body.startUrl ? String(body.startUrl) : null,
            action ? JSON.stringify(action) : null,
            mode,
            body.label ? String(body.label).slice(0, 120) : null,
            now(),
          )
          .run();
        const created = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(jobId).first();
        return json({ job: { ...row(created), screenshotUrl: null } }, 201);
      }

      // The extension's poll: claim the oldest waiting job, or say there is none.
      if (path === '/jobs/next' && request.method === 'GET') {
        const job = await nextJob(env, url.searchParams.get('device'));
        if (!job) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
        return json({ job: { ...job, screenshotUrl: job.hasScreenshot ? await shotUrl(env, job.id, url.origin) : null } });
      }

      if (path === '/jobs' && request.method === 'GET') {
        const limit = Math.min(Number(url.searchParams.get('limit') || 20), 100);
        const rows = await env.DB.prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?').bind(limit).all();
        return json({
          count: rows.results.length,
          jobs: await Promise.all(
            rows.results.map(async r => ({ ...row(r), screenshotUrl: r.screenshot ? await shotUrl(env, r.id, url.origin) : null })),
          ),
        });
      }

      const match = path.match(/^\/jobs\/([A-Za-z0-9_]+)(\/[a-z]+)?$/);
      if (match) {
        const jobId = match[1];
        const part = match[2] || '';
        const current = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(jobId).first();
        if (!current) return json({ error: 'no such job' }, 404);

        if (part === '' && request.method === 'GET')
          return json({
            job: { ...row(current), screenshotUrl: current.screenshot ? await shotUrl(env, jobId, url.origin) : null },
          });

        // The picture itself, so a link to it opens in a browser.
        if (part === '/screenshot' && request.method === 'GET') {
          if (!current.screenshot) return json({ error: 'no screenshot' }, 404);
          const base64 = current.screenshot.replace(/^data:[^,]*,/, '');
          const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
          return new Response(bytes, {
            headers: {
              'content-type': current.screenshot_type || 'image/jpeg',
              'cache-control': 'no-store',
              'content-disposition': `inline; filename="${jobId}.jpg"`,
            },
          });
        }

        // The extension's word on a job: running, needs approval, done or failed.
        if (part === '/result' && request.method === 'POST') {
          const body = await readBody(request);
          const status = String(body.status || '');
          if (!['running', 'needs_approval', 'done', 'failed', 'stopped'].includes(status))
            return json({ error: 'unknown status' }, 400);
          const answer = body.answer ? String(body.answer).slice(0, MAX_ANSWER) : null;
          const error = body.error ? String(body.error).slice(0, 2000) : null;
          const approval = body.approval ? JSON.stringify(body.approval).slice(0, 4000) : null;
          const steps = body.steps ? JSON.stringify(body.steps).slice(0, 8000) : current.steps;
          const shot = typeof body.screenshot === 'string' && body.screenshot.startsWith('data:image/') ? body.screenshot : null;
          const shotType = shot ? shot.slice(5, shot.indexOf(';')) : null;
          const finished = ['done', 'failed', 'stopped'].includes(status) ? now() : null;
          await env.DB.prepare(
            `UPDATE jobs SET status=?, seen_at=?, answer=COALESCE(?, answer), error=COALESCE(?, error),
               approval=COALESCE(?, approval), steps=COALESCE(?, steps), screenshot=COALESCE(?, screenshot),
               screenshot_type=COALESCE(?, screenshot_type), finished_at=COALESCE(?, finished_at)
             WHERE id=?`,
          )
            .bind(status, now(), answer, error, approval, steps, shot, shotType, finished, jobId)
            .run();
          const updated = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(jobId).first();
          return json({
            job: { ...row(updated), screenshotUrl: updated.screenshot ? await shotUrl(env, jobId, url.origin) : null },
          });
        }

        // Take a job back (a queued one is dropped; a running one is told to stop when the extension next looks).
        if (part === '/cancel' && request.method === 'POST') {
          await env.DB.prepare(`UPDATE jobs SET status='stopped', finished_at=?, seen_at=? WHERE id=? AND status IN ('queued','running','needs_approval')`)
            .bind(now(), now(), jobId)
            .run();
          const updated = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(jobId).first();
          return json({ job: { ...row(updated), screenshotUrl: null } });
        }
      }

      return json({ error: 'not found' }, 404);
    } catch (error) {
      return json({ error: String((error && error.message) || error).slice(0, 300) }, 400);
    }
  },
};
