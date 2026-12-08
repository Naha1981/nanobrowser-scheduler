var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// worker.js
var ADMINS = ["naha.thabiso@gmail.com", "thabiso@nahalabs.co.za", "nahalabs@gmail.com"];
var CODE_TTL = 10 * 60 * 1e3;
var SESSION_TTL = 30 * 864e5;
function json(obj, status = 200, extraHeaders) {
  return new Response(JSON.stringify(obj), { status, headers: Object.assign({ "content-type": "application/json", "cache-control": "no-store" }, extraHeaders || {}) });
}
__name(json, "json");
async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256, "sha256");
function tooBig(request, max = 65536) {
  return Number(request.headers.get("content-length") || 0) > max;
}
__name(tooBig, "tooBig");
var buckets = /* @__PURE__ */ new Map();
function limited(request, key, perHour) {
  const ip = request.headers.get("cf-connecting-ip") || "x";
  const k = key + ":" + ip;
  const now = Date.now();
  const b = (buckets.get(k) || []).filter((t) => now - t < 36e5);
  if (b.length >= perHour) return true;
  b.push(now);
  buckets.set(k, b);
  return false;
}
__name(limited, "limited");
async function setting(env, k) {
  const row = await env.WALL.prepare("SELECT v FROM academy_settings WHERE k = ?").bind(k).first().catch(() => null);
  return row ? row.v : null;
}
__name(setting, "setting");
function sessionEmail(request) {
  const m = /na_session=([^;]+)/.exec(request.headers.get("cookie") || "");
  return m ? m[1] : null;
}
__name(sessionEmail, "sessionEmail");
async function me(request, env) {
  const tok = sessionEmail(request);
  if (!tok) return null;
  const th = await sha256(tok);
  const row = await env.WALL.prepare("SELECT email, expires_ts FROM academy_sessions WHERE token_hash = ?").bind(th).first().catch(() => null);
  if (!row || row.expires_ts < Date.now()) return null;
  return row.email;
}
__name(me, "me");
async function sendCode(env, email, site) {
  const rk = await setting(env, "resend_api_key");
  if (!rk) return { ok: false, error: "no_mailer" };
  const code = String(Math.floor(1e5 + Math.random() * 9e5));
  const hash = await sha256(code + ":" + email);
  await env.WALL.prepare("INSERT INTO academy_auth (email, code_hash, expires_ts, tries) VALUES (?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash, expires_ts=excluded.expires_ts, tries=0").bind(email, hash, Date.now() + CODE_TTL).run();
  const rs = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "authorization": "Bearer " + rk, "content-type": "application/json" },
    body: JSON.stringify({
      from: "NahaLabs Academy <academy@nahalabs.co.za>",
      to: [email],
      subject: code + " is your NahaLabs Academy sign-in code",
      text: "Your NahaLabs Academy sign-in code is " + code + ". It works for 10 minutes. If you did not ask for it, ignore this email. - NahaLabs Academy (" + site + ")"
    })
  });
  if (!rs.ok) return { ok: false, error: "mail_" + rs.status };
  return { ok: true };
}
__name(sendCode, "sendCode");
var worker_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/auth/start" && request.method === "POST") {
        if (tooBig(request, 4096)) return json({ ok: false }, 413);
        if (limited(request, "acauth", 30)) return json({ ok: false, throttled: true }, 429);
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false }, 400);
        }
        const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
        if (!/^[^@\s]{1,100}@[^@\s]{1,100}\.[^@\s]{2,}$/.test(email)) return json({ ok: false, error: "bad_email" }, 400);
        const r = await sendCode(env, email, url.origin);
        if (!r.ok) return json(r, 502);
        return json({ ok: true });
      }
      if (url.pathname === "/api/auth/verify" && request.method === "POST") {
        if (tooBig(request, 4096)) return json({ ok: false }, 413);
        if (limited(request, "acverify", 60)) return json({ ok: false, throttled: true }, 429);
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false }, 400);
        }
        const email = String(body.email || "").trim().toLowerCase().slice(0, 200);
        const code = String(body.code || "").trim();
        const row = await env.WALL.prepare("SELECT code_hash, expires_ts, tries FROM academy_auth WHERE email = ?").bind(email).first();
        if (!row || !row.code_hash || row.expires_ts < Date.now() || row.tries >= 8) return json({ ok: false, error: "bad_code" }, 401);
        const hash = await sha256(code + ":" + email);
        if (hash !== row.code_hash) {
          await env.WALL.prepare("UPDATE academy_auth SET tries = tries + 1 WHERE email = ?").bind(email).run();
          return json({ ok: false, error: "bad_code" }, 401);
        }
        await env.WALL.prepare("DELETE FROM academy_auth WHERE email = ?").bind(email).run();
        const name = String(body.name || "").trim().slice(0, 80);
        await env.WALL.prepare('INSERT INTO academy_users (email, name, created_ts) VALUES (?,?,?) ON CONFLICT(email) DO UPDATE SET name = CASE WHEN excluded.name != "" THEN excluded.name ELSE academy_users.name END').bind(email, name, Date.now()).run();
        const token = crypto.randomUUID() + crypto.randomUUID();
        const th = await sha256(token);
        await env.WALL.prepare("INSERT INTO academy_sessions (token_hash, email, created_ts, expires_ts) VALUES (?,?,?,?)").bind(th, email, Date.now(), Date.now() + SESSION_TTL).run();
        return json({ ok: true, email }, 200, { "set-cookie": "na_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + 30 * 86400 });
      }
      if (url.pathname === "/api/auth/logout" && request.method === "POST") {
        const m = /na_session=([^;]+)/.exec(request.headers.get("cookie") || "");
        if (m) await env.WALL.prepare("DELETE FROM academy_sessions WHERE token_hash = ?").bind(await sha256(m[1])).run().catch(() => null);
        return json({ ok: true }, 200, { "set-cookie": "na_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
      }
      if (url.pathname === "/api/me" && request.method === "GET") {
        const email = await me(request, env);
        if (!email) return json({ ok: false }, 401);
        const u = await env.WALL.prepare("SELECT name FROM academy_users WHERE email = ?").bind(email).first().catch(() => null);
        return json({ ok: true, email, name: u ? u.name : "", admin: ADMINS.includes(email) });
      }
      if (url.pathname === "/api/content" && request.method === "GET") {
        const email = await me(request, env);
        const lessons = await env.WALL.prepare("SELECT id, course, title, body, video_url, file_url, sort FROM academy_lessons ORDER BY course, sort, created_ts").all();
        if (!email) return json({ ok: true, guest: true, lessons: lessons.results || [], progress: [] });
        const prog = await env.WALL.prepare("SELECT lesson_id, done_ts FROM academy_progress WHERE email = ?").bind(email).all();
        return json({ ok: true, lessons: lessons.results || [], progress: (prog.results || []).map((r) => r.lesson_id) });
      }
      if (url.pathname === "/api/progress" && request.method === "POST") {
        const email = await me(request, env);
        if (!email) return json({ ok: false }, 401);
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false }, 400);
        }
        const lid = String(body.lessonId || "").slice(0, 64);
        const undo = !!body.undo;
        if (!lid) return json({ ok: false }, 400);
        if (undo) await env.WALL.prepare("DELETE FROM academy_progress WHERE email = ? AND lesson_id = ?").bind(email, lid).run();
        else await env.WALL.prepare("INSERT OR IGNORE INTO academy_progress (email, lesson_id, done_ts) VALUES (?,?,?)").bind(email, lid, Date.now()).run();
        return json({ ok: true });
      }
      if (url.pathname === "/api/posts" && request.method === "GET") {
        const email = await me(request, env);
        if (!email) return json({ ok: false }, 401);
        const course = String(url.searchParams.get("course") || "").slice(0, 120);
        const rows = await env.WALL.prepare("SELECT id, email, name, body, ts FROM academy_posts WHERE course = ? ORDER BY ts DESC LIMIT 100").bind(course).all();
        return json({ ok: true, posts: rows.results || [] });
      }
      if (url.pathname === "/api/posts" && request.method === "POST") {
        const email = await me(request, env);
        if (!email) return json({ ok: false }, 401);
        if (limited(request, "acposts", 60)) return json({ ok: false, throttled: true }, 429);
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false }, 400);
        }
        const course = String(body.course || "").slice(0, 120);
        const text = String(body.body || "").trim().slice(0, 2e3);
        if (!course || !text) return json({ ok: false }, 400);
        const u = await env.WALL.prepare("SELECT name FROM academy_users WHERE email = ?").bind(email).first();
        const name = u && u.name || email.split("@")[0];
        const id = crypto.randomUUID();
        await env.WALL.prepare("INSERT INTO academy_posts (id, course, email, name, body, ts) VALUES (?,?,?,?,?,?)").bind(id, course, email, name, text, Date.now()).run();
        return json({ ok: true, id });
      }
      if (url.pathname === "/api/account/delete" && request.method === "POST") {
        const email = await me(request, env);
        if (!email) return json({ ok: false }, 401);
        await env.WALL.prepare("DELETE FROM academy_users WHERE email = ?").bind(email).run();
        await env.WALL.prepare("DELETE FROM academy_progress WHERE email = ?").bind(email).run();
        await env.WALL.prepare("DELETE FROM academy_sessions WHERE email = ?").bind(email).run();
        return json({ ok: true }, 200, { "set-cookie": "na_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
      }
      if (url.pathname === "/api/admin/lesson" && request.method === "POST") {
        const email = await me(request, env);
        if (!email || !ADMINS.includes(email)) return json({ ok: false }, 403);
        if (tooBig(request, 2e5)) return json({ ok: false }, 413);
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false }, 400);
        }
        const id = String(body.id || crypto.randomUUID()).slice(0, 64);
        const course = String(body.course || "").trim().slice(0, 120);
        const title = String(body.title || "").trim().slice(0, 200);
        const lbody = String(body.body || "").slice(0, 2e4);
        const video = String(body.videoUrl || "").trim().slice(0, 500);
        const file = String(body.fileUrl || "").trim().slice(0, 500);
        const sort = Number(body.sort || 0) || 0;
        if (!course || !title) return json({ ok: false }, 400);
        await env.WALL.prepare("INSERT INTO academy_lessons (id, course, title, body, video_url, file_url, sort, created_ts) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET course=excluded.course, title=excluded.title, body=excluded.body, video_url=excluded.video_url, file_url=excluded.file_url, sort=excluded.sort").bind(id, course, title, lbody, video, file, sort, Date.now()).run();
        return json({ ok: true, id });
      }
      if (url.pathname === "/api/admin/lesson/delete" && request.method === "POST") {
        const email = await me(request, env);
        if (!email || !ADMINS.includes(email)) return json({ ok: false }, 403);
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false }, 400);
        }
        await env.WALL.prepare("DELETE FROM academy_lessons WHERE id = ?").bind(String(body.id || "")).run();
        return json({ ok: true });
      }
      if (url.pathname === "/api/admin/members" && request.method === "GET") {
        const email = await me(request, env);
        if (!email || !ADMINS.includes(email)) return json({ ok: false }, 403);
        const rows = await env.WALL.prepare("SELECT u.email, u.name, u.created_ts, (SELECT COUNT(*) FROM academy_progress p WHERE p.email = u.email) AS done FROM academy_users u ORDER BY u.created_ts DESC LIMIT 500").all();
        return json({ ok: true, members: rows.results || [] });
      }
      if (url.pathname === "/api/admin/setting" && request.method === "POST") {
        const email = await me(request, env);
        if (!email || !ADMINS.includes(email)) return json({ ok: false }, 403);
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ ok: false }, 400);
        }
        const k = String(body.k || "").slice(0, 60);
        const v = String(body.v || "").slice(0, 500);
        if (!/^[a-z_]+$/.test(k) || !v) return json({ ok: false }, 400);
        await env.WALL.prepare("INSERT INTO academy_settings (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run();
        return json({ ok: true });
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      return json({ ok: false, error: "server" }, 500);
    }
  }
};
export {
  worker_default as default
};
//# sourceMappingURL=worker.js.map