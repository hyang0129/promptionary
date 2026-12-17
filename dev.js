import { Miniflare } from "miniflare";
import { script } from "./build.js";
export const options = {
  modules: true,
  script,
  compatibilityDate: "2025-10-01",
  durableObjects: { GAME: { className: "Party", useSQLite: true } },
  bindings: {
    RUNNER_SECRET: process.env.RUNNER_SECRET || "local-runner",
    HOST_KEY: process.env.HOST_KEY || "local-host",
    DEV_EMAIL: "dev@local",
  },
};
if (import.meta.main) {
  const mf = new Miniflare({ ...options, host: "127.0.0.1", port: 3000 });
  console.log(String(await mf.ready));
}
