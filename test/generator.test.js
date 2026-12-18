import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { join } from "node:path";
import { Miniflare } from "miniflare";
import sharp from "sharp";
import { options } from "../dev.js";

const image = "/9j/AA==";
async function room(t, config = options, settings = {}) {
  const mf = new Miniflare(config);
  t.after(() => mf.dispose());
  const url = String(await mf.ready);
  async function post(path, body = {}) {
    const r = await fetch(url + "api/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return r.ok ? r.json() : r.status;
  }
  const guest = (action, body) => post("guest/" + action, body);
  const host = await post("create", { name: "A", ...settings });
  const { code } = host;
  const { invite, displayToken } = await post("state", host);
  const seats = [host];
  for (const name of ["B", "C"])
    seats.push(await guest("join", { code, name, invite }));
  const display = { code, token: displayToken };
  const pair = async (seat) => {
    const { pairing } = await guest("connect", seat);
    const { secret } = await guest("pair", { code, pin: pairing });
    assert.ok(secret);
    return { code, secret };
  };
  const draw = async (seat, prompt) => {
    const { step, until } = await guest("state", seat);
    return guest("draw", { ...seat, step, until, prompt });
  };
  return { url, post, guest, host, seats, display, code, pair, draw };
}

test("one private code per seat, Cloud and manual players finish five questions offline", async (t) => {
  const { post, guest, host, seats, display, code, pair, draw } = await room(t);
  const [, b, c] = seats;
  assert.equal(await guest("connect", display), 403);
  const { pairing } = await post("connect", host);
  assert.match(pairing, /^[a-f0-9]{20}$/);
  for (const seat of [display, b, c])
    assert.ok(!JSON.stringify(await guest("state", seat)).includes(pairing));
  const attempts = await Promise.all(
    [1, 2].map(() => guest("pair", { code, pin: pairing })),
  );
  assert.equal(attempts.filter((a) => a === 403).length, 1);
  const aGen = { code, secret: attempts.find((a) => a.secret).secret };
  const bGen = await pair(b);
  assert.equal(await guest("state", { code, token: aGen.secret }), 401);
  assert.equal(
    await guest("task", { code, secret: host.token, claim: "fake" }),
    410,
  );
  assert.deepEqual(await guest("task", { ...aGen, claim: "hello" }), {
    idle: true,
  });
  assert.equal((await post("rules", host)).generator, "connected");
  assert.equal((await post("start", host)).generator, "connected");
  for (let step = 0; step < 5; step++) {
    const prompt = "A's answer " + step;
    const queued = await draw(host, prompt);
    assert.equal(queued.generator, "queued");
    assert.equal(await draw(host, "replacement"), 400);
    for (const seat of [display, b, c]) {
      const s = await guest("state", seat);
      assert.ok(!JSON.stringify(s).includes(prompt));
      assert.ok(!JSON.stringify(s).includes(aGen.secret));
    }
    const a = await guest("task", { ...aGen, claim: "first" });
    assert.equal(a.prompt, prompt);
    assert.equal(a.question, queued.question);
    assert.equal((await guest("task", { ...aGen, claim: "first" })).id, a.id);
    assert.equal(await guest("task", { ...aGen, claim: "duplicate" }), 409);
    assert.deepEqual(await guest("task", { ...bGen, claim: "idle" }), {
      idle: true,
    });
    await draw(b, "B's answer");
    const other = await guest("task", { ...bGen, claim: "second" });
    assert.equal(other.prompt, "B's answer");
    assert.equal(await guest("finish", { ...bGen, id: a.id, image }), 409);
    assert.equal(
      await guest("finish", { ...aGen, id: a.id, image: "bad" }),
      400,
    );
    const delivery = { ...aGen, id: a.id, image, prompt: "overwritten" };
    const receipt = await guest("finish", delivery);
    assert.deepEqual(receipt, { ok: true, done: step === 4 });
    assert.deepEqual(await guest("finish", delivery), receipt);
    assert.equal((await guest("state", host)).step, step + 1);
    assert.equal(
      (await guest("finish", { ...bGen, id: other.id, image })).ok,
      true,
    );
    await guest("upload", { ...c, step, prompt: "manual", image });
  }
  assert.equal(await guest("task", { ...aGen, claim: "late" }), 410);
  // No generator heartbeat should make the shared runner appear online.
  assert.equal((await guest("config")).online, false);
  for (let q = 0; q < 5; q++) {
    const states = await Promise.all(seats.map((seat) => guest("state", seat)));
    assert.ok(
      states.every((s) => s.phase === "vote" && s.entries.length === 3),
    );
    assert.deepEqual(
      states[0].entries,
      (await guest("state", display)).entries,
    );
    assert.ok(states[0].entries.every((e) => Object.keys(e).length === 1));
    for (const [i, seat] of seats.entries())
      await guest("vote", { ...seat, id: states[(i + 1) % 3].mine });
    const reveal = await guest("state", display);
    assert.equal(
      reveal.entries.find((e) => e.name === "A").prompt,
      "A's answer " + q,
    );
    await post("start", host);
  }
  const end = await post("state", host);
  assert.equal(end.phase, "final");
  assert.deepEqual(
    end.players.map((p) => p.score),
    [500, 500, 500],
  );
  await post("rules", host);
  const fresh = await pair(b);
  await post("start", host);
  assert.equal(await guest("task", { ...bGen, claim: "old" }), 410);
  assert.deepEqual(await guest("task", { ...fresh, claim: "fresh" }), {
    idle: true,
  });
});

test("replacement, manual takeover and failed rendering keep control with the player", async (t) => {
  const { host, seats, post, guest, pair, draw, code } = await room(t);
  const seat = seats[1];
  const { pairing } = await guest("connect", seat);
  const first = await pair(seat);
  assert.equal(await guest("pair", { code, pin: pairing }), 403);
  await post("start", host);
  await draw(seat, "preserve this");
  const job = await guest("task", { ...first, claim: "one" });
  assert.equal((await guest("disconnect", seat)).draft, "preserve this");
  const second = await pair(seat);
  assert.equal(await guest("finish", { ...first, id: job.id, image }), 410);
  await draw(seat, "try again");
  const next = await guest("task", { ...second, claim: "two" });
  assert.notEqual(job.id, next.id);
  const manual = await guest("upload", {
    ...seat,
    step: 0,
    image,
    prompt: "manual",
  });
  assert.equal(manual.step, 1);
  assert.equal(manual.draft, undefined);
  assert.equal(await guest("finish", { ...second, id: next.id, image }), 409);
  await draw(seat, "fallback");
  const last = await guest("task", { ...second, claim: "three" });
  assert.deepEqual(
    await guest("finish", { ...second, id: last.id, failed: true }),
    { ok: true, done: true },
  );
  const s = await guest("state", seat);
  assert.equal(s.draft, "fallback");
  assert.equal(s.generator, "failed");
  assert.equal(s.step, 1);
  assert.equal(
    (await guest("upload", { ...seat, step: 1, prompt: s.draft, image })).step,
    2,
  );
});

test("a full room can draw concurrently without feeding the shared runner", async (t) => {
  const { url, host, seats, guest, code, post, pair, draw } = await room(t);
  const { invite } = await post("state", host);
  for (const name of ["D", "E", "F", "G", "H"])
    seats.push(await guest("join", { code, invite, name }));
  const helpers = await Promise.all(seats.map(pair));
  await post("start", host);
  for (let step = 0; step < 5; step++) {
    await Promise.all(
      seats.map(async (seat, i) => {
        const prompt = "seat " + i + " question " + step;
        const s = await draw(seat, prompt);
        assert.equal(s.step, step);
        const { id, prompt: answer } = await guest("task", {
          ...helpers[i],
          claim: "request",
        });
        assert.equal(answer, prompt);
        const ack = await guest("finish", { ...helpers[i], id, image });
        assert.equal(ack.done, step === 4);
      }),
    );
  }
  assert.equal((await post("state", host)).entries.length, 8);
  assert.equal((await guest("config")).online, false);
  const claim = await fetch(url + "api/vm/claim", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + options.bindings.RUNNER_SECRET,
    },
    body: "{}",
  });
  assert.equal(await claim.json(), null);
  const shared = await post("create", { name: "A", auto: true });
  assert.equal(await post("connect", shared), 400);
  assert.equal(
    await guest("task", {
      ...helpers[0],
      code: shared.code,
      claim: "wrong room",
    }),
    410,
  );
});

