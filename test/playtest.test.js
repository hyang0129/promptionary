import assert from "node:assert/strict";
import { test } from "node:test";
import { Miniflare } from "miniflare";
import { options } from "../dev.js";

async function game(t, settings = {}) {
  const mf = new Miniflare({
    ...options,
    script:
      options.script +
      `
      let now = Date.now();
      Date.now = () => now;
      const act = Party.prototype.act;
      Party.prototype.act = function (a,b,req) {
        now += b.jump || 0;
        return act.call(this,a,b,req);
      };
    `,
  });
  t.after(() => mf.dispose());
  const url = String(await mf.ready);
  async function post(path, body) {
    const res = await fetch(url + "api/" + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return res.status;
    return path.endsWith("image")
      ? res.headers.get("content-type")
      : res.json();
  }
  const tv = await post("create", { display: true, ...settings });
  const { code } = tv;
  const host = await post("join", { name: "Alice", code });
  const players = [host];
  for (const name of ["Bob", "Cal"])
    players.push(await post("guest/join", { name, code }));
  await post("start", host);
  const state = (seat) => post("state", seat);
  const upload = (seat, step) =>
    post("guest/upload", {
      ...seat,
      step,
      prompt: "my private answer",
      image: "/9j/AA==",
    });
  async function voteAll() {
    const seats = await Promise.all(players.map(state));
    for (let j = 0; j < players.length; j++)
      await post("guest/vote", {
        ...players[j],
        id: seats[(j + 1) % players.length].mine,
      });
    return state(tv);
  }
  return { post, tv, host, players, state, upload, voteAll };
}

test("Bad prompt reports the current card once per player, privately and without answers", async (t) => {
  const { post, tv, players, state, upload } = await game(t, {
    mode: "pictures",
  });
  const [, b, c] = players;
  const { gameId, question, photo } = await state(b);
  const flag = {
    ...b,
    q: 0,
    gameId,
    message: "wrong question",
    prompt: "private answer",
  };
  assert.equal(await post("guest/flag", { ...flag, token: tv.token }), 401);
  assert.equal(await post("guest/flag", { ...flag, q: 1 }), 409);
  assert.equal(await post("guest/flag", { ...flag, gameId: "old" }), 409);
  const sent = await Promise.all([
    post("guest/flag", flag),
    post("guest/flag", flag),
  ]);
  assert.deepEqual(sent, [{ ok: true }, { ok: true }]);
  assert.equal((await state(b)).step, 0);
  const { items } = await post("inbox", {});
  assert.equal(items.length, 1);
  assert.equal(
    items[0].message,
    "Bad prompt · " + photo.pack + " · " + photo.id + "\n" + question,
  );
  assert.equal(await post("guest/inbox", {}), 403);
  await upload(b, 0);
  assert.equal(await post("guest/flag", flag), 409);
  assert.equal(
    (await post("guest/flag", { ...flag, token: c.token })).ok,
    true,
  );
  assert.equal((await post("inbox", {})).items.length, 2);
});

test("only the last writer or voter gets nudged", async (t) => {
  const { post, tv, players, state, upload } = await game(t);
  for (const player of players.slice(0, 2)) {
    assert.equal((await state(players[2])).nudge, false);
    for (let i = 0; i < 5; i++) await upload(player, i);
  }
  for (const p of [tv, ...players])
    assert.equal((await state(p)).nudge, p === players[2]);
  for (let i = 0; i < 5; i++) await upload(players[2], i);
  const [a, b, c] = await Promise.all(players.map(state));
  assert.equal(c.nudge, false);
  await post("vote", { ...players[0], id: b.mine });
  assert.equal((await state(players[2])).nudge, false);
  await post("vote", { ...players[1], id: c.mine });
  for (const p of [tv, ...players])
    assert.equal((await state(p)).nudge, p === players[2]);
  assert.equal(
    (await post("vote", { ...players[2], id: a.mine })).nudge,
    false,
  );
});

test("a vote timeout gives every picture zero votes and empty rounds still appear", async (t) => {
  const { post, tv, players, upload } = await game(t);
  for (const p of players) await upload(p, 0);
  const vote = await post("state", { ...tv, jump: 2 * 180000 + 3000 });
  assert.equal(vote.phase, "vote");
  const reveal = await post("state", { ...tv, jump: 45000 });
  assert.equal(reveal.phase, "reveal");
  assert.ok(reveal.entries.every((e) => e.votes === 0));
  // Questions 2 and 3 have no pictures, so round 2 starts writing at once.
  const next = await post("state", { ...tv, jump: 12000 });
  assert.equal(next.phase, "write");
  assert.equal(next.step, 3);
  assert.equal(next.until - next.now, 180000);
  // Nobody answers rounds 2 and 3.
  await post("state", { ...tv, jump: 3 * 180000 + 3000 });
  const end = await post("state", { ...tv, jump: 3 * 180000 + 3000 });
  assert.equal(end.phase, "final");
  assert.deepEqual(
    end.recap.map((round) => round.entries.length),
    [3, 0, 0, 0, 0, 0, 0, 0, 0],
  );
  assert.ok(end.recap[0].entries.every((e) => e.votes === 0));
});

test("TV and phone share one reveal deadline and a final recap limited to the display", async (t) => {
  const { post, tv, host, players, state, upload, voteAll } = await game(t);
  const questions = [];
  const answers = [];
  for (let q = 0; q < 9; q++) {
    if (q % 3 === 0)
      for (let i = q; i < q + 3; i++) {
        questions.push((await state(host)).question);
        for (const seat of players) await upload(seat, i);
      }
    const vote = await state(tv);
    assert.equal(vote.phase, "vote");
    assert.equal(vote.q, q);
    assert.equal(vote.recap, undefined);
    if (q)
      assert.equal(
        await post("guest/image", { ...tv, id: answers[0][0].id }),
        404,
      );
    const reveal = await voteAll();
    assert.equal(reveal.phase, "reveal");
    assert.equal(reveal.until - reveal.now, 12000);
    assert.equal(reveal.recap, undefined);
    answers.push(
      reveal.entries.map(({ id, name, votes }) => ({ id, name, votes })),
    );
    const step = { q, until: reveal.until };
    assert.equal(await post("guest/next", { ...tv, ...step }), 403);
    assert.equal(await post("next", { ...players[1], ...step }), 403);
    assert.equal(
      (await post("next", { ...tv, ...step, until: 1 })).phase,
      "reveal",
    );
    let moved;
    if (q === 0) {
      const both = await Promise.all([
        post("next", { ...tv, ...step }),
        post("next", { ...host, ...step }),
      ]);
      assert.ok(both.every((s) => s.q === 1 && s.phase === "vote"));
      moved = both[0];
    } else if (q === 2) {
      // The end of a round goes back to writing, worth double in round 3.
      moved = await post("next", { ...host, ...step });
      assert.equal(moved.phase, "write");
      assert.equal(moved.worth, 100);
    } else if (q === 5) {
      moved = await post("next", { ...tv, ...step });
      assert.equal(moved.phase, "write");
      assert.equal(moved.worth, 200);
    } else if (q === 1) {
      assert.equal(
        (await post("state", { ...tv, jump: 11999 })).phase,
        "reveal",
      );
      moved = await post("state", { ...players[1], jump: 1 });
    } else if (q % 2) moved = await post("next", { ...host, ...step });
    else moved = await post("next", { ...tv, ...step, jump: 12000 });
    assert.equal(moved.q, q + 1);
    assert.equal((await post("next", { ...host, ...step })).q, q + 1);
  }
  assert.equal(await post("start", host), 400);
  const end = await post("guest/state", tv);
  assert.equal(end.phase, "final");
  // 6 questions at 100 points, 3 at 200.
  assert.ok(end.players.every((p) => p.score === 1200));
  assert.deepEqual(
    end.recap,
    questions.map((question, i) => ({ question, entries: answers[i] })),
  );
  assert.equal((await state(host)).recap, undefined);
  const first = answers[0][0].id;
  assert.equal(await post("image", { ...host, id: first }), 404);
  assert.equal(await post("guest/image", { ...tv, id: "unknown" }), 404);
  for (const { id } of answers.flat())
    assert.equal(await post("guest/image", { ...tv, id }), "image/jpeg");
  await post("rules", host);
  await post("start", host);
  assert.equal((await state(tv)).recap, undefined);
  assert.equal(await post("guest/image", { ...tv, id: first }), 404);
});
