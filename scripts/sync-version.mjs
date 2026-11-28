#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const check = process.argv.includes("--check");
const target = process.argv.find((argument) => /^\d+\.\d+\.\d+/.test(argument));
const current = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const version = target ?? current;

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`Invalid version: ${version}`);
  process.exit(2);
}

const jsonFiles = [
  "package.json",
  "packages/core/package.json",
  "packages/mcp-server/package.json",
  "plugins/codex-nerd/plugin.json",
  "plugins/codex-nerd/.claude-plugin/plugin.json",
  ".claude-plugin/marketplace.json",
];

const textFiles = ["packages/mcp-server/src/version.ts"];
const mismatches = [];

function updateJson(relative) {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) return;
  const original = fs.readFileSync(absolute, "utf8");
  const data = JSON.parse(original);
  const needsUpdate =
    relative === ".claude-plugin/marketplace.json"
      ? data.plugins?.some((plugin) => plugin.version !== version)
      : data.version !== version;
  if (!needsUpdate) return;
  if (relative === ".claude-plugin/marketplace.json") {
    data.plugins = data.plugins.map((plugin) => ({ ...plugin, version }));
  } else {
    data.version = version;
  }
  if (check) mismatches.push(relative);
  else fs.writeFileSync(absolute, `${JSON.stringify(data, null, 2)}\n`);
}

function updateText(relative) {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) return;
  const original = fs.readFileSync(absolute, "utf8");
  const next = original.replace(
    /export const VERSION = "[^"]+";/,
    `export const VERSION = "${version}";`,
  );
  if (next === original) return;
  if (check) mismatches.push(relative);
  else fs.writeFileSync(absolute, next);
}

for (const file of jsonFiles) updateJson(file);
for (const file of textFiles) updateText(file);

if (check) {
  const bundle = path.join(root, "plugins/codex-nerd/server/index.js");
  if (!fs.existsSync(bundle)) {
    mismatches.push("plugins/codex-nerd/server/index.js (missing; run pnpm build)");
  } else {
    const result = spawnSync(process.execPath, [bundle, "--version"], { encoding: "utf8" });
    if (result.status !== 0 || result.stdout.trim() !== version) {
      mismatches.push(
        `plugins/codex-nerd/server/index.js (reports ${JSON.stringify(result.stdout.trim())})`,
      );
    }
  }

  if (mismatches.length) {
    console.error(`Version drift (expected ${version}) in:`);
    for (const file of mismatches) console.error(`- ${file}`);
    process.exit(1);
  }
  console.log(`Versions and the plugin bundle are consistent at ${version}.`);
} else {
  console.log(`Synced versions to ${version}. Run pnpm build:plugin to refresh the bundle.`);
}
