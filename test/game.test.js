import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { options } from "../dev.js";
import { generate, runOne, client } from "../runner.js";
import { cards } from "../cards.js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

test("100 unique cards", () => {
  assert.equal(cards.length, 100);
  assert.equal(new Set(cards.map((q) => q.trim().toLowerCase())).size, 100);
  assert.ok(cards.every((q) => q.length <= 140 && q.endsWith("?")));
});

test("5-question game: prompts generate in order, vote question by question, thin questions skipped, rematch", async (t) => {
  const mf = new Miniflare(options);
  t.after(() => mf.dispose());
  const url = String(await mf.ready);
  const call = async (path, body = {}) => {
    const res = await fetch(url + "api/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? res.json() : res.status;
  };
  const vm = client(url, "local-runner");
  assert.equal(await call("vm/claim"), 403);
  await vm("ping");
  assert.equal(await call("create", { auto: true, name: "Me" }), 400);
  const host = await call("create", {
    auto: true,
    key: "local-host",
    name: "A",
  });
  const join = (name) => call("join", { code: host.code, name });
  const players = [host, await join("B"), await join("C")];
  assert.equal(await call("start", players[1]), 400);
  const asked = [];
  for (let game = 0; game < 2; game++) {
    let s = await call("start", { ...host, question: "injected" });
    assert.equal(s.phase, "write");
    const questions = [];
    // round-robin, as a real room fills in
    for (let step = 0; step < 5; step++)
      for (const [j, p] of players.entries()) {
        s = await call("state", p);
        assert.equal(s.step, step);
        if (j === 0) questions.push(s.question);
        const data = { ...p, step, prompt: `p${j}q${step}` };
        assert.ok((await call("submit", data)).step === step + 1);
        assert.equal(await call("submit", data), 400);
      }
    assert.equal(new Set(questions).size, 5);
    assert.ok(questions.every((q) => cards.includes(q) && !asked.includes(q)));
    asked.push(...questions);
    s = await call("state", host);
    assert.equal(s.phase, "wait");
    assert.equal(s.question, questions[0]);
    // the runner takes them in submission order; question 2 gets one picture and is skipped
    const claimed = [];
    for (let k = 0; k < 15; k++)
      assert.ok(
        await runOne(vm, async (job) => {
          claimed.push(job.prompt);
          assert.equal(job.question, questions[+job.prompt.at(-1)]);
          return job.prompt.endsWith("q1") && job.prompt !== "p0q1"
            ? undefined
            : "/9j/AA==";
        }),
      );
    assert.deepEqual(claimed.slice(0, 3), ["p0q0", "p1q0", "p2q0"]);
    assert.equal(await vm("claim"), null);
    for (const q of [0, 2, 3, 4]) {
      const states = [];
      for (const p of players) states.push(await call("state", p));
      s = states[0];
      assert.equal(s.phase, "vote");
      assert.equal(s.q, q);
      assert.equal(s.question, questions[q]);
      assert.equal(s.entries.length, 3);
      assert.equal(JSON.stringify(s).includes("q" + q), false);
      assert.equal(JSON.stringify(s).includes(players[1].token), false);
      assert.equal(await call("vote", { ...host, id: s.mine }), 400);
      for (const [j, p] of players.entries()) {
        const v = await call("vote", { ...p, id: states[(j + 1) % 3].mine });
        if (j === 2) {
          assert.equal(v.phase, "reveal");
          assert.deepEqual(
            v.entries.map((e) => e.prompt).sort(),
            ["p0", "p1", "p2"].map((x) => x + "q" + q),
          );
          assert.ok(v.entries.every((e) => e.votes === 1));
        }
      }
      assert.equal(await call("start", players[1]), 400);
      s = await call("start", host);
    }
    assert.equal(s.phase, "final");
    assert.deepEqual(
      s.players.map((p) => p.score),
      [400, 400, 400],
    );
  }
  assert.equal((await call("start", host)).players[0].score, 0);
});

test("Codex CLI isolation, image conversion and hard cutoff", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "runner-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const binary = join(home, "fake");
  await sharp({
    create: { width: 10, height: 10, channels: 3, background: "#ff0000" },
  })
    .png()
    .toFile(join(home, "fixture.png"));
  await writeFile(
    binary,
    `#!/bin/sh
set -e
test -z "${"$"}RUNNER_SECRET"
test -z "${"$"}OPENAI_API_KEY"
cat >/dev/null
id=11111111-1111-1111-1111-111111111111
dir="$CODEX_HOME/generated_images/$id"
mkdir -p "$dir"
cp "$CODEX_HOME/fixture.png" "$dir/one.png"
echo '{"type":"thread.started","thread_id":"11111111-1111-1111-1111-111111111111"}'
`,
    { mode: 0o700 },
  );
  const result = await generate(
    { deadline: Date.now() + 10000 },
    { home, binary },
  );
  assert.ok(result.startsWith("/9j/"));
  await writeFile(binary, "#!/bin/sh\nsleep 30\n");
  const start = Date.now();
  await assert.rejects(
    generate({ deadline: start + 2200 }, { home, binary }),
    /timeout/,
  );
  assert.ok(Date.now() - start < 2000);
});

