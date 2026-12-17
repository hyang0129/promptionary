// Live check: one automatic round on the deployed game. The host signs in with the Access service token, two guests join by the
// QR link without sign-in and the homen runner makes three real images (subscription use). On homen:
// node --env-file=$HOME/.config/promptionary/access.env --env-file=$HOME/.config/promptionary/worker.env live-check.mjs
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
const host = await post(
  "/api/create",
  { name: "Host", auto: true, key: process.env.HOST_KEY },
  svc,
);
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
const g = async (name) =>
  post("/api/guest/join", {
    code: link.searchParams.get("room"),
    invite: link.searchParams.get("k"),
    name,
  });
const players = [
  [host, svc],
  [await g("Guest1"), {}],
  [await g("Guest2"), {}],
];
const api = (i, path, extra = {}) =>
  post(
    (i ? "/api/guest/" : "/api/") + path,
    { ...players[i][0], ...extra },
    players[i][1],
  );
const s = await api(0, "start");
console.log(at(), "round", s.round, "question:", s.question);
const prompts = [
  "a raccoon concierge handing out tiny keys",
  "an inflatable flamingo filing a noise complaint",
  "a disco ball greenhouse full of cacti",
];
const mine = [];
for (let i = 0; i < 3; i++)
  mine.push(
    (await api(i, "submit", { round: s.round, prompt: prompts[i] })).mine,
  );
let st;
for (;;) {
  st = await api(1, "state");
  if (!["write", "render"].includes(st.phase)) break;
  await new Promise((r) => setTimeout(r, 3000));
}
console.log(at(), "phase", st.phase, "entries", st.entries.length);
if (st.phase === "vote") {
  for (const e of st.entries)
    console.log(
      "  image",
      e.id.slice(0, 8),
      await api(2, "image", { id: e.id }),
      "bytes as text",
    );
  for (let i = 0; i < 3; i++) {
    const pick = st.entries.find((e) => e.id !== mine[i]);
    st = await api(i, "vote", { id: pick.id });
  }
  console.log(at(), "phase", st.phase);
  for (const e of st.entries)
    console.log("  ", e.name, e.votes, "votes:", e.prompt);
  console.log(
    "scores",
    st.players.map((p) => p.name + " " + p.score).join(", "),
  );
}
