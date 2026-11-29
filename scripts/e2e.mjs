#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

if (process.env.CODEX_NERD_E2E !== "1") {
  console.log(
    "Skipping real Codex E2E. Set CODEX_NERD_E2E=1 to run it with your Codex credentials.",
  );
  process.exit(0);
}

const root = path.resolve(import.meta.dirname, "..");
const sdk = new URL(
  "../packages/mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/client/",
  import.meta.url,
);
const { Client } = await import(new URL("index.js", sdk));
const { StdioClientTransport } = await import(new URL("stdio.js", sdk));
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nerd-e2e-"));
const workspace = path.join(dir, "workspace");
await fs.mkdir(workspace);
execFileSync("git", ["init", "-q"], { cwd: workspace });
let client;

async function connect() {
  client = new Client({ name: "nerd-e2e", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(root, "plugins/codex-nerd/server/index.js"), "mcp"],
      cwd: workspace,
      env: {
        ...process.env,
        CODEX_NERD_WORKSPACE: workspace,
        CODEX_NERD_STATE_DIR: path.join(dir, "state"),
        CODEX_NERD_LOG: "error",
      },
    }),
  );
}

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 90_000 });
  assert.ok(!result.isError, `${name}: ${JSON.stringify(result.content)}`);
  return result.structuredContent;
}

try {
  await connect();
  const started = await call("spawn_subagent", {
    task: "Create hello.mjs exporting add(a, b), and hello.test.mjs testing it with node:test. Run node --test and summarize.",
    title: "nerd E2E",
  });
  assert.equal(started.state, "running");
  const subagent_id = started.subagent_id;
  let result;
  for (let attempt = 0; attempt < 8; attempt++) {
    result = await call("wait_subagent", { subagent_id, timeout_seconds: 30, detail: "evidence" });
    if (result.state !== "running") break;
  }
  assert.equal(result?.state, "completed", JSON.stringify(result));
  assert.equal(typeof result.report, "string");
  assert.match(await fs.readFile(path.join(workspace, "hello.mjs"), "utf8"), /add/);
  execFileSync(process.execPath, ["--test"], { cwd: workspace });
  await client.close();
  await connect();
  assert.ok(
    (await call("list_subagents")).subagents.some((entry) => entry.subagent_id === subagent_id),
  );
  assert.equal((await call("wait_subagent", { subagent_id })).state, "completed");
  console.log("Real Codex E2E passed.");
} finally {
  await client?.close();
  await fs.rm(dir, { recursive: true, force: true });
}