test("deadlines discard expired codes and jobs even before the next browser poll", async (t) => {
  // Move only this test Worker's clock. No changes to the live API.
  const { host, code, guest, post, pair, draw } = await room(t, {
    ...options,
    script:
      options.script +
      `
      const clock = Date.now;
      const act = Party.prototype.act;
      let offset = 0;
      Date.now = () => clock() + offset;
      Party.prototype.act = function(a,b,req){
        offset += b.jump || 0;
        return act.call(this,a,b,req);
      };
    `,
  });
  const { pairing, pairingUntil, now } = await guest("connect", host);
  assert.equal(pairingUntil - now, 300000);
  assert.equal(await guest("pair", { code, pin: pairing, jump: 300001 }), 403);
  const expired = await guest("state", host);
  assert.equal(expired.generator, "expired");
  assert.equal(expired.pairing, undefined);
  assert.equal(expired.pairingUntil, undefined);
  const gen = await pair(host);
  await post("start", host);
  await draw(host, "too late");
  const job = await guest("task", { ...gen, claim: "claim" });
  assert.equal(
    await guest("finish", { ...gen, id: job.id, image, jump: 184000 }),
    409,
  );
  const s = await post("state", host);
  assert.equal(s.step, 1);
  assert.equal(s.missed, true);
  assert.equal(s.draft, undefined);
  assert.equal(s.generator, "offline");
  assert.deepEqual(await guest("task", { ...gen, claim: "next" }), {
    idle: true,
  });
  assert.equal((await post("state", host)).generator, "connected");
});

