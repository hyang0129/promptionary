// Download into an empty directory in a Codex Cloud task. See the task copied
// from the lobby. Only "wait" prints game content. Never log the session key.
import { readFile, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import sharp from "sharp";

// Codex Cloud routes outbound HTTPS through the environment proxy.
http.setGlobalProxyFromEnv?.();

const session = new URL(".promptionary-session", import.meta.url);
const [action, arg, file] = process.argv.slice(2);

async function post(origin, route, data) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(new URL("/api/guest/" + route, origin), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify(data),
      });
      if (res.ok) return await res.json();
    } catch {
      // Retry with the same claim or delivery ID. Never replay a pairing code.
    }
    if (res?.status < 500 || route === "pair" || attempt >= 2) {
      if (route !== "pair" && [404, 410].includes(res?.status))
        return { done: true };
      if (route === "finish" && res?.status === 409) return { expired: true };
      throw Error(
        route +
          " failed (" +
          (res?.status || "network") +
          "). Check the game and reconnect if needed.",
      );
    }
    await sleep(1000);
  }
}

async function jpeg(path) {
  const image = sharp(path, { limitInputPixels: 16000000 })
    .rotate()
    .flatten({ background: "white" })
    .resize(960, 960, { fit: "inside", withoutEnlargement: true });
  for (const quality of [80, 65, 45]) {
    const data = await image.jpeg({ quality }).toBuffer();
    if (data.length <= 720000) return data.toString("base64");
  }
  throw Error("Picture too large.");
}

// A Picture Party card can refer only to a published deck illustration.
async function reference(origin, id) {
  if (!/^p\d{3}$/.test(id)) throw Error("Invalid illustration.");
  const res = await fetch(new URL("/api/guest/photo/" + id + ".jpg", origin), {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok || res.headers.get("content-type") !== "image/jpeg")
    throw Error("Could not load the illustration. Retry wait.");
  const name = "setup-" + id + ".jpg";
  await writeFile(
    new URL(name, import.meta.url),
    new Uint8Array(await res.arrayBuffer()),
  );
  return name;
}

async function run() {
  if (action === "pair") {
    const { origin, protocol, hostname } = new URL(arg);
    if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(hostname))
      throw Error("Use the HTTPS game address.");
    let input = "";
    for await (const chunk of process.stdin) input += chunk;
    const match = /^([A-Z]{5})-([a-f0-9]{20})$/.exec(input.trim());
    if (!match) throw Error("Expected the private pairing code on stdin.");
    const [, code, pin] = match;
    const { secret } = await post(origin, "pair", { code, pin });
    if (!secret) throw Error("Pairing failed.");
    // A Cloud command can finish before the agent collects its output.
    // Reuse this session's claim so a new wait recovers the outstanding job.
    const claim = randomUUID();
    await writeFile(session, JSON.stringify({ origin, code, secret, claim }), {
      mode: 0o600,
      flag: "wx",
    });
    return { paired: true };
  }
  const { origin, code, secret, claim } = JSON.parse(
    await readFile(session, "utf8"),
  );
  if (action === "wait") {
    for (;;) {
      const job = await post(origin, "task", { code, secret, claim });
      if (job.photo) job.reference = await reference(origin, job.photo);
      if (!job.idle) return job;
      await sleep(3000);
    }
  }
  if (!arg || !["send", "fail"].includes(action))
    throw Error("Use wait, send JOB FILE, or fail JOB.");
  const result =
    action === "fail" ? { failed: true } : { image: await jpeg(file) };
  return post(origin, "finish", { code, secret, id: arg, ...result });
}

try {
  const result = await run();
  if (result.done) await rm(session, { force: true });
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
