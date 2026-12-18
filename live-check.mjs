// Live check: one automatic game on the deployed site. The host uses the Access service token. Guests join by QR and
// room code without sign-in. Everyone sends 5 prompts and the homen runner makes 15 real images (subscription use). On homen:
// node --env-file=$HOME/.config/promptionary/access.env live-check.mjs
const H = "https://promptionary.hooong-yang.workers.dev";
const svc = {
  "CF-Access-Client-Id": process.env.CF_ACCESS_CLIENT_ID,
  "CF-Access-Client-Secret": process.env.CF_ACCESS_CLIENT_SECRET,
};
const post = async (path, body, headers = {}) => {
  const res = await fetch(H + path, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const t = await res.text();
  let j;
  try {
    j = JSON.parse(t);
  } catch {
    j = t.slice(0, 80);
  }
  if (!res.ok || j?.error)
    throw Error(path + " " + res.status + " " + JSON.stringify(j));
  return path.endsWith("image") ? t.length : j;
};
const t0 = Date.now(),
  at = () => Math.round((Date.now() - t0) / 1000) + "s";
console.log("config", await post("/api/config", {}, svc));
const host = await post("/api/create", { name: "Host", auto: true }, svc);
const s0 = await post("/api/state", host, svc);
const link = new URL(`${H}/play?room=${s0.code}&k=${s0.invite}`);
console.log(
  "room",
  s0.code,
  "auto",
  s0.auto,
  "guest page",
  (await fetch(link, { redirect: "manual" })).status,
);
const join = (name, invite) =>
  post("/api/guest/join", {
    code: link.searchParams.get("room"),
    name,
    invite,
  });
const players = [
  [host, svc],
  [await join("Guest1", link.searchParams.get("k")), {}],
  [await join("Guest2"), {}],
];
const api = (i, path, extra = {}) =>
  post(
    (i ? "/api/guest/" : "/api/") + path,
    { ...players[i][0], ...extra },
    players[i][1],
  );
await api(0, "start");
const subjects = [
  "a raccoon concierge",
  "an inflatable flamingo",
  "a disco ball greenhouse",
];
for (let step = 0; step < 5; step++)
  for (let i = 0; i < 3; i++) {
    const { question } = await api(i, "state");
    if (i === 0) console.log(at(), "Q" + (step + 1), question);
    await api(i, "submit", {
      step,
      prompt: `${subjects[i]}, answer ${step + 1}`,
    });
  }
console.log(at(), "all prompts sent");
let st;
for (;;) {
  st = await api(0, "state");
  if (st.phase === "final") break;
  if (st.phase === "vote") {
    console.log(at(), "vote Q" + (st.q + 1), st.entries.length, "pictures");
    for (const e of st.entries) await api(2, "image", { id: e.id });
    const mine = [];
    for (let i = 0; i < 3; i++) mine.push((await api(i, "state")).mine);
    for (let i = 0; i < 3; i++)
      st = await api(i, "vote", {
        id: st.entries.find((e) => e.id !== mine[i]).id,
      });
  }
  if (st.phase === "reveal") {
    console.log(
      at(),
      "reveal",
      st.entries.map((e) => `${e.name} ${e.votes}`).join(", "),
    );
    await api(0, "next", { q: st.q, until: st.until });
  } else await new Promise((r) => setTimeout(r, 3000));
}
console.log(
  at(),
  "final",
  st.players.map((p) => p.name + " " + p.score).join(", "),
);
