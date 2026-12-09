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
var OVERLAY_ON = true;
var OVERLAY_DROP = ["cdc65731-a432-4932-aac7-8b23e1b6de26", "9a682116-080d-4467-85c5-827a300ab778", "dc10e0a1-d51a-460c-8503-9ed224867a68", "554d8be0-4ce2-4a35-8cc7-8737dddeda66", "8a57a268-600e-44ab-966e-616748464522", "4b5c7f24-fa17-4248-be04-62c0d908cf01", "1fb9497c-c59d-4e5c-8c95-0ba90dae613d", "7e1ac867-51c2-4850-9b75-6cea7f97f928"];
var OVERLAY_ADD = [{"id": "u01", "course": "Kickoff - Promoted, not replaced", "title": "You are being promoted, not replaced", "body": "Before you touch any software, deal with the fear in the room: \"if I train the AI, I train myself out of a job.\"\n\nHere is the honest pitch. You are not being replaced. You are being promoted, from doing the work to approving the work. Over the next 3 months we take the boring, repetitive bouncing between apps off your plate, and you stay in the driver's seat.\n\nWhat changes for you:\n- Before: you do every step yourself.\n- After: an agent does the steps, you review, approve and fix the edge cases.\n\nYour job after this programme is AI Manager for your own department: you review the dashboard, approve what gets flagged, and decide what the agent is allowed to do next.\n\nExercise: write one sentence on what you would do with 5 hours a week back. Keep it. You will check it again at Showcase Day.", "video_url": "", "file_url": "", "sort": 1}, {"id": "u02", "course": "Kickoff - Promoted, not replaced", "title": "Map your 5-App Bounce", "body": "Pick one job you repeat every week. Trace it from start to finish and write down every app you bounce between to finish it.\n\nExample shape: Email, then Calendar, then Spreadsheet, then CRM, then back to Email.\n\nDraw it as a simple line of boxes, one box per app, with an arrow for every copy, paste or retype. Count the arrows.\n\nThat bouncing is your first build target. The more arrows, the more time you get back.\n\nExercise:\n1. Name the job.\n2. List every app, in order.\n3. Count the arrows (each one is a copy-paste).\n4. Estimate the minutes the whole bounce takes each week.\n\nKeep this map. You will use it in Module 1 to choose what to automate first.", "video_url": "", "file_url": "", "sort": 2}, {"id": "u03", "course": "Module 1 - Rigid automations vs thinking agents", "title": "Three ways to work with AI: ping-pong, rigid, thinking", "body": "There are three ways people use AI at work. Knowing which one you are using tells you what to build next.\n\n1. Chat ping-pong. You ask the AI, it answers, and you do the work yourself. Helpful, but you are still the one bouncing between apps.\n\n2. Rigid automation. When X happens, do Y. For example: when a form arrives, add a row to the sheet. Handy and reliable, but it cannot think. If anything is slightly different, it breaks or does the wrong thing.\n\n3. Thinking agent. You give it a goal, and it decides which steps to take, in which order, using the tools you connect. It can handle the messy cases.\n\nThe path in this programme: start with a rigid automation so you understand the plumbing, then add an agent where a decision is needed.\n\nExercise: look at your 5-App Bounce map. Mark each arrow as \"rigid is enough\" or \"needs a decision\".", "video_url": "", "file_url": "", "sort": 1}, {"id": "u04", "course": "Module 1 - Rigid automations vs thinking agents", "title": "The sticky-note filter", "body": "Not every job is ready to automate. Use the sticky-note filter.\n\nPick one weekly 5-App Bounce whose rules fit on a sticky note. If you cannot write the rules in a few lines, it is too fuzzy for a first build.\n\nThen build a basic When X, Do Y trigger first. No AI decisions yet. For example: When a new enquiry email arrives, create a row in the tracking sheet and notify me.\n\nWhy start this way: you learn the plumbing (triggers, connections, what gets passed along) before you add AI decision-making on top. If the plumbing is wrong, a smart agent only gets things wrong faster.\n\nExercise:\n1. Write the rules on one sticky note.\n2. Build the trigger and the action.\n3. Run it on five real cases and note anything it got wrong.", "video_url": "", "file_url": "", "sort": 2}, {"id": "u05", "course": "Module 2 - Plugging in the tools", "title": "The genius with amnesia", "body": "Picture the smartest new hire you have ever met. They can write, analyse and plan. But on day one they have no logins, no access to the inbox, no calendar, no files. They cannot do a thing, and every morning they forget what happened yesterday.\n\nThat is an AI agent with no tools and no memory: a genius with amnesia.\n\nThis module cures the helplessness. We connect the agent to the tools your department actually uses, so it can act and not only talk.\n\nTypical tools to connect (pick the 3 to 5 you really use):\n- Inbox\n- Calendar\n- CRM or project board\n- Documents and spreadsheets\n\nRule: give the agent the least access it needs. Read first, write only where the job needs it.", "video_url": "", "file_url": "", "sort": 1}, {"id": "u06", "course": "Module 2 - Plugging in the tools", "title": "Wire the tools and chain the steps", "body": "Exercise: connect your training agent, in a safe sandbox, to the 3 to 5 tools from your 5-App Bounce map.\n\nSteps:\n1. Connect one tool at a time and test it with a single simple request (for example, \"list today's meetings\").\n2. Teach the agent to chain steps in order. Example: read the new enquiry email, look up the customer in the CRM, check the calendar for a free slot, draft a reply for you to approve.\n3. Watch where it gets stuck and fix the instruction, not the person.\n\nMilestone: the agent can move information across your tools without you copy-pasting. Check this against your map: how many arrows are gone?\n\nKeep a human approval on anything that leaves the building. Module 3 shows you how.", "video_url": "", "file_url": "", "sort": 2}, {"id": "u07", "course": "Module 3 - Memory, skills and stop signs", "title": "Give the agent three memories: HOW, WHAT, WHAT-HAPPENED", "body": "Forget the academic names for memory. Every department builds three simple shared folders or tables for its agent.\n\n1. HOW (instructions). Step-by-step instructions for how your department does the job.\n2. WHAT (facts). Pricing sheets, brand voice, policies, customer and supplier lists.\n3. WHAT-HAPPENED (logs). A running record of past decisions and customer interactions, so the agent never asks the same question twice or repeats a mistake.\n\nTogether these cure the amnesia. The agent reads them before it starts, and writes to the log when it finishes.\n\nExercise: create the three folders or tables. Put in at least five steps under HOW, ten facts under WHAT, and start the log with today's first entry.\n\nKeep them in one shared place so your whole department, and later other departments, can find them.", "video_url": "", "file_url": "", "sort": 1}, {"id": "u08", "course": "Module 3 - Memory, skills and stop signs", "title": "Capture skills and put one on a schedule", "body": "A skill is a job you have taught the agent to do well, saved so it can be run again.\n\nThe skill loop:\n1. Test the agent on a job.\n2. Refine the instructions until it does the job exactly the way a good colleague would.\n3. Save that exact prompt and workflow as a reusable skill, and give it a name you can say out loud (\"Run it\").\n\nThen schedule it. Put at least one skill on a 7:00 AM schedule, for example a daily inbox triage, a morning pipeline summary or overnight lead preparation. The work finishes while you sleep, and you review it with your first coffee.\n\nExercise: pick one job from your map, run the loop until it is right, save it as a skill, and schedule it for 7:00 AM.", "video_url": "", "file_url": "", "sort": 2}, {"id": "u09", "course": "Module 3 - Memory, skills and stop signs", "title": "Install stop signs on high-stakes actions", "body": "An agent that can act can also act wrongly. Stop signs make sure a human decides when it matters.\n\nList every high-stakes action in your workflow. Examples:\n- Sending a contract to a client\n- Issuing a payment\n- Giving a discount above a limit you set\n\nFor each one, build a hard pause:\nAgent stops, flags a human, waits for \"Yes\", then continues.\n\nWrite the stop signs next to the HOW memory so they are part of the job, not an afterthought.\n\nExercise:\n1. List your high-stakes actions.\n2. Build the pause for each.\n3. Test it: try to get the agent to skip the pause. It must not.\n\nRule of thumb: if you would be embarrassed or out of pocket when it goes wrong, it needs a stop sign.", "video_url": "", "file_url": "", "sort": 3}, {"id": "u10", "course": "Module 4 - The workforce and the Team File", "title": "From one agent to a team of agents", "body": "One useful agent is a win. Many agents with no coordination is chaos.\n\nThis module shows how to grow from one agent to a coordinated team across departments, without losing control.\n\nThe principles:\n- Each agent owns one clear specialty.\n- Each agent has its own memory (HOW, WHAT, WHAT-HAPPENED).\n- When a job belongs to another agent, the first agent passes it on, with everything the next one needs, instead of asking a human to forward an email.\n- Humans still hold the stop signs.\n\nBefore the next lesson, list the agents your department has built so far, and for each one write the one thing it owns.", "video_url": "", "file_url": "", "sort": 1}, {"id": "u11", "course": "Module 4 - The workforce and the Team File", "title": "Create the company Team File", "body": "The Team File is one central, company-wide directory where every department registers the agents it has built. Keep it in Notion, Airtable, or a shared Markdown or JSON file.\n\nEach entry lists four things:\n- Agent identity: who it is\n- Specialty: what it owns\n- Memory source: where its HOW, WHAT and WHAT-HAPPENED live\n- Handoff trigger: when to pass a job to it\n\nExample: when the Sales Agent marks a deal \"Won\", it checks the Team File, sees that the Delivery Agent owns onboarding, and passes the customer packet over automatically. No human email needed.\n\nExercise: create the Team File, register your agents, and test one handoff between two departments with a human watching.", "video_url": "", "file_url": "", "sort": 2}, {"id": "u12", "course": "Programme guide - the 3-month path", "title": "Month 1: foundation and first win", "body": "Month 1 moves everyone from Level 1 to Level 2.\n\nWeeks 1 and 2\n- Kickoff: \"Promoted, not replaced\".\n- Each person completes the 5-App Bounce map.\n- Each person chooses a job with the sticky-note filter.\n\nWeeks 3 and 4\n- Connect the tools.\n- Build one live workflow with a human approval stop sign.\n\nFinish the month with one working workflow per person, running on real work, with a human approving the high-stakes step.\n\nFor the programme owner: check in weekly, ask each person to show their map and tell you how many arrows are gone.", "video_url": "", "file_url": "", "sort": 1}, {"id": "u13", "course": "Programme guide - the 3-month path", "title": "Month 2: the department brain and skills", "body": "Month 2 is Level 3: the department gets a brain.\n\nWeeks 5 and 6\n- Each department builds its HOW, WHAT and WHAT-HAPPENED memory.\n\nWeeks 7 and 8\n- Capture 3 to 5 reusable skills per department.\n- Schedule the morning runs, for example a 7:00 AM preparation.\n\nFinish the month with a department that has shared memory, a handful of saved skills, and at least one scheduled run delivering work before the team starts the day.\n\nFor the programme owner: look at the WHAT-HAPPENED log. If it is empty, the agent is not learning.", "video_url": "", "file_url": "", "sort": 2}, {"id": "u14", "course": "Programme guide - the 3-month path", "title": "Month 3: connected operations and Showcase Day", "body": "Month 3 is Level 4: departments connect.\n\nWeeks 9 and 10\n- Pair departments and use the Team File so agents pass work to each other.\n\nWeeks 11 and 12\n- Showcase Day: each team presents its before and after, including the hours saved, using the numbers you recorded along the way.\n- Everyone steps into the new role of AI Manager: reviewing the dashboard, approving flagged items and fixing edge cases.\n\nClose the loop with the sentence people wrote at the kickoff about what they would do with the time back.", "video_url": "", "file_url": "", "sort": 3}];
function courseRank(c) {
  if (/^Module (\d+)/.test(c)) return Number(/^Module (\d+)/.exec(c)[1]);
  if (/^Kickoff/.test(c)) return 0.5;
  if (/^Programme/.test(c)) return 99;
  return 50;
}
function arrange(list) {
  if (OVERLAY_ON) list = list.filter((l) => !OVERLAY_DROP.includes(l.id)).concat(OVERLAY_ADD);
  return list.map((l, i) => [l, i]).sort((a, b) => courseRank(a[0].course) - courseRank(b[0].course) || (a[0].course < b[0].course ? -1 : a[0].course > b[0].course ? 1 : 0) || a[0].sort - b[0].sort || a[1] - b[1]).map((x) => x[0]);
}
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
        if (!email) return json({ ok: true, guest: true, lessons: arrange(lessons.results || []), progress: [] });
        const prog = await env.WALL.prepare("SELECT lesson_id, done_ts FROM academy_progress WHERE email = ?").bind(email).all();
        return json({ ok: true, lessons: arrange(lessons.results || []), progress: (prog.results || []).map((r) => r.lesson_id) });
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
        const course = String(url.searchParams.get("course") || "").slice(0, 120);
        const rows = await env.WALL.prepare("SELECT id, name, body, ts FROM academy_posts WHERE course = ? ORDER BY ts DESC LIMIT 100").bind(course).all();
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