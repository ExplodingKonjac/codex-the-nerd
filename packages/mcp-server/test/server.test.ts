import { loadConfig, NerdError, silentLogger } from "@codex-the-nerd/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createNerdServer } from "../src/server";

const config = loadConfig({
  CODEX_NERD_REQUIRE_GIT: "0",
  CODEX_NERD_LOG: "error",
});

const manager = {
  async send() {
    throw new NerdError(
      "subagent_not_found",
      "Subagent not found. Use list_subagents to find its ID.",
    );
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
  it("lists exactly six tools with declared response schemas", async () => {
    const { server } = createNerdServer({ config, logger: silentLogger, manager });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    closeServer = () => server.close();

    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);

    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual(
      [
        "spawn_subagent",
        "send_input",
        "wait_subagent",
        "wait_subagents",
        "interrupt_subagent",
        "list_subagents",
      ].sort(),
    );

    expect(tools.tools.every((tool) => tool.outputSchema?.type === "object")).toBe(true);
    const start = tools.tools.find((tool) => tool.name === "spawn_subagent");
    expect(start?.annotations?.readOnlyHint).toBe(false);
    expect(start?.inputSchema.properties).not.toHaveProperty("preset");
    expect(start?.inputSchema.properties).not.toHaveProperty("instructions");

    const wait = tools.tools.find((tool) => tool.name === "wait_subagents");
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
      name: "send_input",
      arguments: { subagent_id: "fake", message: "continue" },
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ type: "text" });
    if (result.content[0]?.type === "text") {
      expect(result.content[0].text).toContain("subagent_not_found");
    }
  });
});
