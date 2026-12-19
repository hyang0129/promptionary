// Fill a room with bots for testing: they join, write a prompt per question and vote for a random other picture.
// node --env-file=$HOME/.config/promptionary/access.env bots.mjs CODE [count]
const H =
  process.env.GAME_URL || "https://promptionary.hooong-yang.workers.dev";
const code = process.argv[2]?.toUpperCase();
const count = Number(process.argv[3] || 2);
if (!code) throw Error("Usage: bots.mjs CODE [count]");
const headers = {
  "Content-Type": "application/json",
  "CF-Access-Client-Id": process.env.CF_ACCESS_CLIENT_ID,
  "CF-Access-Client-Secret": process.env.CF_ACCESS_CLIENT_SECRET,
};
const post = async (path, body) => {
  const res = await fetch(H + "/api/" + path, {
    method: "POST",
    redirect: "manual",
    headers,
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({ error: res.status }));
  if (!res.ok || j?.error) throw Error(path + " " + JSON.stringify(j));
  return j;
};
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const styles = [
  "as a 1970s infomercial still",
  "as a renaissance oil painting",
  "as a doorbell camera photo",
  "as a children's book illustration",
  "as a nature documentary frame",
];
async function bot(name) {
  const me = await post("join", { code, name });
  console.log(name, "joined", code);
  for (;;) {
    const s = await post("state", me);
    if (s.phase === "write" && s.step < (s.roundEnd ?? s.total)) {
      await new Promise((r) => setTimeout(r, 3000 + Math.random() * 5000));
      const prompt = `${s.question.replace(/\?$/, "")}: answered ${pick(styles)}`;
      await post("submit", {
        ...me,
        step: s.step,
        prompt: prompt.slice(0, 240),
      });
      console.log(name, "Q" + (s.step + 1), "sent");
      continue;
    }
    if (s.phase === "vote" && !s.vote) {
      const others = s.entries.filter((e) => e.id !== s.mine);
      if (others.length) {
        await post("vote", { ...me, id: pick(others).id });
        console.log(name, "voted Q" + (s.q + 1));
      }
    }
    await new Promise((r) => setTimeout(r, 2400));
  }
}
await Promise.all(
  Array.from({ length: count }, (_, i) => bot("Bot" + (i + 1))),
);
