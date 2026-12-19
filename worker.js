import { DurableObject } from "cloudflare:workers";
import { photos, assets } from "./photos.js";
import { cards, partyCards } from "./cards.js";
import { home, generator } from "./page.js";

const json = (data) =>
  Response.json(data, { headers: { "Cache-Control": "no-store" } });
const reject = (message, status = 400) => {
  throw new Response(JSON.stringify({ error: message }), { status });
};
const id = () => crypto.randomUUID();
const shuffle = (list) => {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};
const clean = (s, n) => (typeof s === "string" ? s.trim().slice(0, n) : "");
const ttl = 3 * 3600000;
// A game is ROUNDS rounds. In each round everyone writes the same PER_ROUND prompts one by one, each sent to the
// runner on submit, then the room votes question by question before the next round's writing starts. The last round
// scores double. WAIT caps how long a question's voting waits on late pictures.
const ROUNDS = 3,
  PER_ROUND = 3,
  QUESTIONS = ROUNDS * PER_ROUND,
  POINTS = 100,
  VOTE = 45000,
  REVEAL = 12000,
  WAIT = 90000,
  // A single Cloud task may have to draw the whole table sequentially.
  CLOUD_PER_PICTURE = 180000,
  // A shared-runner job outlives its question only to bound a stuck queue.
  JOB_TTL = 600000,
  GRACE = 3000;
const guests = [
  "config",
  "feedback",
  "flag",
  "join",
  "state",
  "submit",
  "upload",
  "vote",
  "image",
  "connect",
  "disconnect",
  "draw",
  "pair",
  "task",
  "finish",
];
const roundOf = (q) => Math.floor(q / PER_ROUND);
// The step a player stops writing at until the room has voted on this round.
const roundEnd = (r) => (roundOf(r.q) + 1) * PER_ROUND;
const worth = (q) => (roundOf(q) === ROUNDS - 1 ? 2 : 1) * POINTS;
const connected = (g, now) => g?.secret && now - g.seen < 30000;
function pending(r, q) {
  return r.players
    .map((x) => x.entries[q])
    .filter((e) => e?.status === "waiting");
}
function needsCloud(r) {
  return (
    ["lobby", "rules", "write"].includes(r.phase) ||
    (r.phase !== "final" && roundOf(r.q) < ROUNDS - 1) ||
    r.players.some((x) => x.entries.some((e) => e?.status === "waiting"))
  );
}
function generatorStatus(player, now) {
  const g = player?.generator;
  if (player?.drawFailed) return "failed";
  if (g?.expired) return "expired";
  if (!g?.secret) return;
  if (g.job?.claim)
    return player.hostCloud && now - g.seen >= CLOUD_PER_PICTURE
      ? "offline"
      : "drawing";
  if (!connected(g, now)) return "offline";
  return g.job ? "queued" : "connected";
}
const subjects = (field) => [...new Set(photos.map((p) => p[field]))];
const pictureOptions = {
  packs: subjects("pack"),
  formats: subjects("format"),
  counts: photos.map((p) => [p.pack, p.format]),
};
function deal(r) {
  r.gameId = id();
  // Mixed games put one illustration in every round.
  const count = r.mode === "pictures" ? PER_ROUND : r.mode === "mixed" ? 1 : 0;
  const textPool = r.textDeck === "party" ? partyCards : cards;
  const pool = photos.filter(
    (p) => r.packs?.includes(p.pack) && r.formats?.includes(p.format),
  );
  const hand = [];
  r.questions = [];
  for (let i = 0; i < QUESTIONS; i++) {
    const picture = i % PER_ROUND < count;
    const key = picture ? "photoDeck" : "deck";
    if (!r[key]?.length) {
      // At a deck boundary, put cards already dealt this round at the bottom.
      const fresh = shuffle(picture ? pool.map((p) => p.id) : [...textPool]);
      r[key] = [
        ...fresh.filter((x) => hand.includes(x)),
        ...fresh.filter((x) => !hand.includes(x)),
      ];
    }
    hand.push(r[key].pop());
    if (hand.length % PER_ROUND === 0)
      r.questions.push(...shuffle(hand.slice(-PER_ROUND)));
  }
}
const lookup = (id) => photos.find((p) => p.id === id);
// Validate Cloudflare Access for signed-in routes. Guests and the runner have
// separate routes below. Only dev.js sets DEV_EMAIL for local hosting.
const keys = new Map();
const b64 = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0),
  );
