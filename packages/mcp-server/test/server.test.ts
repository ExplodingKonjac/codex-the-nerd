import path from "node:path";
import { loadConfig, NerdError, silentLogger } from "@codex-the-nerd/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createNerdServer } from "../src/server";

const config = loadConfig(
  {
    CODEX_NERD_ALLOWED_ROOTS: path.resolve(__dirname, "../.."),
    CODEX_NERD_REQUIRE_GIT: "0",
    CODEX_NERD_LOG: "error",
  },
  path.resolve(__dirname, "../.."),
);

const manager = {
  async getSession() {
    throw new NerdError("session_not_found", "No Codex session with id fake.");
  },
} as never;

let client: Client | null = null;
let closeServer: (() => Promise<void>) | null = null;

afterEach(async () => {
  await client?.close();
  await closeServer?.();
  client = null;
  closeServer = null;
});

describe("MCP server surface", () => {
  it("lists the 12 tools with model routing and annotations", async () => {
    const { server } = createNerdServer({ config, logger: silentLogger, manager });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    closeServer = () => server.close();

    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual(
      [
        "start_session",
        "send_task",
        "wait_for_turn",
        "get_session",
        "list_sessions",
        "interrupt_turn",
        "fork_session",
        "get_transcript",
        "get_changes",
        "review_changes",
        "list_models",
        "close_session",
      ].sort(),
    );

    const start = tools.tools.find((tool) => tool.name === "start_session");
    expect(start?.description).toContain("GPT 6.2 Astra");
    expect(start?.description).toContain("GPT 6.2 Sol");
    expect(start?.description).toContain("GPT 6.1 Terra");
    expect(start?.annotations?.readOnlyHint).toBe(false);
    expect(start?.inputSchema.properties).not.toHaveProperty("preset");
    expect(start?.inputSchema.properties).not.toHaveProperty("instructions");

    const wait = tools.tools.find((tool) => tool.name === "wait_for_turn");
    expect(wait?.annotations?.readOnlyHint).toBe(true);
  });

  it("lists the delegation prompts", async () => {
    const { server } = createNerdServer({ config, logger: silentLogger, manager });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    closeServer = () => server.close();

    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    const prompts = await client.listPrompts();
    expect(prompts.prompts.map((prompt) => prompt.name).sort()).toEqual(
      ["implement_task", "review_code", "debug_failure", "verify_changes", "solve_problem"].sort(),
    );
  });

  it("returns actionable tool errors", async () => {
    const { server } = createNerdServer({ config, logger: silentLogger, manager });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    closeServer = () => server.close();

    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    const result = await client.callTool({
      name: "get_session",
      arguments: { session_id: "fake" },
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ type: "text" });
    if (result.content[0]?.type === "text") {
      expect(result.content[0].text).toContain("session_not_found");
    }
  });
});
