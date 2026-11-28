#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "plugins/codex-nerd/server/index.js");

if (!fs.existsSync(cli)) {
  console.error("Build the plugin bundle first: pnpm build");
  process.exit(2);
}

const result = spawnSync(process.execPath, [cli, "doctor", "--json"], {
  cwd: root,
  encoding: "utf8",
  timeout: 120_000,
  env: { ...process.env, CODEX_NERD_LOG: "error" },
});
const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();

let report;
try {
  report = JSON.parse(result.stdout);
} catch {
  console.error("Could not parse doctor output:");
  console.error(output);
  process.exit(2);
}

const modelCheck = report.checks?.find((check) => check.name === "model_routing");
const appServerCheck = report.checks?.find((check) => check.name === "codex_app_server");

console.log(`model_routing: ${modelCheck?.status ?? "missing"} — ${modelCheck?.detail ?? ""}`);
console.log(
  `codex_app_server: ${appServerCheck?.status ?? "missing"} — ${appServerCheck?.detail ?? ""}`,
);

if (modelCheck?.status === "warn" || modelCheck?.status === "error") {
  console.error("Curated model routing is stale. Update packages/core/src/model-routing.ts.");
  process.exit(1);
}
if (appServerCheck?.status === "error") {
  console.error("Codex app-server is not healthy; fix `doctor` before releasing.");
  process.exit(1);
}
console.log("Model catalog and curated routing are healthy.");
