#!/usr/bin/env node
/**
 * Opt-in end-to-end test against a real Codex installation.
 *
 *   CODEX_NERD_E2E=1 pnpm e2e
 *
 * Creates a throwaway git repository, drives the built MCP server through a
 * real MCP client, lets Codex implement a tiny task, and verifies the file and
 * the evidence path. It uses your normal Codex authentication and may consume
 * model credits.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
// Test the artifact users actually install, not a separate dev build.
const serverEntry = path.join(root, "plugins/codex-nerd/server/index.js");
const sdkRoot = path.join(
  root,
  "packages/mcp-server/node_modules/@modelcontextprotocol/sdk/dist/esm",
);

if (process.env.CODEX_NERD_E2E !== "1") {
  console.log("Skipping E2E. Set CODEX_NERD_E2E=1 to run it (uses real Codex credits).");
  process.exit(0);
}
if (!fs.existsSync(serverEntry)) {
  console.error("Build first: pnpm build");
  process.exit(2);
}

const { Client } = await import(pathToFileURL(path.join(sdkRoot, "client/index.js")).href);
const { StdioClientTransport } = await import(
  pathToFileURL(path.join(sdkRoot, "client/stdio.js")).href
);

await fsp.mkdir(path.join(root, ".tmp"), { recursive: true });
const workspace = await fsp.mkdtemp(path.join(root, ".tmp", "e2e-"));
execFileSync("git", ["init", "-q"], { cwd: workspace });
execFileSync("git", ["config", "user.email", "e2e@example.com"], { cwd: workspace });
execFileSync("git", ["config", "user.name", "e2e"], { cwd: workspace });
await fsp.writeFile(path.join(workspace, "README.md"), "# e2e\n");
execFileSync("git", ["add", "."], { cwd: workspace });
execFileSync("git", ["commit", "-qm", "init"], { cwd: workspace });

const e2eSandbox = process.env.CODEX_NERD_E2E_SANDBOX ?? "workspace-write";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry, "mcp"],
  cwd: workspace,
  env: {
    ...process.env,
    CODEX_NERD_LOG: "error",
    CODEX_NERD_ALLOWED_ROOTS: workspace,
    CODEX_NERD_REQUIRE_GIT: "1",
    ...(e2eSandbox === "danger-full-access" ? { CODEX_NERD_ALLOW_DANGER: "1" } : {}),
  },
  stderr: "pipe",
});

const client = new Client({ name: "codex-nerd-e2e", version: "0.0.0" });
let sessionId;
let failures = 0;

function check(condition, message) {
  if (condition) {
    console.log(`ok - ${message}`);
  } else {
    failures += 1;
    console.error(`not ok - ${message}`);
  }
}

try {
  await client.connect(transport);
  const tools = await client.listTools();
  check(tools.tools.length === 12, "server exposes 12 tools");

  const started = await client.callTool({
    name: "start_session",
    arguments: { workspace, title: "E2E tiny task", sandbox: e2eSandbox },
  });
  check(!started.isError, "start_session succeeds");
  sessionId = started.structuredContent?.session_id;
  check(typeof sessionId === "string", "session_id returned");

  const sent = await client.callTool({
    name: "send_task",
    arguments: {
      session_id: sessionId,
      task: "Create hello.ts exporting add(a: number, b: number): number, and a node:test test that passes. Run the test.",
      acceptance_criteria: [
        "hello.ts exists and exports add",
        "node --test passes",
        "the test file is committed to the workspace",
      ],
      constraints: ["do not add dependencies", "only use node:test"],
    },
  });
  check(!sent.isError, "send_task succeeds");
  const turnId = sent.structuredContent?.turn_id;

  let result;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    result = await client.callTool(
      {
        name: "wait_for_turn",
        arguments: { session_id: sessionId, turn_id: turnId, timeout_seconds: 60 },
      },
      undefined,
      { timeout: 120_000 },
    );
    if (result.structuredContent?.state !== "running") break;
  }
  if (result?.structuredContent?.state !== "completed") {
    console.error(
      "Unexpected wait result:",
      JSON.stringify(result?.structuredContent, null, 2).slice(0, 4000),
    );
  }
  check(result?.structuredContent?.state === "completed", "turn completes");
  check(
    typeof result?.structuredContent?.report === "string" &&
      result.structuredContent.report.trim().length > 0,
    "turn returns a final report",
  );

  const hello = path.join(workspace, "hello.ts");
  check(fs.existsSync(hello), "hello.ts was created");
  if (fs.existsSync(hello)) {
    check((await fsp.readFile(hello, "utf8")).includes("add"), "hello.ts contains add");
  }
  check(
    Array.isArray(result?.structuredContent?.changed_files) &&
      result.structuredContent.changed_files.includes("hello.ts"),
    "changed_files includes hello.ts",
  );
  check(
    Array.isArray(result?.structuredContent?.evidence) &&
      result.structuredContent.evidence.some((entry) => entry.command?.includes("node --test")),
    "evidence includes the test command",
  );

  const changes = await client.callTool({
    name: "get_changes",
    arguments: { session_id: sessionId, scope: "session" },
  });
  check(!changes.isError, "get_changes succeeds");

  const forked = await client.callTool({
    name: "fork_session",
    arguments: { session_id: sessionId },
  });
  check(!forked.isError, "fork_session succeeds");
  const forkedId = forked.structuredContent?.session_id;
  if (forkedId) {
    await client.callTool({
      name: "close_session",
      arguments: { session_id: forkedId, mode: "delete", confirm: true },
    });
  }
} catch (error) {
  failures += 1;
  console.error(`E2E error: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (sessionId) {
    await client
      .callTool({
        name: "close_session",
        arguments: { session_id: sessionId, mode: "delete", confirm: true },
      })
      .catch(() => undefined);
  }
  await client.close().catch(() => undefined);
  await fsp.rm(workspace, { recursive: true, force: true });
}

if (failures) {
  console.error(`E2E failed with ${failures} failure(s).`);
  process.exit(1);
}
console.log("E2E passed.");
