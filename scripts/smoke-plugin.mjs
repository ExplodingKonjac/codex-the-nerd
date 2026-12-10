import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const sdk = new URL(
  "../packages/mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm/client/",
  import.meta.url,
);
const { Client } = await import(new URL("index.js", sdk));
const { StdioClientTransport } = await import(new URL("stdio.js", sdk));
const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nerd-plugin-smoke-"));
const fixture = path.join(directory, "codex");
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
await fs.writeFile(
  fixture,
  `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(path.join(root, "scripts/fake-codex.mjs"))} "$@"\n`,
  { mode: 0o700 },
);
let client;

async function connect(extraEnv = {}) {
  client = new Client({ name: "plugin-smoke", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(root, "server/index.js"), "mcp"],
      cwd: directory,
      env: {
        ...process.env,
        CODEX_NERD_CODEX_BIN: fixture,
        CODEX_NERD_SMOKE_DIR: directory,
        CODEX_NERD_STATE_DIR: path.join(directory, "state"),
        CODEX_NERD_WORKSPACE: directory,
        CODEX_NERD_REQUIRE_GIT: "0",
        CODEX_HOME: path.join(directory, "codex-home"),
        ...extraEnv,
      },
    }),
  );
}

async function call(name, args = {}) {
  const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 8000 });
  assert.ok(!response.isError, `${name}: ${JSON.stringify(response.content)}`);
  assert.ok(response.structuredContent, name);
  assert.doesNotMatch(JSON.stringify(response), /(?:thread_id|turn_id|session_id)/);
  return response.structuredContent;
}

try {
  // 1. Default ephemeral mode: zero Codex history persistence, full in-process multi-turn & history.
  await connect();
  const { tools } = await client.listTools();
  assert.equal(tools.length, 7);
  assert.ok(tools.every((tool) => tool.outputSchema));
  const task = "smoke".repeat(3000);
  const first = await call("spawn_subagent", { task });
  const second = await call("spawn_subagent", { task: "keep running" });
  const id = first.subagent_id;
  const batch = await call("wait_subagents", {
    subagent_ids: [second.subagent_id, "missing", id],
    timeout_seconds: 3,
  });
  assert.deepEqual(
    batch.results.map((entry) => entry.state),
    ["running", "unavailable", "completed"],
  );
  assert.equal(batch.results[2].report, `Report for ${task}`);
  assert.equal(
    (await call("interrupt_subagent", { subagent_id: second.subagent_id })).interrupt_requested,
    true,
  );
  assert.equal(
    (await call("wait_subagent", { subagent_id: second.subagent_id, timeout_seconds: 3 })).state,
    "interrupted",
  );
  const page = await call("get_subagent_history", { subagent_id: id, limit: 1 });
  assert.deepEqual(page.items, [
    {
      type: "agent_message",
      summary: `[final_answer] ${batch.results[2].report.slice(0, 239)}…`,
    },
  ]);
  assert.ok(page.next_cursor);
  const older = await call("get_subagent_history", {
    subagent_id: id,
    limit: 1,
    cursor: page.next_cursor,
  });
  assert.deepEqual(older, {
    items: [{ type: "command", status: "failed", summary: "check (exit 7)" }],
    next_cursor: null,
  });
  assert.deepEqual(await call("get_subagent_history", { subagent_id: id }), {
    items: [...page.items, ...older.items],
    next_cursor: null,
  });
  await call("send_input", { subagent_id: id, message: "follow up" });
  const followUp = await call("wait_subagent", { subagent_id: id, timeout_seconds: 3 });
  assert.equal(followUp.report, "Report for follow up");
  assert.equal(
    await fs
      .access(path.join(directory, "history.json"))
      .then(() => true)
      .catch(() => false),
    false,
    "ephemeral default must not persist Codex threads",
  );
  await client.close();

  // After restart in ephemeral mode, saved final reports and listings remain readable.
  await connect();
  assert.equal(
    (await call("wait_subagent", { subagent_id: id, timeout_seconds: 0 })).error.code,
    "timeout",
  );
  const recovered = await call("wait_subagent", { subagent_id: id });
  assert.equal(recovered.report, "Report for follow up");
  assert.ok((await call("list_subagents")).subagents.some((entry) => entry.subagent_id === id));
  await client.close();

  // 2. Opt-in persistent mode (CODEX_NERD_EPHEMERAL_THREADS=0): survives restart for send_input & history.
  await connect({ CODEX_NERD_EPHEMERAL_THREADS: "0" });
  const persisted = await call("spawn_subagent", { task: "persisted task" });
  assert.equal(
    (await call("wait_subagent", { subagent_id: persisted.subagent_id, timeout_seconds: 3 }))
      .report,
    "Report for persisted task",
  );
  await client.close();
  await connect({ CODEX_NERD_EPHEMERAL_THREADS: "0" });
  assert.equal(
    (await call("get_subagent_history", { subagent_id: persisted.subagent_id, limit: 1 })).items[0]
      .type,
    "agent_message",
  );
  await call("send_input", { subagent_id: persisted.subagent_id, message: "after restart" });
  assert.equal(
    (await call("wait_subagent", { subagent_id: persisted.subagent_id, timeout_seconds: 3 }))
      .report,
    "Report for after restart",
  );
  console.log(
    "Plugin smoke passed (ephemeral default, batch wait, interruption, restart report recovery, and opt-in persistence).",
  );
} finally {
  await client?.close();
  await fs.rm(directory, { recursive: true, force: true });
}
