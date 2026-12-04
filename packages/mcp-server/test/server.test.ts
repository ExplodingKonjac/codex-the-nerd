import { loadConfig, NerdError, silentLogger } from "@codex-the-nerd/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createNerdServer } from "../src/server";

const config = loadConfig({
  CODEX_NERD_REQUIRE_GIT: "0",
  CODEX_NERD_LOG: "error",
});

const longReport = "long report\n".repeat(1500);
const manager = {
  async send() {
    throw new NerdError(
      "subagent_not_found",
      "Subagent not found. Use list_subagents to find its ID.",
    );
  },
  async wait(id: string) {
    return { subagent_id: id, state: "completed", report: longReport };
  },
  async waitMany(ids: string[]) {
    return {
      results: ids.map((id) => ({ subagent_id: id, state: "completed", report: longReport })),
    };
  },
  async history(_id: string, limit: number) {
    return {
      items:
        limit === 1
          ? [
              {
                type: "agent_message",
                text: longReport,
                phase: "final_answer",
                started_at: null,
                completed_at: null,
              },
            ]
          : [],
      next_cursor: null,
    };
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
  it("lists seven tools with declared response schemas and a required history limit", async () => {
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
        "get_subagent_history",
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
    const single = tools.tools.find((tool) => tool.name === "wait_subagent");
    expect(Object.keys(single?.outputSchema?.properties ?? {}).sort()).toEqual([
      "error",
      "report",
      "state",
      "subagent_id",
    ]);
    expect(single?.inputSchema.properties).not.toHaveProperty("detail");
    const history = tools.tools.find((tool) => tool.name === "get_subagent_history");
    expect(history?.inputSchema.required).toEqual(["subagent_id", "limit"]);
    expect(history?.inputSchema.properties?.limit).toMatchObject({ minimum: 1, maximum: 100 });
  });

  it("returns full reports in structured results and tool text and validates history bounds", async () => {
    const { server } = createNerdServer({ config, logger: silentLogger, manager });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    closeServer = () => server.close();
    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    const one = await client.callTool({ name: "wait_subagent", arguments: { subagent_id: "one" } });
    const batch = await client.callTool({
      name: "wait_subagents",
      arguments: { subagent_ids: ["one"] },
    });
    const expected = { subagent_id: "one", state: "completed", report: longReport };
    expect(one.structuredContent).toEqual(expected);
    expect(batch.structuredContent).toEqual({ results: [expected] });
    for (const response of [one, batch]) {
      expect(response.content).toEqual([{ type: "text", text: `one completed\n\n${longReport}` }]);
    }
    for (const args of [
      { subagent_id: "one" },
      { subagent_id: "one", limit: 0 },
      { subagent_id: "one", limit: 101 },
      { subagent_id: "one", limit: 1.5 },
    ]) {
      const response = await client.callTool({ name: "get_subagent_history", arguments: args });
      expect(response.isError).toBe(true);
    }
    const history = await client.callTool({
      name: "get_subagent_history",
      arguments: { subagent_id: "one", limit: 1 },
    });
    expect(history.structuredContent).toMatchObject({
      items: [{ type: "agent_message", text: longReport }],
      next_cursor: null,
    });
  });

  it("exposes tools only without hardcoded MCP prompts", async () => {
    const { server } = createNerdServer({ config, logger: silentLogger, manager });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    closeServer = () => server.close();

    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    expect(client.getServerCapabilities()?.prompts).toBeUndefined();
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
