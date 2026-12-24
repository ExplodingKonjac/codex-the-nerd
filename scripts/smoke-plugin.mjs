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

async function connect() {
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
        CODEX_NERD_MODEL_CONFIG: path.join(directory, "models.json"),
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
  await connect();
  const { tools } = await client.listTools();
  assert.equal(tools.length, 9);
  assert.ok(tools.every((tool) => tool.outputSchema));

  // Verify fresh-install startup warm-up writes models.json automatically.
  const modelConfigPath = path.join(directory, "models.json");
  let warmed = false;
  for (let i = 0; i < 40; i++) {
    try {
      const raw = JSON.parse(await fs.readFile(modelConfigPath, "utf8"));
      if (raw?.catalog?.models?.length === 3) {
        warmed = true;
        break;
      }
    } catch {
      // Wait for background startup probe to finish writing models.json.
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(warmed, "Expected startup warm-up to create models.json before calling list_models");

  const catalog = await call("list_models");
  assert.equal(catalog.refreshed, false);
  assert.equal(catalog.models.length, 3);
  assert.deepEqual(catalog.tier_mapping, {
    hard: "gpt-6.2-astra",
    general: "gpt-6.2-sol",
    cheap: "gpt-6.1-terra",
  });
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
  await client.close();
  await connect();
  assert.equal(
    (await call("wait_subagent", { subagent_id: id, timeout_seconds: 0 })).error.code,
    "timeout",
  );
  const recovered = await call("wait_subagent", { subagent_id: id });
  assert.equal(recovered.report, `Report for ${task}`);
  const page = await call("get_subagent_history", { subagent_id: id, limit: 1 });
  assert.deepEqual(page.items, [
    {
      type: "agent_message",
      summary: `[final_answer] ${recovered.report.slice(0, 239)}…`,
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
  assert.ok((await call("list_subagents")).subagents.some((entry) => entry.subagent_id === id));
  await call("send_input", { subagent_id: id, message: "follow up" });
  const followUp = await call("wait_subagent", { subagent_id: id, timeout_seconds: 3 });
  assert.equal(followUp.report, "Report for follow up");
  const unconfirmed = await client.callTool(
    { name: "delete_subagent", arguments: { subagent_id: id, confirm: false } },
    undefined,
    { timeout: 8000 },
  );
  assert.equal(unconfirmed.isError, true);
  assert.deepEqual(await call("delete_subagent", { subagent_id: id, confirm: true }), {
    subagent_id: id,
    deleted: true,
  });
  assert.ok(!(await call("list_subagents")).subagents.some((entry) => entry.subagent_id === id));
  console.log(
    "Plugin smoke passed (batch wait, interruption, restart, continuation, history, and deletion).",
  );
} finally {
  await client?.close();
  await fs.rm(directory, { recursive: true, force: true });
}
