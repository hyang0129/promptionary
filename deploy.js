import "./build.js";
import { readFileSync } from "node:fs";
const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } =
  process.env;
if (!account || !token)
  throw Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN");
const meta = JSON.parse(readFileSync("metadata.json", "utf8"));
if (!process.argv.includes("--first")) delete meta.migrations;
meta.bindings.push({
  type: "plain_text",
  name: "DEPLOY",
  text: String(Date.now()),
});
const form = new FormData();
form.set("metadata", JSON.stringify(meta));
form.set(
  "worker.mjs",
  new Blob([readFileSync("dist/worker.mjs")], {
    type: "application/javascript+module",
  }),
  "worker.mjs",
);
const res = await fetch(
  "https://api.cloudflare.com/client/v4/accounts/" +
    encodeURIComponent(account) +
    "/workers/scripts/promptionary",
  { method: "PUT", headers: { Authorization: "Bearer " + token }, body: form },
);
const result = await res.json();
if (!res.ok || !result.success) throw Error(JSON.stringify(result.errors));
console.log("Published", result.result.id);
