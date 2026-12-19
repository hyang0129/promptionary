import { test } from "node:test";
import assert from "node:assert/strict";
import { Miniflare } from "miniflare";
import { options } from "../dev.js";
import { generate, runOne, client } from "../runner.js";
import { cards, partyCards } from "../cards.js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

test("two distinct decks of 100 short questions, one blank per Party Blanks card", () => {
  assert.equal(cards.length, 100);
  assert.equal(partyCards.length, 100);
  const all = [...cards, ...partyCards];
  assert.equal(new Set(all.map((q) => q.trim().toLowerCase())).size, 200);
  assert.ok(all.every((q) => q.length <= 140));
  for (const q of partyCards) assert.match(q, /^[^_]*___[^_]*$/);
});

test("3 rounds of 3: prompts generate in order, each round votes before the next, thin questions skipped, last round double, rematch", async (t) => {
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
  assert.equal(await call("create", { auto: true, name: "Me" }), 400);
  await vm("ping");
  const host = await call("create", { auto: true, name: "A" });
  const tv = {
    code: host.code,
    token: (await call("state", host)).displayToken,
  };
  const join = (name) => call("join", { code: host.code, name });
  const players = [host, await join("B"), await join("C")];
  assert.equal(await call("start", players[1]), 400);
  const asked = [];
  for (let game = 0; game < 2; game++) {
    if (game) assert.equal((await call("rules", host)).phase, "rules");
    let s = await call("start", { ...host, question: "injected" });
    assert.equal(s.phase, "write");
    assert.equal(s.layout, "classic");
    assert.equal(s.textDeck, "original");
    assert.equal(s.total, 9);
    const questions = [];
    for (let round = 0; round < 3; round++) {
      // round-robin, as a real room fills in
      for (let step = round * 3; step < round * 3 + 3; step++)
        for (const [j, p] of players.entries()) {
          s = await call("state", p);
          assert.equal(s.phase, "write");
          assert.equal(s.step, step);
          assert.equal(s.roundEnd, round * 3 + 3);
          assert.equal(s.worth, round === 2 ? 200 : 100);
          if (j === 0) questions.push(s.question);
          const data = { ...p, step, prompt: `p${j}q${step}` };
          const next = await call("submit", data);
          assert.equal(next.step, step + 1);
          assert.equal(await call("submit", data), 400);
          // Finishing a round hides the next round's card.
          if (step === round * 3 + 2 && j < 2) {
            assert.equal(next.phase, "write");
            assert.equal(next.question, undefined);
            assert.equal(
              await call("submit", { ...p, step: step + 1, prompt: "early" }),
              400,
            );
          }
        }
      s = await call("state", host);
      assert.equal(s.phase, "wait");
      assert.equal(s.q, round * 3);
      assert.equal(s.question, questions[round * 3]);
      // the runner takes them in submission order; question 2 gets one picture and is skipped
      const claimed = [];
      for (let k = 0; k < 9; k++)
        assert.ok(
          await runOne(vm, async (job) => {
            claimed.push(job.prompt);
            assert.equal(job.question, questions[+job.prompt.at(-1)]);
            return job.prompt.endsWith("q1") && job.prompt !== "p0q1"
              ? undefined
              : "/9j/AA==";
          }),
        );
      assert.deepEqual(
        claimed.slice(0, 3),
        ["p0", "p1", "p2"].map((x) => x + "q" + round * 3),
      );
      assert.equal(await vm("claim"), null);
      for (const q of [0, 1, 2]
        .map((i) => round * 3 + i)
        .filter((q) => q !== 1)) {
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
            assert.ok(
              v.entries.every((e) => e.points === (round === 2 ? 200 : 100)),
            );
          }
        }
        assert.equal(await call("start", players[1]), 400);
        s = await call("start", host);
      }
      // The next round's writing starts with a fresh clock for everyone.
      if (round < 2) {
        assert.equal(s.phase, "write");
        assert.equal(s.step, round * 3 + 3);
        assert.equal(s.until - s.now, 60000);
      }
    }
    assert.equal(new Set(questions).size, 9);
    assert.ok(questions.every((q) => cards.includes(q) && !asked.includes(q)));
    asked.push(...questions);
    assert.equal(s.phase, "final");
    const { recap } = await call("guest/state", tv);
    assert.equal(recap.length, 9);
    assert.equal(recap[1].question, questions[1]);
    assert.equal(recap[1].entries.length, 1);
    assert.equal(recap[1].entries[0].votes, 0);
    // Round 1 skips a question: 2 × 100. Round 2: 3 × 100. Round 3: 3 × 200.
    assert.deepEqual(
      s.players.map((p) => p.score),
      [1100, 1100, 1100],
    );
  }
  assert.equal(await call("start", host), 400);
  await call("rules", host);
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
test "$3" = "--image"
test -f "$4"
test "$(basename "$4")" = "p101.jpg"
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
    { deadline: Date.now() + 10000, photo: "p101" },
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