test("Google sign-in: only a valid Access token reaches the game", async (t) => {
  const team = "team.cloudflareaccess.com",
    aud = "app-aud";
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const jwk = {
    ...(await crypto.subtle.exportKey("jwk", publicKey)),
    kid: "k1",
  };
  const { DEV_EMAIL, ...bindings } = options.bindings;
  const mf = new Miniflare({
    ...options,
    bindings: { ...bindings, ACCESS_TEAM: team, ACCESS_AUD: aud },
    outboundService: (req) =>
      req.url === `https://${team}/cdn-cgi/access/certs`
        ? Response.json({ keys: [jwk] })
        : new Response(null, { status: 404 }),
  });
  t.after(() => mf.dispose());
  const url = String(await mf.ready);
  const b64 = (x) => Buffer.from(x).toString("base64url");
  const token = async (claims, kid = "k1") => {
    const now = Math.floor(Date.now() / 1000);
    const body =
      b64(JSON.stringify({ alg: "RS256", kid })) +
      "." +
      b64(
        JSON.stringify({
          aud: [aud],
          iss: `https://${team}`,
          exp: now + 60,
          email: "A@gmail.com",
          ...claims,
        }),
      );
    const sig = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      privateKey,
      new TextEncoder().encode(body),
    );
    return body + "." + b64(sig);
  };
  const status = async (jwt, path = "config") =>
    (
      await fetch(url + "api/" + path, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-email": "spoof@gmail.com",
          ...(jwt && { "Cf-Access-Jwt-Assertion": jwt }),
        },
        body: "{}",
      })
    ).status;
  assert.equal(await status(null), 403);
  assert.equal(await status(await token({ aud: ["other"] })), 403);
  assert.equal(await status(await token({ iss: "https://evil" })), 403);
  assert.equal(await status(await token({ exp: 1 })), 403);
  assert.equal(await status(await token({ email: "" })), 403);
  assert.equal(
    await status(await token({ email: undefined, common_name: "svc.access" })),
    200,
  );
  assert.equal(await status(await token({}, "k2")), 403);
  const good = await token({});
  assert.equal(await status(good.slice(0, -4) + "AAAA"), 403);
  assert.equal(await status(good), 200);
  assert.equal(await status(good, "vm/ping"), 403);
  await client(url, "local-runner")("ping");

  // QR guests: no Google token, only the room's invite key
  const post = async (path, body, jwt) => {
    const res = await fetch(url + "api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-email": "spoof@gmail.com",
        ...(jwt && { "Cf-Access-Jwt-Assertion": jwt }),
      },
      body: JSON.stringify(body),
    });
    return res.ok ? res.json() : res.status;
  };
  assert.equal(await post("guest/create", { name: "G" }), 403);
  assert.equal(await post("create", { name: "G" }), 403);
  for (const vm of ["vm/claim", "vm/result", "vm", "guest/vm/claim"])
    assert.equal(await post("guest/" + vm, {}), 403);
  const host = await post("create", { name: "A" }, good);
  const { invite } = await post("state", host, good);
  assert.match(invite, /^[0-9a-f]{32}$/);
  const join = (name, key) =>
    post("guest/join", { code: host.code, name, invite: key });
  assert.equal(await join("B"), 403);
  assert.equal(await join("B", "0".repeat(32)), 403);
  const b = await join("B", invite);
  assert.equal(b.code, host.code);
  const seen = await post("guest/state", b);
  assert.deepEqual(
    seen.players.map((p) => p.name),
    ["A", "B"],
  );
  assert.equal(await post("guest/start", b), 403);
});
