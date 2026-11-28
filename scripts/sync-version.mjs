#!/usr/bin/env node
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
  "packages/opencode-plugin/package.json",
  "plugins/codex-nerd/plugin.json",
  "plugins/codex-nerd/.claude-plugin/plugin.json",
  ".claude-plugin/marketplace.json",
];

const textFiles = [
  "packages/mcp-server/src/version.ts",
  "packages/opencode-plugin/src/version.ts",
  "plugins/codex-nerd/README.md",
  "packages/mcp-server/README.md",
  "packages/opencode-plugin/README.md",
  "README.md",
  "docs/getting-started.md",
];

const pinPattern = /codex-the-nerd(?:-opencode)?@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g;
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
  let next = original;
  if (relative.endsWith("version.ts")) {
    next = original.replace(
      /export const VERSION = "[^"]+";/,
      `export const VERSION = "${version}";`,
    );
  } else {
    next = original.replace(pinPattern, (match) =>
      match.startsWith("codex-the-nerd-opencode@")
        ? `codex-the-nerd-opencode@${version}`
        : `codex-the-nerd@${version}`,
    );
  }
  if (next !== original) {
    if (check) mismatches.push(relative);
    else fs.writeFileSync(absolute, next);
  }
}

for (const file of jsonFiles) updateJson(file);
for (const file of textFiles) updateText(file);

if (check) {
  if (mismatches.length) {
    console.error(`Version drift (expected ${version}) in:`);
    for (const file of mismatches) console.error(`- ${file}`);
    process.exit(1);
  }
  console.log(`Versions and npx pins are consistent at ${version}.`);
} else {
  console.log(`Synced workspace version and plugin pins to ${version}.`);
}