test(
  "the helper uses the Cloud HTTPS proxy for pairing",
  {
    skip: !http.setGlobalProxyFromEnv,
  },
  async (t) => {
    // Refuse the tunnel before TLS so no pairing data leaves the helper.
    const proxy = http.createServer();
    t.after(() => proxy.close());
    let target;
    proxy.on("connect", (req, socket) => {
      target = req.url;
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const env = {
      HTTPS_PROXY: "http://127.0.0.1:" + proxy.address().port,
    };
    const child = execFile(
      process.execPath,
      ["generator.mjs", "pair", "https://game.invalid"],
      { env, timeout: 5000 },
    );
    child.stdin.end("ABCDE-0123456789abcdef0123");
    const [status] = await once(child, "exit");
    assert.equal(status, 1);
    assert.equal(target, "game.invalid:443");
  },
);

test("the served helper pairs, loads the illustrated setup, converts a PNG and delivers it", async (t) => {
  const { url, host, post, guest, seats, code, draw } = await room(t, options, {
    mode: "pictures",
  });
  const dir = await mkdtemp(join(process.cwd(), "dist", "helper-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const helper = await (await fetch(url + "api/guest/generator.mjs")).text();
  assert.equal(helper, await readFile("generator.mjs", "utf8"));
  const sha = createHash("sha256").update(helper).digest("hex");
  assert.ok((await (await fetch(url + "play")).text()).includes(sha));
  await writeFile(join(dir, "generator.mjs"), helper);
  const run = (args, input = "") =>
    new Promise((resolve, reject) => {
      const proc = execFile(
        process.execPath,
        ["generator.mjs", ...args],
        { cwd: dir, timeout: 10000 },
        (err, out) => (err ? reject(err) : resolve(JSON.parse(out))),
      );
      proc.stdin.end(input);
    });
  const seat = seats[1];
  const { pairing } = await guest("connect", seat);
  assert.deepEqual(await run(["pair", url], code + "-" + pairing), {
    paired: true,
  });
  await post("start", host);
  await draw(seat, "a tiny snail");
  const job = await run(["wait"]);
  assert.equal(job.prompt, "a tiny snail");
  const card = await guest("state", seat);
  assert.equal(job.question, card.question);
  assert.equal(job.reference, "setup-" + card.photo.id + ".jpg");
  assert.deepEqual(
    await readFile(join(dir, job.reference)),
    await readFile("photos/" + card.photo.id + ".jpg"),
  );
  // Simulate losing stdout when wait exits immediately in a Cloud shell.
  const recovered = await run(["wait"]);
  assert.equal(recovered.id, job.id);
  assert.equal(recovered.prompt, job.prompt);
  await sharp({
    create: { width: 1600, height: 1200, channels: 3, background: "orange" },
  })
    .png()
    .toFile(join(dir, "example.png"));
  assert.deepEqual(await run(["send", job.id, "example.png"]), {
    ok: true,
    done: false,
  });
  await draw(seat, "a tiny snail again");
  const next = await run(["wait"]);
  assert.notEqual(next.id, job.id);
  assert.equal(next.prompt, "a tiny snail again");
  await run(["send", next.id, "example.png"]);
  for (const p of seats) {
    for (let step = p === seat ? 2 : 0; step < 5; step++)
      await guest("upload", { ...p, step, image, prompt: "manual" });
  }
  const s = await guest("state", seat);
  const response = await fetch(url + "api/guest/image", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...seat, id: s.mine }),
  });
  const meta = await sharp(
    Buffer.from(await response.arrayBuffer()),
  ).metadata();
  assert.equal(meta.format, "jpeg");
  assert.equal(meta.width, 960);
  assert.deepEqual(await run(["wait"]), { done: true });
  await assert.rejects(readFile(join(dir, ".promptionary-session")), {
    code: "ENOENT",
  });
});