test("Google sign-in protects hosting while QR and room-code guests can play", async (t) => {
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
    bindings: {
      ...bindings,
      ACCESS_TEAM: team,
      ACCESS_AUD: aud,
      ADMIN_EMAIL: "A@gmail.com",
    },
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

  // Both guest paths ignore identity headers and grant only a player seat.
  for (const path of ["play", "play/?room=ABCDE", "play?room=ABCDE&k=key"]) {
    const page = await fetch(url + path);
    assert.equal(page.status, 200);
    assert.equal(page.url, url + path.replace("play/", "play"));
    assert.match(page.headers.get("content-type"), /text\/html/);
    await page.body.cancel();
  }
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
  assert.equal(await join("B", "0".repeat(32)), 403);
  const b = await join("B", invite);
  assert.equal(b.code, host.code);
  const c = await post("guest/join", {
    code: " " + host.code.toLowerCase() + " ",
    name: "C",
    host: true,
  });
  assert.equal(c.code, host.code);
  assert.ok(c.token && c.token !== b.token && c.token !== host.token);
  const manual = await post("guest/state", c);
  assert.equal(manual.host, false);
  assert.equal(manual.displayToken, undefined);
  assert.equal(await post("guest/start", c), 403);
  assert.equal(await post("guest/state", { code: host.code }), 401);
  const seen = await post("guest/state", b);
  assert.deepEqual(
    seen.players.map((p) => p.name),
    ["A", "B", "C"],
  );
  assert.equal(await post("guest/start", b), 403);
  assert.equal((await post("start", host, good)).phase, "write");
  assert.equal((await post("guest/state", c)).phase, "write");
  assert.equal(await join("Too late"), 400);

  const screen = await post("create", { display: true }, good);
  const phone = { code: screen.code, name: "Host" };
  const other = await token({ email: "other@gmail.com" });
  assert.equal(await post("recover", phone, good), 403);
  assert.equal(await post("join", phone, other), 403);
  assert.equal(await post("guest/join", phone), 403);
  assert.equal(await post("guest/join", phone, good), 403);
  const seat = await post("join", phone, good);
  assert.equal((await post("state", seat, good)).host, true);
  const lobby = await post("state", screen, good);
  const guest = await post("guest/join", {
    ...phone,
    name: "Guest",
    invite: lobby.invite,
    host: true,
  });
  assert.equal((await post("guest/state", guest)).host, false);
  assert.equal(await post("guest/start", guest), 403);
  const managed = await post("state", screen, good);
  assert.equal(managed.canManage, true);
  assert.ok(managed.players[1].id);
  assert.equal(JSON.stringify(managed).includes("gmail.com"), false);
  const drop = { ...screen, playerId: managed.players[1].id, phase: "lobby" };
  const viewer = await post("guest/state", screen);
  assert.equal(viewer.canManage, false);
  assert.equal(viewer.players[1].id, undefined);
  assert.equal((await post("state", screen, other)).canManage, false);
  assert.equal(await post("guest/kick", drop, good), 403);
  assert.equal(await post("kick", drop, other), 403);
  assert.equal(await post("kick", { ...drop, token: guest.token }, good), 403);
  assert.equal(
    await post("kick", { ...drop, playerId: managed.players[0].id }, good),
    403,
  );
  assert.equal(await post("kick", { ...drop, phase: "write" }, good), 409);
  assert.equal((await post("kick", drop, good)).players.length, 1);
  assert.equal(await post("guest/state", guest), 401);
  const replacement = await post("guest/join", {
    code: screen.code,
    name: "Guest",
  });
  assert.ok(replacement.token && replacement.token !== guest.token);
  assert.equal(await post("kick", drop, good), 409);
  assert.equal(await post("guest/recover", screen, good), 403);
  assert.equal(await post("recover", screen, other), 403);
  assert.equal(await post("recover", phone), 403);
  const recovered = await post("recover", { code: screen.code }, good);
  assert.ok(recovered.token && recovered.token !== seat.token);
  assert.equal(await post("state", seat, good), 401);
  const restored = await post("state", recovered, good);
  assert.equal(restored.host, true);
  assert.equal(restored.players[0].id, managed.players[0].id);
  assert.deepEqual(
    restored.players.map((p) => p.name),
    ["Host", "Guest"],
  );

  // No identity or seat is needed to submit. Even other approved hosts
  // and the automated check identity must not see the owner's inbox.
  assert.equal((await post("guest/config", {})).admin, false);
  assert.equal((await post("config", {}, good)).admin, true);
  assert.equal((await post("config", {}, other)).admin, false);
  assert.equal(await post("guest/feedback", { message: "   " }), 400);
  assert.equal(await post("guest/feedback", { message: "x".repeat(501) }), 400);
  const message = "<b>More picture packs</b>";
  assert.deepEqual(await post("guest/feedback", { ...guest, message }), {
    ok: true,
  });
  assert.equal(await post("guest/inbox", {}, good), 403);
  assert.equal(await post("inbox", {}), 403);
  assert.equal(await post("inbox", {}, other), 403);
  assert.equal(
    await post(
      "inbox",
      {},
      await token({ email: undefined, common_name: "svc.access" }),
    ),
    403,
  );
  const { items } = await post("inbox", {}, good);
  assert.equal(items.length, 1);
  assert.equal(items[0].message, message);
  assert.deepEqual(Object.keys(items[0]).sort(), ["created", "id", "message"]);
  const change = { id: items[0].id, archive: true };
  assert.equal(await post("inbox", change, other), 403);
  assert.deepEqual((await post("inbox", change, good)).items, []);
  assert.deepEqual(
    (await post("inbox", { archived: true }, good)).items,
    items,
  );
  assert.deepEqual(
    (await post("inbox", { ...change, archive: false }, good)).items,
    items,
  );
  for (let i = 0; i < 2; i++)
    assert.equal((await post("guest/feedback", { message })).ok, true);
  assert.equal(await post("guest/feedback", { message }), 429);
  assert.equal((await post("guest/state", replacement)).phase, "lobby");
});