const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
// ponytail: an unknown kid refetches the certs; only signed-in requests get past Access. Rate-limit if that changes.
async function key(team, kid) {
  if (!keys.has(kid)) {
    const res = await fetch("https://" + team + "/cdn-cgi/access/certs");
    if (!res.ok) return null;
    for (const jwk of (await res.json()).keys ?? [])
      if (jwk.kid && jwk.kty === "RSA")
        keys.set(
          jwk.kid,
          await crypto.subtle.importKey("jwk", jwk, RS256, false, ["verify"]),
        );
  }
  return keys.get(kid) ?? null;
}
export async function who(req, env) {
  const { ACCESS_TEAM: team, ACCESS_AUD: aud } = env;
  if (!team || !aud) return env.DEV_EMAIL || null;
  try {
    const [h, p, s, extra] = (
      req.headers.get("Cf-Access-Jwt-Assertion") || ""
    ).split(".");
    if (!s || extra !== undefined) return null;
    const head = JSON.parse(new TextDecoder().decode(b64(h)));
    if (head.alg !== "RS256" || typeof head.kid !== "string") return null;
    const k = await key(team, head.kid);
    const signed = new TextEncoder().encode(h + "." + p);
    if (!k || !(await crypto.subtle.verify(RS256, k, b64(s), signed)))
      return null;
    const c = JSON.parse(new TextDecoder().decode(b64(p))),
      now = Date.now() / 1000;
    if (
      ![c.aud].flat().includes(aud) ||
      c.iss !== "https://" + team ||
      !(c.exp > now) ||
      (c.nbf !== undefined && !(c.nbf <= now))
    )
      return null;
    // An Access service token (the automated checks; ~/.config/promptionary/access.env on homen) has a common_name, no email.
    if (typeof c.email === "string" && c.email) return c.email.toLowerCase();
    if (typeof c.common_name === "string" && c.common_name)
      return "service:" + c.common_name;
    return null;
  } catch {
    return null;
  }
}
export default {
  async fetch(req, env) {
    const { pathname, origin } = new URL(req.url);
    if (req.method === "GET" && pathname === "/api/guest/generator.mjs")
      return new Response(generator, {
        headers: {
          "Content-Type": "text/plain;charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    // Only published deck pictures live here. Player images require a seat.
    const photo = pathname.match(/^\/api\/guest\/photo\/(p\d{3})\.jpg$/);
    if (req.method === "GET" && photo && assets[photo[1]])
      return new Response(
        Uint8Array.from(atob(assets[photo[1]]), (c) => c.charCodeAt(0)),
        {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=86400",
          },
        },
      );
    if (req.method === "GET" && pathname === "/play/") {
      const url = new URL(req.url);
      url.pathname = "/play";
      return Response.redirect(url, 302);
    }
    if (req.method === "GET" && (pathname === "/" || pathname === "/play"))
      return new Response(home, {
        headers: {
          "content-type": "text/html;charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy":
            "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        },
      });
    if (req.method !== "POST" || !pathname.startsWith("/api/"))
      return new Response("Not found", { status: 404 });
    if (req.headers.get("Origin") && req.headers.get("Origin") !== origin)
      return new Response(null, { status: 403 });
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      return new Response(null, { status: 415 });
    req = new Request(req);
    req.headers.delete("x-email");
    const guest = pathname.match(/^\/api\/guest\/(\w+)$/)?.[1];
    if (pathname.startsWith("/api/guest/")) {
      // Access leaves /play and /api/guest public. Guests may join by code
      // or QR. Player actions still require a seat and hosting requires Access.
      if (!guests.includes(guest)) return new Response(null, { status: 403 });
      req = new Request(origin + "/api/" + guest, req);
    } else if (pathname.startsWith("/api/vm/")) {
      if (
        !env.RUNNER_SECRET ||
        req.headers.get("authorization") !== "Bearer " + env.RUNNER_SECRET
      )
        return new Response(null, { status: 403 });
    } else {
      const email = await who(req, env);
      if (!email)
        return Response.json(
          { error: "Sign in again: reload the page." },
          { status: 403 },
        );
      req.headers.set("x-email", email);
    }
    // Feedback stays in one private inbox even when a deploy rotates the room store.
    const inbox = ["/api/feedback", "/api/inbox"].includes(
      new URL(req.url).pathname,
    );
    return env.GAME.getByName(
      inbox ? "feature-requests" : "party-" + (env.DEPLOY || "v3"),
    ).fetch(req);
  },
};
export class Party extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.admin = env.ADMIN_EMAIL?.trim().toLowerCase();
    this.sql = (q, ...args) => ctx.storage.sql.exec(q, ...args).toArray();
    this.sql(
      "CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY,data TEXT,expires INTEGER)",
    );
    this.sql(
      "CREATE TABLE IF NOT EXISTS pictures(id TEXT PRIMARY KEY,room TEXT,body BLOB)",
    );
    this.sql(
      "CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,room TEXT,deadline INTEGER,claimed INTEGER)",
    );
    this.sql(
      "CREATE TABLE IF NOT EXISTS limits(ip TEXT PRIMARY KEY,until INTEGER,n INTEGER)",
    );
    this.sql(
      "CREATE TABLE IF NOT EXISTS feedback(id INTEGER PRIMARY KEY,created INTEGER,message TEXT,archived INTEGER DEFAULT 0)",
    );
    this.online = 0;
  }
  async alarm() {
    const now = Date.now();
    this.sql("DELETE FROM rooms WHERE expires<=?", now);
    this.sql("DELETE FROM jobs WHERE deadline<=?", now);
    this.sql("DELETE FROM pictures WHERE room NOT IN (SELECT code FROM rooms)");
    this.sql("DELETE FROM limits WHERE until<=?", now);
    if (
      this.sql("SELECT 1 FROM rooms UNION ALL SELECT 1 FROM limits LIMIT 1")
        .length
    )
      await this.ctx.storage.setAlarm(now + 600000);
  }
  countAttempt(key, now, windowMs) {
    this.sql("DELETE FROM limits WHERE ip=? AND until<=?", key, now);
    return this.sql(
      "INSERT INTO limits VALUES(?,?,1) ON CONFLICT(ip) DO UPDATE SET n=n+1 RETURNING n,until",
      key,
      now + windowMs,
    )[0];
  }
  async fetch(req) {
    try {
      const action = new URL(req.url).pathname.slice(5);
      const guestJoin = action === "join" && !req.headers.has("x-email");
      const max = ["upload", "vm/result", "finish"].includes(action)
        ? 990000
        : action === "feedback"
          ? 4096
          : 2048;
      if (Number(req.headers.get("content-length") || Infinity) > max)
        reject("Request too large", 413);
      const b = await req.json().catch(() => null);
      if (!b || typeof b !== "object") reject("Invalid request");
      if (
        (action === "create" ||
          guestJoin ||
          action === "pair" ||
          action === "feedback") &&
        (await this.ctx.storage.getAlarm()) === null
      )
        await this.ctx.storage.setAlarm(Date.now() + 600000);
      // Count before looking up a room, outside the transaction that rolls
      // back on rejection. QR and typed joins share a budget across rooms.
      if (guestJoin || action === "pair" || action === "feedback") {
        const now = Date.now();
        const ip = req.headers.get("cf-connecting-ip") || "local";
        const limit = { join: 20, pair: 60, feedback: 5 }[action];
        const { n, until } = this.countAttempt(
          action + ":" + ip,
          now,
          action === "feedback" ? 600000 : 60000,
        );
        if (n > limit) {
          const seconds = Math.ceil((until - now) / 1000);
          return Response.json(
            { error: `Too many attempts. Try again in ${seconds}s.` },
            { status: 429, headers: { "Retry-After": String(seconds) } },
          );
        }
      }
      if (guestJoin) {
        const code = typeof b.code === "string" ? b.code.trim() : "";
        if (!/^[a-zA-Z]{5}$/.test(code))
          reject("Enter a five-letter room code.");
        b.code = code.toUpperCase();
      }
      if (action === "flag") return await this.flag(b);
      return this.ctx.storage.transactionSync(() => this.act(action, b, req));
    } catch (e) {
      if (e instanceof Response) return e;
      throw e;
    }
  }
  load(code, required = true) {
    const row = this.sql(
      "SELECT data FROM rooms WHERE code=? AND expires>?",
      code,
      Date.now(),
    )[0];
    if (!row && required) reject("Room not found. Check your code.", 404);
    return row && JSON.parse(row.data);
  }
  save(r) {
    this.sql(
      "INSERT OR REPLACE INTO rooms VALUES(?,?,?)",
      r.code,
      JSON.stringify(r),
      r.expires,
    );
  }
  // The room supplies the card. Never put a player's answer, name or room
  // code in the inbox. A retry after a lost response uses the same report ID.
  async flag(b) {
    const r = this.load(clean(b.code, 5), false);
    const me = r?.players.find((p) => p.token === b.token);
    if (!me) reject("Rejoin this room.", 401);
    const q = r.phase === "write" ? me.step : r.q;
    if (
      !["write", "vote", "reveal"].includes(r.phase) ||
      q >= roundEnd(r) ||
      b.q !== q ||
      b.gameId !== (r.gameId ?? r.expires)
    )
      reject("That question has ended.", 409);
    const card = r.questions[q];
    const photo = lookup(card);
    const source = photo
      ? `${photo.pack} · ${card}`
      : r.textDeck === "party"
        ? "Party Blanks"
        : "Original";
    await this.env.GAME.getByName("feature-requests").reportPrompt(
      `${b.gameId}:${me.id}:${q}`,
      `Bad prompt · ${source}\n${photo?.question ?? card}`,
    );
    return json({ ok: true });
  }
  reportPrompt(reportId, message) {
    this.ctx.storage.transactionSync(() => {
      this.sql(
        "CREATE TABLE IF NOT EXISTS prompt_reports(id TEXT PRIMARY KEY)",
      );
      const added = this.sql(
        "INSERT OR IGNORE INTO prompt_reports VALUES(?) RETURNING id",
        reportId,
      );
      if (added.length)
        this.sql(
          "INSERT INTO feedback(created,message) VALUES(?,?)",
          Date.now(),
          message,
        );
    });
  }
  feedback(a, b, now, admin) {
    if (a === "feedback") {
      const message = typeof b.message === "string" ? b.message.trim() : "";
      if (!message || message.length > 500)
        reject("Enter an idea of up to 500 characters.");
      this.sql(
        "INSERT INTO feedback(created,message) VALUES(?,?)",
        now,
        message,
      );
      return json({ ok: true });
    }
    if (!admin) reject("Only the game owner can read feedback.", 403);
    if (b.id !== undefined) {
      if (!Number.isSafeInteger(b.id) || typeof b.archive !== "boolean")
        reject("Choose a request to update.");
      this.sql(
        "UPDATE feedback SET archived=? WHERE id=?",
        Number(b.archive),
        b.id,
      );
    }
    const before = Number.isSafeInteger(b.before)
      ? b.before
      : Number.MAX_SAFE_INTEGER;
    const items = this.sql(
      "SELECT id,created,message FROM feedback WHERE archived=? AND id<? ORDER BY id DESC LIMIT 21",
      Number(b.archived === true),
      before,
    );
    return json({ items: items.slice(0, 20), more: items.length > 20 });
  }
  kick(r, playerId, now) {
    const index = r.players.findIndex((x) => x.id === playerId);
    if (index === 0)
      reject("Use Reconnect host phone to move the host seat.", 403);
    if (index < 0) reject("That player has already left.", 409);
    const [player] = r.players.splice(index, 1);
    for (const entry of player.entries) {
      if (!entry) continue;
      this.sql("DELETE FROM jobs WHERE id=?", entry.job);
      this.sql("DELETE FROM pictures WHERE id=?", entry.job);
      r.order = r.order.filter((job) => job !== entry.job);
      for (const p of r.players) if (p.vote === entry.job) delete p.vote;
    }
    // A room with too few players must be able to invite replacements.
    if (r.phase !== "lobby" && r.players.length < 3) {
      this.sql("DELETE FROM jobs WHERE room=?", r.code);
      this.sql("DELETE FROM pictures WHERE room=?", r.code);
      r.players = r.players.map(({ name, token, id }) => ({
        name,
        token,
        id,
        score: 0,
        entries: [],
      }));
      r.phase = "lobby";
      r.order = [];
      delete r.generator;
      delete r.receipt;
      delete r.until;
      delete r.q;
    } else if (
      (r.phase === "vote" && r.order.length < 2) ||
      (r.phase === "reveal" && !r.order.length)
    ) {
      this.open(r, r.q + 1, now);
    }
  }
  // Voting for question q: wait for its pictures, skip it with fewer than two.
  // Moving past a round's last question starts the next round's writing.
  open(r, q, now) {
    const nextRound = r.phase !== "write" && q % PER_ROUND === 0;
    r.q = q;
    r.order = [];
    for (const x of r.players) delete x.vote;
    if (nextRound && q < QUESTIONS) {
      r.phase = "write";
      r.until = 0;
      for (const x of r.players) x.stepUntil = now + r.per;
      return;
    }
    r.phase = q < QUESTIONS ? "wait" : "final";
    const budget = r.hostCloud
      ? pending(r, q).length * CLOUD_PER_PICTURE
      : WAIT;
    r.until = q < QUESTIONS ? Math.min(r.expires, now + budget) : 0;
  }
  advance(r, now) {
    const p = r.players;
    if (r.phase === "reveal") {
      // Rooms already revealing a card at deploy time had no deadline.
      if (!r.until) r.until = now + REVEAL;
      if (now >= r.until) this.open(r, r.q + 1, now);
    }
    if (r.generator?.expires <= now) r.generator = { expired: true };
    for (const x of p)
      if (x.generator?.expires <= now) x.generator = { expired: true };
    if (r.phase === "write") {
      // a missed prompt is skipped; GRACE lets the browser's auto-submit at 0s land
      const end = roundEnd(r);
      for (const x of p)
        while (x.step < end && now >= x.stepUntil + GRACE) {
          this.nextStep(x, x.stepUntil + r.per);
        }
      if (p.every((x) => x.step >= end)) this.open(r, end - PER_ROUND, now);
    }
    while (r.phase === "wait") {
      const es = p.map((x) => x.entries[r.q]).filter(Boolean);
      for (const e of es)
        if (e.status === "waiting" && now >= r.until) {
          e.status = "timeout";
          if (!r.hostCloud) this.sql("DELETE FROM jobs WHERE id=?", e.job);
        }
      if (es.some((e) => e.status === "waiting")) break;
      r.order = shuffle(
        es.filter((e) => e.status === "ready").map((e) => e.job),
      );
      if (r.order.length >= 2) {
        r.phase = "vote";
        r.until = now + VOTE;
      } else this.open(r, r.q + 1, now);
    }
    if (r.phase === "vote" && (now >= r.until || p.every((x) => x.vote))) {
      for (const x of p) {
        const e = x.entries[r.q];
        if (!e) continue;
        e.position = r.order.indexOf(e.job);
        e.votes = p.filter((v) => v.vote && v.vote === e.job).length;
        x.score += worth(r.q) * e.votes;
      }
      r.phase = "reveal";
      r.until = now + REVEAL;
    }
    if (r.hostCloud) {
      if (r.generator?.job && !pending(r, r.generator.job.q).length)
        delete r.generator.job;
      if (!needsCloud(r)) delete r.generator;
    }
  }
  nextStep(x, until) {
    x.step++;
    x.stepUntil = until;
    delete x.draft;
    delete x.drawFailed;
    if (x.generator) delete x.generator.job;
    if (x.step >= QUESTIONS) delete x.generator;
  }
  acceptPicture(r, x, entry, data, now) {
    this.image(entry.job, r.code, data);
    x.entries[x.step] = { ...entry, status: "ready" };
    this.nextStep(x, now + r.per);
  }
  // The cloud task has its own capability. It cannot act as a player, see
  // room state, or claim work from the shared VM queue.
  generate(a, b, r, now) {
    if (a === "pair") {
      const owners = r?.hostCloud ? [r] : r?.players;
      const x = owners?.find((p) => b.pin && p.generator?.pin === b.pin);
      if (!x || x.generator.expires <= now)
        return Response.json(
          { error: "Pairing code expired. Copy a new task." },
          { status: 403 },
        );
      x.generator = { secret: id(), seen: now };
      this.save(r);
      return json({ secret: x.generator.secret });
    }
    if (r?.hostCloud) return this.roomTask(a, b, r, now);
    // Repeating a delivery after losing the HTTP response is harmless,
    // including on the last step when the live pairing has been removed.
    if (
      a === "finish" &&
      b.secret &&
      b.id &&
      r?.players.some(
        (p) => p.receipt?.secret === b.secret && p.receipt.id === b.id,
      )
    )
      return json({
        ok: true,
        done: !r.players.some((p) => p.generator?.secret === b.secret),
      });
    const x = r?.players.find(
      (p) => b.secret && p.generator?.secret === b.secret,
    );
    if (!x) reject("Generator disconnected.", 410);
    const g = x.generator;
    g.seen = now;
    const job = g.job;
    let result;
    if (a === "task") {
      const claim = clean(b.claim, 40);
      if (!claim) reject("Missing claim ID.");
      // The browser's grace period is too late to start a new picture.
      if (!job || now >= x.stepUntil) result = { idle: true };
      else if (job.claim && job.claim !== claim)
        reject("Already drawing this picture.", 409);
      else {
        job.claim = claim;
        const key = r.questions[x.step];
        const photo = lookup(key);
        result = {
          id: job.id,
          question: photo?.question ?? key,
          photo: photo?.id,
          prompt: x.draft,
          remaining: x.stepUntil - now,
        };
      }
    } else {
      if (
        !job?.claim ||
        job.id !== b.id ||
        r.phase !== "write" ||
        x.step >= roundEnd(r) ||
        now >= x.stepUntil
      )
        reject("Picture expired.", 409);
      if (b.failed === true) {
        delete x.generator;
        x.drawFailed = true;
      } else {
        this.acceptPicture(
          r,
          x,
          { job: job.id, prompt: x.draft },
          b.image,
          now,
        );
        this.advance(r, now);
      }
      x.receipt = { secret: b.secret, id: b.id };
      result = { ok: true, done: !x.generator };
    }
    this.save(r);
    return json(result);
  }
  // The room itself holds the Cloud pairing. An entire question is ready
  // once every seat has submitted or timed out. Send the answers in random
  // order without seat identifiers. Never put these jobs in the VM table.
  roomTask(a, b, r, now) {
    const g = r.generator;
    if (
      a === "finish" &&
      b.secret &&
      r.receipt?.secret === b.secret &&
      r.receipt.ids.includes(b.id)
    )
      return json({ ok: true, done: !g });
    if (!b.secret || b.secret !== g?.secret)
      reject("Generator disconnected.", 410);
    g.seen = now;
    let result = { idle: true };
    if (a === "task") {
      const claim = clean(b.claim, 40);
      if (!claim) reject("Missing claim ID.");
      if (g.job && g.job.claim !== claim)
        reject("Already drawing this question.", 409);
      if (!g.job && r.phase !== "lobby" && r.phase !== "rules") {
        const complete = Math.min(...r.players.map((x) => x.step));
        for (let q = r.q; q < complete; q++) {
          const entries = pending(r, q);
          if (!entries.length) continue;
          g.job = { q, claim, ids: shuffle(entries.map((e) => e.job)) };
          break;
        }
      }
      if (g.job) {
        const { q, ids } = g.job;
        const key = r.questions[q],
          photo = lookup(key);
        const prompts = new Map(pending(r, q).map((e) => [e.job, e.prompt]));
        result = {
          question: photo?.question ?? key,
          photo: photo?.id,
          jobs: ids
            .filter((id) => prompts.has(id))
            .map((id) => ({ id, prompt: prompts.get(id) })),
        };
      }
    } else {
      const e = g.job && pending(r, g.job.q).find((e) => e.job === b.id);
      if (!e || !g.job.ids.includes(e.job)) reject("Picture expired.", 409);
      if (b.failed === true) e.status = "failed";
      else {
        this.image(e.job, r.code, b.image);
        e.status = "ready";
      }
      r.receipt ??= { secret: b.secret, ids: [] };
      r.receipt.ids.push(e.job);
      this.advance(r, now);
      result = { ok: true, done: !r.generator };
    }
    this.save(r);
    return json(result);
  }
  find(r, job) {
    for (const x of r.players) {
      const i = x.entries.findIndex((e) => e?.job === job);
      if (i >= 0) return { x, e: x.entries[i], i };
    }
    return {};
  }
  image(job, code, data) {
    if (
      typeof data !== "string" ||
      !data.startsWith("/9j/") ||
      data.length > 960000
    )
      reject("Use a smaller JPEG.");
    let buf;
    try {
      buf = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    } catch {
      reject("Invalid image");
    }
    this.sql("INSERT INTO pictures VALUES(?,?,?)", job, code, buf.buffer);
  }
  act(a, b, req) {
    const now = Date.now();
    if (a === "vm/ping") {
      this.online = now;
      return json({ ok: true });
    }
    if (a === "vm/claim") {
      this.online = now;
      const job = this.sql(
        "SELECT * FROM jobs WHERE claimed=0 AND deadline>? AND room IN (SELECT code FROM rooms WHERE expires>?) ORDER BY deadline LIMIT 1",
        now,
        now,
      )[0];
      if (!job) return json(null);
      const r = this.load(job.room);
      const { e, i } = this.find(r, job.id);
      this.sql("UPDATE jobs SET claimed=1 WHERE id=?", job.id);
      return json({
        id: job.id,
        question: lookup(r.questions[i])?.question ?? r.questions[i],
        photo: lookup(r.questions[i])?.id,
        prompt: e.prompt,
        deadline: job.deadline,
        remaining: job.deadline - now,
        // How long the answer sat in the queue, for the runner's timing log.
        queued: now - (job.deadline - JOB_TTL),
      });
    }
    if (a === "vm/result") {
      const job = this.sql(
        "SELECT * FROM jobs WHERE id=? AND claimed=1 AND deadline>?",
        clean(b.id, 40),
        now,
      )[0];
      if (!job) reject("Expired job", 410);
      const r = this.load(job.room),
        { e } = this.find(r, job.id);
      if (b.image) this.image(job.id, r.code, b.image);
      e.status = b.image ? "ready" : "failed";
      this.sql("DELETE FROM jobs WHERE id=?", job.id);
      this.advance(r, now);
      this.save(r);
      return json({ ok: true });
    }
    const online = now - this.online < 20000;
    const user = req.headers.get("x-email");
    const admin = !!this.admin && this.admin === user;
    if (a === "config") return json({ online, admin, ...pictureOptions });
    if (a === "feedback" || a === "inbox")
      return this.feedback(a, b, now, admin);
    const name = clean(b.name, 18);
    let r;
    if (a === "create") {
      if (!user) reject("Sign in with Google to host.", 403);
      if (this.countAttempt(user, now, 600000).n > 15)
        return json({ error: "Too many rooms. Try later." });
      const hostCloud = b.hostCloud === true;
      if (b.auto && hostCloud) reject("Choose one way to draw pictures.");
      if (b.auto && !online) reject("Runner offline. Try again in a moment.");
      const mode = ["pictures", "mixed"].includes(b.mode) ? b.mode : "text";
      const selected = (key) =>
        pictureOptions[key].filter(
          (x) =>
            b[key] === undefined ||
            (Array.isArray(b[key]) && b[key].includes(x)),
        );
      const packs = selected("packs"),
        formats = selected("formats");
      if (
        mode !== "text" &&
        photos.filter(
          (p) => packs.includes(p.pack) && formats.includes(p.format),
        ).length < (mode === "mixed" ? ROUNDS : QUESTIONS)
      )
        reject("Choose more packs or formats to fill the round.");
      let code;
      do {
        code = Array.from(
          crypto.getRandomValues(new Uint8Array(5)),
          (n) => "ABCDEFGHJKLMNPQRSTUVWXYZ"[n % 24],
        ).join("");
      } while (this.sql("SELECT 1 FROM rooms WHERE code=?", code).length);
      r = {
        code,
        owner: user,
        phase: "lobby",
        players: [],
        displayToken: id(),
        per: b.auto || hostCloud ? 60000 : 180000,
        auto: !!b.auto || hostCloud,
        hostCloud,
        layout: b.layout === "gallery" ? "gallery" : "classic",
        expires: now + ttl,
        mode,
        textDeck:
          mode !== "pictures" && b.textDeck === "party" ? "party" : "original",
        packs,
        formats,
        deck: [],
        photoDeck: [],
        order: [],
        invite: [...crypto.getRandomValues(new Uint8Array(16))]
          .map((n) => n.toString(16).padStart(2, "0"))
          .join(""),
      };
      if (b.display) {
        // Reserve the first seat for the creator's signed-in phone.
        r.creator = user;
        this.save(r);
        return json({ code, token: r.displayToken, display: true });
      }
    } else {
      // Outside join, a missing room must look like an invalid seat or
      // generator credential so public endpoints don't reveal valid codes.
      r = this.load(clean(b.code, 5), a === "join");
    }
    if (["pair", "task", "finish"].includes(a)) {
      if (r) this.advance(r, now);
      return this.generate(a, b, r, now);
    }
    if (a === "recover") {
      if (!user || user !== r?.owner || !r.players.length)
        reject(
          "Sign in with the account that created this room to reconnect.",
          403,
        );
      // Only an explicit recovery rotates the host credential. The same seat
      // keeps its answers, votes, score, and any connected generator.
      r.players[0].token = id();
      this.save(r);
      return json({ code: r.code, token: r.players[0].token });
    }
    const display = !!r?.displayToken && b.token === r.displayToken;
    if (display && !["state", "image", "kick", "next"].includes(a))
      reject("The display is read-only.", 403);
    if (["join", "create"].includes(a)) {
      if (r.phase !== "lobby" || r.players.length >= 8)
        reject("That room has started or is full.");
      if (
        !req.headers.has("x-email") &&
        b.invite != null &&
        b.invite !== r.invite
      )
        reject("Scan the room's QR code again.", 403);
      if (r.creator && user !== r.creator)
        reject(
          "The host needs to connect their phone first. Try again in a moment.",
          403,
        );
      if (
        !name ||
        r.players.some((x) => x.name.toLowerCase() === name.toLowerCase())
      )
        reject("Pick a unique nickname.");
      const token = id();
      if (r.creator) r.owner = r.creator;
      delete r.creator;
      r.players.push({ name, token, score: 0, id: id(), entries: [] });
      this.save(r);
      return json({ code: r.code, token });
    }
    let me = r?.players.find((x) => x.token === b.token);
    if (!me && !display) reject("Rejoin this room.", 401);
    const host = !display && me === r.players[0];
    const controlsCloud = r.hostCloud && host && req.headers.has("x-email");
    const before = JSON.stringify(r);
    // Upgrade an existing room only from an authenticated host seat.
    if (!r.owner && host && user) r.owner = user;
    const canManage = !!user && r.owner === user && (host || display);
    const wasReveal = r.phase === "reveal";
    this.advance(r, now);
    if (a === "next") {
      if (!canManage) reject("Only the host can advance the game.", 403);
      // A TV click, a phone click and the deadline can race. Only the
      // matching reveal can advance. All other clicks get current state.
      if (r.phase === "reveal" && r.q === b.q && r.until === b.until)
        this.open(r, r.q + 1, now);
    } else if (a === "kick") {
      if (!canManage) reject("Only the room creator can remove players.", 403);
      if (
        b.phase !== r.phase ||
        (r.phase !== "lobby" && r.players.length <= 3 && b.endGame !== true)
      )
        reject("The game has moved on. Check the room again.", 409);
      this.kick(r, b.playerId, now);
      me = display ? undefined : r.players[0];
    } else if (a === "connect" || a === "disconnect") {
      if (r.hostCloud) {
        if (!controlsCloud)
          reject("Only the signed-in host can pair Codex.", 403);
        if (!needsCloud(r)) reject("Pair again on the rematch rules screen.");
      } else if (
        r.auto ||
        !["lobby", "rules", "write"].includes(r.phase) ||
        (r.phase === "write" && me.step >= QUESTIONS)
      )
        reject("Connect in a player-generated game.");
      const owner = r.hostCloud ? r : me;
      delete owner.generator;
      delete owner.drawFailed;
      delete owner.receipt;
      if (a === "connect")
        owner.generator = {
          pin: id().replaceAll("-", "").slice(0, 20),
          expires: now + 300000,
        };
    } else if (a === "skip") {
      if (
        !controlsCloud ||
        r.phase !== "wait" ||
        b.q !== r.q ||
        b.until !== r.until
      )
        reject(
          "Only the host can skip pending pictures for this question.",
          403,
        );
      r.until = now;
    } else if (a === "start" && host && wasReveal) {
      // Hosts with the previous client still send start for a reveal.
      if (r.phase === "reveal") this.open(r, r.q + 1, now);
    } else if (
      a === "rules" &&
      host &&
      ["lobby", "final"].includes(r.phase) &&
      r.players.length >= 3
    ) {
      // Pause before starting the writing clocks. Automated clients can
      // still start directly from the lobby.
      r.phase = "rules";
      r.until = 0;
    } else if (a === "start") {
      if (
        !host ||
        !["lobby", "rules"].includes(r.phase) ||
        r.players.length < 3
      )
        reject("Need at least 3 players and the host.");
      if (r.hostCloud) {
        if (!controlsCloud || !connected(r.generator, now))
          reject("Connect your room’s Codex before starting.");
        delete r.receipt;
      } else if (r.auto && !online)
        reject("Runner offline. Try again in a moment.");
      this.sql("DELETE FROM pictures WHERE room=?", r.code);
      this.sql("DELETE FROM jobs WHERE room=?", r.code);
      deal(r);
      r.players = r.players.map(({ name, token, id, generator }) => ({
        name,
        token,
        id,
        generator,
        score: 0,
        step: 0,
        stepUntil: now + r.per,
        entries: [],
      }));
      me = r.players[0];
      r.order = [];
      r.q = 0;
      r.phase = "write";
      r.until = 0;
    } else if (a === "submit" || a === "upload" || a === "draw") {
      if (
        r.phase !== "write" ||
        me.step >= roundEnd(r) ||
        b.step !== me.step ||
        r.auto !== (a === "submit")
      )
        reject("Time’s up for that one.");
      const e = { job: id(), prompt: clean(b.prompt, 240) };
      if (!e.prompt) reject("Enter your prompt.");
      if (a === "draw") {
        if (!connected(me.generator, now))
          reject("Reconnect Codex or upload an image.");
        if (me.generator.job || b.until !== me.stepUntil || now >= me.stepUntil)
          reject("That turn is no longer available.");
        me.draft = e.prompt;
        me.generator.job = { id: e.job };
      } else if (r.auto) {
        e.status = "waiting";
        // the room's WAIT cap decides lateness; this only bounds a stuck queue
        if (!r.hostCloud)
          this.sql(
            "INSERT INTO jobs VALUES(?,?,?,0)",
            e.job,
            r.code,
            now + JOB_TTL,
          );
        me.entries[me.step] = e;
        this.nextStep(me, now + r.per);
      } else this.acceptPicture(r, me, e, b.image, now);
    } else if (a === "vote") {
      if (
        r.phase !== "vote" ||
        me.vote ||
        me.entries[r.q]?.job === b.id ||
        !r.order.includes(b.id)
      )
        reject("Choose another entry.");
      me.vote = b.id;
    } else if (a === "image") {
      const recap =
        display &&
        r.phase === "final" &&
        this.find(r, b.id).e?.status === "ready";
      if (!r.order.includes(b.id) && !recap) reject("Image unavailable", 404);
      return new Response(
        this.sql("SELECT body FROM pictures WHERE id=?", b.id)[0].body,
        {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    } else if (a !== "state") reject("Unknown action");
    this.advance(r, now);
    if (before !== JSON.stringify(r)) this.save(r);
    const writing = r.phase === "write";
    const end = writing ? roundEnd(r) : undefined;
    const nudge =
      !!me &&
      ((writing &&
        me.step < end &&
        !me.generator?.job &&
        r.players.every((p) => p === me || p.step >= end)) ||
        (r.phase === "vote" &&
          !me.vote &&
          r.players.every((p) => p === me || p.vote)));
    // Phones advance independently. Show the earliest outstanding question
    // and the last deadline for it, not a particular player's private state.
    const step =
      display && writing ? Math.min(...r.players.map((x) => x.step)) : me?.step;
    const until =
      display && writing
        ? Math.max(
            ...r.players.filter((x) => x.step === step).map((x) => x.stepUntil),
          )
        : me?.stepUntil;
    // A player who has finished this round must not see the next round's cards.
    const key =
      ["write", "wait", "vote", "reveal"].includes(r.phase) &&
      !(writing && step >= end)
        ? r.questions[writing ? step : r.q]
        : undefined;
    const photo = lookup(key);
    const pairing = controlsCloud ? r.generator : me?.generator;
    const waiting =
      r.hostCloud && r.phase === "wait"
        ? r.players.map((x) => x.entries[r.q]).filter(Boolean)
        : undefined;
    return json({
      mode: r.mode ?? "text",
      textDeck: r.textDeck ?? "original",
      photo,
      code: r.code,
      host,
      display,
      canManage,
      nudge,
      gameId: r.gameId ?? r.expires,
      recap:
        display && r.phase === "final"
          ? r.questions.map((card, q) => ({
              question: lookup(card)?.question ?? card,
              entries: r.players
                .filter((p) => p.entries[q]?.status === "ready")
                .sort(
                  (a, b) =>
                    (a.entries[q].position ?? 0) - (b.entries[q].position ?? 0),
                )
                .map((p) => ({
                  id: p.entries[q].job,
                  name: p.name,
                  votes: p.entries[q].votes ?? 0,
                })),
            }))
          : undefined,
      displayToken:
        host && r.phase === "lobby" && req.headers.has("x-email")
          ? r.displayToken
          : undefined,
      auto: r.auto,
      hostCloud: r.hostCloud,
      cloudStatus:
        controlsCloud && ["lobby", "rules", "write", "wait"].includes(r.phase)
          ? (generatorStatus(r, now) ?? "unpaired")
          : undefined,
      cloudProgress: waiting && {
        submitted: waiting.length,
        ready: waiting.filter((e) => e.status === "ready").length,
        failed: waiting.filter((e) => e.status === "failed").length,
      },
      layout: r.layout ?? "classic",
      phase: r.phase,
      q: r.q,
      total: QUESTIONS,
      rounds: ROUNDS,
      perRound: PER_ROUND,
      round: r.phase === "final" ? ROUNDS - 1 : roundOf(r.q ?? 0),
      roundEnd: writing ? end : undefined,
      worth: worth(r.phase === "final" ? 0 : (r.q ?? 0)),
      step,
      question: photo?.question ?? key,
      until: writing ? until : r.until,
      now,
      invite: r.phase === "lobby" && !r.creator ? r.invite : undefined,
      pairing: pairing?.pin,
      pairingUntil: pairing?.expires,
      generator: generatorStatus(me, now),
      missed:
        (!r.auto &&
          writing &&
          me?.step > end - PER_ROUND &&
          !me.entries[me.step - 1]) ||
        undefined,
      draft: me?.draft,
      mine: me?.entries[r.q]?.job,
      vote: me?.vote,
      players: r.players.map((x) => ({
        id: canManage ? x.id : undefined,
        name: x.name,
        score: x.score,
        submitted: writing && x.step >= end,
        progress: display && writing ? x.step : undefined,
        sent: display && writing ? !!x.entries[step] : undefined,
        voted: !!x.vote,
      })),
      entries: r.order.map((id) => {
        const { x, e } = this.find(r, id);
        return r.phase === "reveal"
          ? {
              id,
              name: x.name,
              prompt: e.prompt,
              votes: e.votes,
              points: e.votes * worth(r.q),
            }
          : { id };
      }),
    });
  }
}
