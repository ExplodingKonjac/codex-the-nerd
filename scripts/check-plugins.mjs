#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const pluginDir = path.join(root, "plugins/codex-nerd");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const errors = [];
const warnings = [];

function readJson(relative) {
  const absolute = path.join(root, relative);
  try {
    return JSON.parse(fs.readFileSync(absolute, "utf8"));
  } catch (error) {
    errors.push(`${relative}: invalid JSON (${error.message})`);
    return null;
  }
}

for (const relative of [
  "plugins/codex-nerd/plugin.json",
  "plugins/codex-nerd/mcp.json",
  "plugins/codex-nerd/mcp_config.json",
  "plugins/codex-nerd/.claude-plugin/plugin.json",
  "plugins/codex-nerd/.mcp.json",
  ".claude-plugin/marketplace.json",
]) {
  readJson(relative);
}

const pins = [
  readJson("plugins/codex-nerd/mcp.json")?.mcpServers?.codex?.args ?? [],
  readJson("plugins/codex-nerd/mcp_config.json")?.mcpServers?.codex?.args ?? [],
  readJson("plugins/codex-nerd/.mcp.json")?.mcpServers?.codex?.args ?? [],
];

for (const args of pins) {
  const joined = args.join(" ");
  if (!joined.includes(`codex-the-nerd@${version}`)) {
    errors.push(`npx pin does not match version ${version}: ${joined}`);
  }
}

for (const relative of [
  "plugins/codex-nerd/plugin.json",
  "plugins/codex-nerd/.claude-plugin/plugin.json",
]) {
  const data = readJson(relative);
  if (data && data.version !== version) {
    errors.push(`${relative}: version ${data.version} != ${version}`);
  }
}

const marketplace = readJson(".claude-plugin/marketplace.json");
if (marketplace) {
  const entry = marketplace.plugins?.find((plugin) => plugin.name === "codex-nerd");
  if (!entry) errors.push("marketplace.json: missing codex-nerd plugin entry");
  else if (entry.version !== version) {
    errors.push(`marketplace.json: entry version ${entry.version} != ${version}`);
  }
}

const skillsDir = path.join(pluginDir, "skills");
for (const skill of fs.readdirSync(skillsDir, { withFileTypes: true })) {
  if (!skill.isDirectory()) continue;
  const file = path.join(skillsDir, skill.name, "SKILL.md");
  if (!fs.existsSync(file)) {
    errors.push(`skills/${skill.name}: missing SKILL.md`);
    continue;
  }
  const text = fs.readFileSync(file, "utf8");
  if (!text.startsWith("---\n")) errors.push(`skills/${skill.name}: missing frontmatter`);
  if (!/^name:\s*\S+/m.test(text)) errors.push(`skills/${skill.name}: missing name`);
  if (!/^description:\s*\S+/m.test(text)) errors.push(`skills/${skill.name}: missing description`);
}

const rule = path.join(pluginDir, "rules/codex-nerd-delegation.md");
if (fs.existsSync(rule)) {
  const text = fs.readFileSync(rule, "utf8");
  if (!/^trigger:\s*(always_on|model_decision|glob|manual)$/m.test(text)) {
    errors.push("rules/codex-nerd-delegation.md: invalid or missing trigger");
  }
}

function runValidator(label, command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", timeout: 120_000 });
  if (result.error?.code === "ENOENT") {
    warnings.push(`${label}: ${command} not installed; skipped`);
    return;
  }
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  if (result.status !== 0) {
    errors.push(`${label} failed:\n${output}`);
  } else {
    console.log(`${label}: OK`);
  }
}

runValidator("claude plugin validate", "claude", ["plugin", "validate", "plugins/codex-nerd"]);
runValidator("claude marketplace validate", "claude", ["plugin", "validate", "."]);
runValidator("agy plugin validate", "agy", [
  "plugin",
  "validate",
  "plugins/codex-nerd",
  "--strict",
]);

for (const warning of warnings) console.warn(`warning: ${warning}`);
if (errors.length) {
  for (const error of errors) console.error(`error: ${error}`);
  process.exit(1);
}
console.log(`Plugin artifacts are consistent at version ${version}.`);