test("TV removal and host recovery preserve active seats and discard stale votes", async (t) => {
  const mf = new Miniflare(options);
  t.after(() => mf.dispose());
  const url = String(await mf.ready);
  const post = async (action, body) => {
    const res = await fetch(url + "api/" + action, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? res.json() : res.status;
  };
  const screen = await post("create", { display: true });
  const { code } = screen;
  const host = await post("join", { code, name: "Host" });
  const seats = [host];
  for (const name of ["B", "C", "D"])
    seats.push(await post("guest/join", { code, name }));
  const lobby = await post("state", screen);
  await post("start", host);
  for (const p of seats) {
    for (let step = 0; step < 3; step++)
      await post("upload", { ...p, step, prompt: "Answer", image: "/9j/AA==" });
  }
  const target = await post("guest/state", seats[3]);
  assert.equal(target.phase, "vote");
  const before = await post("vote", { ...host, id: target.mine });
  assert.equal(before.vote, target.mine);
  const kick = (index, phase) =>
    post("kick", { ...screen, phase, playerId: lobby.players[index].id });
  const after = await kick(3, "vote");
  assert.equal(after.entries.length, 3);
  assert.ok(after.entries.every((e) => e.id !== target.mine));
  assert.equal((await post("state", host)).vote, undefined);
  assert.equal(await post("guest/state", seats[3]), 401);
  assert.equal(
    await post("guest/image", { ...seats[1], id: target.mine }),
    404,
  );
  for (const seat of seats.slice(0, 3)) {
    const { mine } = await post("state", seat);
    await post("vote", {
      ...seat,
      id:
        mine === before.mine
          ? after.entries.find((e) => e.id !== mine).id
          : before.mine,
    });
  }
  const resume = await post("recover", { code });
  const reveal = await post("state", resume);
  assert.equal(reveal.phase, "reveal");
  assert.equal(reveal.mine, before.mine);
  assert.equal(reveal.players[0].score, 200);
  assert.equal(reveal.players[0].id, lobby.players[0].id);
  assert.equal(await post("state", host), 401);
  assert.equal((await post("start", resume)).phase, "vote");
  assert.equal(await kick(2, "vote"), 409);
  const reset = await post("kick", {
    ...screen,
    phase: "vote",
    playerId: lobby.players[2].id,
    endGame: true,
  });
  assert.equal(reset.phase, "lobby");
  assert.equal(reset.players.length, 2);
  assert.ok((await post("guest/join", { code, name: "C" })).token);
  assert.equal((await post("start", resume)).phase, "write");
});

test("guest joins count failures across rooms, isolate IPs and reset after a minute", async (t) => {
  const mf = new Miniflare({
    ...options,
    script:
      options.script +
      `
      const originalFetch = Party.prototype.fetch;
      let now = Date.now();
      Date.now = () => now;
      Party.prototype.fetch = function(req) {
        if (req.headers.has("test-next-minute")) now += 60000;
        return originalFetch.call(this, req);
      };
    `,
  });
  t.after(() => mf.dispose());
  const url = String(await mf.ready);
  const post = (path, body, headers = {}) =>
    fetch(url + "api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "192.0.2.1",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const host = await (await post("create", { name: "Host" })).json();
  const { code } = host;
  const { invite } = await (await post("state", host)).json();
  const join = (data, headers) =>
    post("guest/join", { code, name: "Guest", ...data }, headers);
  const first = await (await join({ name: "First" })).json();
  assert.ok(first.token);
  assert.equal((await join({ code: code + "X" })).status, 400);
  assert.equal((await join({ invite: "wrong" })).status, 403);
  // I and O are never generated for rooms.
  for (let i = 0; i < 17; i++)
    assert.equal((await join({ code: i % 2 ? "IIIII" : "OOOOO" })).status, 404);
  const limited = await join({});
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal((await join({ invite })).status, 429);
  assert.equal((await post("guest/state", first)).status, 200);
  assert.equal((await post("join", { code, name: "Signed in" })).status, 200);
  assert.equal(
    (await join({ name: "Other" }, { "CF-Connecting-IP": "192.0.2.2" })).status,
    200,
  );
  assert.equal((await join({}, { "test-next-minute": "1" })).status, 200);
  for (const name of ["Six", "Seven", "Eight"])
    assert.equal((await join({ name })).status, 200);
  assert.equal((await join({ name: "Ninth" })).status, 400);
  for (const action of ["state", "pair", "task", "finish"]) {
    const invalid = await post("guest/" + action, { code });
    const absent = await post("guest/" + action, { code: "IIIII" });
    assert.equal(invalid.status, absent.status);
    assert.deepEqual(await invalid.json(), await absent.json());
  }
});

test("display room: the host plays on a phone, the TV can only watch", async (t) => {
  const mf = new Miniflare(options);
  t.after(() => mf.dispose());
  const url = String(await mf.ready);
  const post = async (path, body) => {
    const res = await fetch(url + "api/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return res.status;
    return path.endsWith("image")
      ? res.headers.get("content-type")
      : res.json();
  };
  const screen = await post("create", { display: true, layout: "gallery" });
  const { code } = screen;
  const state = () => post("state", screen);
  const empty = await state();
  assert.deepEqual(empty.players, []);
  assert.equal(empty.host, false);
  assert.equal(empty.display, true);
  assert.equal(empty.invite, undefined);
  assert.equal(
    await post("guest/join", { code, name: "Guest", invite: screen.token }),
    403,
  );
  assert.equal(await post("join", { ...screen, name: "Display" }), 403);
  const host = await post("join", { code, name: "Host" });
  const lobby = await post("state", host);
  assert.equal(lobby.host, true);
  assert.equal(lobby.layout, "gallery");
  assert.equal(lobby.displayToken, screen.token);
  const { invite } = lobby;
  const join = (name) => post("guest/join", { code, invite, name });
  const players = [host, await join("B"), await join("C")];
  const guest = await post("guest/state", players[1]);
  assert.equal(guest.host, false);
  assert.equal(guest.layout, "gallery");
  assert.equal(guest.displayToken, undefined);
  assert.equal((await state()).players.length, 3);
  assert.equal(await post("start", { code, token: invite }), 401);
  assert.equal(await post("start", screen), 403);
  assert.equal(await post("rules", screen), 403);
  assert.equal(await post("guest/rules", players[1]), 403);
  assert.equal((await post("rules", host)).phase, "rules");
  for (const p of [screen, ...players]) {
    const rules = await post("state", p);
    assert.equal(rules.phase, "rules");
    assert.equal(rules.until, 0);
    assert.equal(rules.question, undefined);
  }
  assert.equal(await join("Late"), 400);
  const first = await post("start", host);
  const upload = (p, step) =>
    post("upload", { ...p, step, image: "/9j/AA==", prompt: "secret " + step });
  assert.equal(await upload(screen, 0), 403);
  assert.equal(await post("submit", { ...screen, step: 0, prompt: "hi" }), 403);
  await upload(host, 0);
  await upload(host, 1);
  const writing = await state();
  assert.equal(writing.question, first.question);
  assert.equal(writing.until, first.until);
  assert.equal(writing.players[0].sent, true);
  assert.equal(writing.players[0].progress, 2);
  assert.equal(writing.players[1].sent, false);
  assert.equal(JSON.stringify(writing).includes("secret"), false);
  for (let q = 0; q < 9; q++) {
    if (q % 3 === 0)
      for (let step = q; step < q + 3; step++) {
        for (const p of players)
          if (p !== host || step >= 2) await upload(p, step);
        if (step === 0) assert.equal((await state()).step, 1);
      }
    const vote = await post("guest/state", screen);
    assert.equal(vote.phase, "vote");
    assert.equal(vote.layout, "gallery");
    assert.equal(vote.host, false);
    assert.equal(vote.mine, undefined);
    assert.equal(vote.vote, undefined);
    const { entries } = await post("state", host);
    assert.deepEqual(vote.entries, entries);
    assert.ok(entries.every((e) => Object.keys(e).length === 1));
    const id = entries[0].id;
    assert.equal(await post("guest/image", { ...screen, id }), "image/jpeg");
    assert.equal(await post("guest/vote", { ...screen, id }), 403);
    for (const p of players) {
      const { mine } = await post("state", p);
      await post("vote", { ...p, id: entries.find((e) => e.id !== mine).id });
    }
    const reveal = await state();
    assert.equal(reveal.phase, "reveal");
    assert.ok(
      reveal.entries.every((e) => e.prompt === "secret " + q && e.name),
    );
    assert.equal(await post("start", screen), 403);
    await post("start", host);
  }
  assert.equal((await state()).phase, "final");
  assert.equal((await post("rules", host)).phase, "rules");
  assert.equal((await post("start", host)).phase, "write");
  assert.equal((await state()).step, 0);
  assert.equal((await post("guest/state", players[1])).layout, "gallery");
});

test("host deck choices, mixed hands, rematches and runner agreement", async (t) => {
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
  await vm("ping");
  const { default: photos } = await import("../photos.json", {
    with: { type: "json" },
  });
  assert.equal(photos.length, 100);
  for (const field of ["id", "question", "subject"])
    assert.equal(new Set(photos.map((x) => x[field])).size, 100);
  const unique = new Set();
  // A host can pick any one pack and one format for a complete game.
  const formats = new Set(photos.map((p) => p.format));
  assert.equal(formats.size, 4);
  for (const pack of new Set(photos.map((p) => p.pack)))
    for (const format of formats)
      assert.ok(
        photos.filter((p) => p.pack === pack && p.format === format).length >=
          5,
        pack + " " + format,
      );

  assert.deepEqual(
    new Set(photos.map((p) => p.pack)),
    new Set(["Famous People", "Recent Events", "Memes"]),
  );
  for (const p of photos) {
    assert.ok(p.subject && p.format);
    assert.equal(
      !!p.source?.startsWith("https://"),
      p.pack === "Recent Events",
    );
    const response = await fetch(url + "api/guest/photo/" + p.id + ".jpg");
    assert.equal(response.headers.get("content-type"), "image/jpeg");
    const image = Buffer.from(await response.arrayBuffer());
    const meta = await sharp(image).metadata();
    unique.add(
      Buffer.from(await crypto.subtle.digest("SHA-256", image)).toString("hex"),
    );
    assert.ok(meta.width >= 300 && meta.height === meta.width);
  }
  assert.equal(unique.size, 100);
  assert.equal(
    await call("create", { mode: "pictures", name: "A", packs: [] }),
    400,
  );
  for (const [mode, requested, expected, n] of [
    ["text", "party", "party", 0],
    ["mixed", "party", "party", 3],
    ["mixed", "original", "original", 3],
    ["pictures", "party", "original", 9],
    ["text", "unknown", "original", 0],
  ]) {
    const host = await call("create", {
      mode,
      textDeck: requested,
      name: "A",
      auto: true,
      packs: ["Famous People"],
      layout: "gallery",
    });
    const players = [host];
    for (const name of ["B", "C"])
      players.push(await call("join", { code: host.code, name }));
    const deck = expected === "party" ? partyCards : cards;
    const asked = new Set();
    for (let game = 0; game < 2; game++) {
      if (game) await call("rules", host);
      await call("start", { ...host, textDeck: "original" });
      let seen = 0;
      for (let step = 0; step < 9; step++) {
        const states = await Promise.all(players.map((p) => call("state", p)));
        const s = states[0];
        assert.equal(s.mode, mode);
        assert.ok(!asked.has(s.question));
        asked.add(s.question);
        if (s.photo) {
          assert.equal(s.photo.pack, "Famous People");
          assert.equal(s.question, s.photo.question);
          seen++;
        } else assert.ok(deck.includes(s.question));
        for (const [i, p] of players.entries()) {
          assert.equal(states[i].textDeck, expected);
          assert.equal(states[i].question, s.question);
          assert.deepEqual(states[i].photo, s.photo);
          await call("submit", { ...p, step, prompt: "comic", photo: "p999" });
          const claim = await vm("claim");
          assert.equal(claim.photo, s.photo?.id);
          assert.equal(claim.question, s.question);
          await vm("result", { id: claim.id, image: "/9j/AA==" });
        }
        if (step % 3 < 2) continue;
        // Mixed games show one illustration in every round.
        if (mode === "mixed") assert.equal(seen, (step + 1) / 3);
        for (let i = 0; i < 3; i++) {
          const s = await call("state", host);
          assert.equal(s.phase, "vote");
          for (const p of players) {
            const { mine } = await call("state", p);
            await call("vote", {
              ...p,
              id: s.entries.find((e) => e.id !== mine).id,
            });
          }
          assert.deepEqual((await call("state", host)).photo, s.photo);
          await call("start", host);
        }
      }
      assert.equal(seen, n);
      assert.equal((await call("state", host)).phase, "final");
    }
  }
});
