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
const historyCursor = "00000000-0000-4000-8000-000000000001";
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
  async history(id: string, limit: number, cursor?: string) {
    if (id === "one" && limit === 1 && cursor === historyCursor) {
      return { items: [], next_cursor: null };
    }
    return {
      items: [
        { type: "agent_message", summary: "[final_answer] Done" },
        { type: "command", status: "failed", summary: "verify (exit 7)" },
      ],
      next_cursor: id === "one" && limit === 10 && cursor === undefined ? historyCursor : null,
    };
  },
  async delete(id: string, confirm: boolean) {
    if (!confirm) {
      throw new NerdError("invalid_input", "Deleting a subagent requires confirm=true.");
    }
    return { subagent_id: id, deleted: true };
  },
  async listModels(options: { refresh?: boolean } = {}) {
    return {
      config_path: "/tmp/models.json",
      mode: "auto",
      default_model: "gpt-6.2-sol",
      tier_mapping: {
        hard: "gpt-6.2-astra",
        general: "gpt-6.2-sol",
        cheap: "gpt-6.1-terra",
      },
      fetched_at: "2026-12-24T00:00:00.000Z",
      refreshed: Boolean(options.refresh),
      models: [
        {
          id: "gpt-6.2-sol",
          display_name: "GPT 6.2 Sol",
          description: "Fast, go-to model for coding and everyday work.",
          is_default: true,
          disabled: false,
          tier: "general",
          cost: "economical",
          capabilities: ["coding"],
          best_for: ["General coding"],
          avoid_for: ["Escalated hard problems"],
          reasoning_efforts: ["low", "high"],
          input_modalities: ["text"],
          confidence: "high",
          source: "curated",
        },
      ],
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
  it("lists nine tools with declared response schemas and an optional history limit", async () => {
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
        "delete_subagent",
        "list_subagents",
        "list_models",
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
    expect(history?.inputSchema.required).toEqual(["subagent_id"]);
    expect(history?.inputSchema.properties?.limit).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 100,
      default: 10,
    });
    expect(history?.description).toContain("Pass next_cursor as cursor");
    expect(history?.outputSchema?.properties?.items).toMatchObject({
      type: "array",
      items: {
        type: "object",
        properties: {
          type: {
            enum: [
              "user_message",
              "agent_message",
              "review_result",
              "command",
              "file_change",
              "mcp_tool_call",
              "web_search",
              "plan",
            ],
          },
          summary: { type: "string" },
          status: { type: "string" },
        },
        required: ["type", "summary"],
      },
    });
    const del = tools.tools.find((tool) => tool.name === "delete_subagent");
    expect(del?.annotations?.destructiveHint).toBe(true);
    expect(del?.inputSchema.required).toEqual(["subagent_id", "confirm"]);
    expect(del?.inputSchema.properties?.confirm).toMatchObject({ type: "boolean" });
    expect(del?.outputSchema?.properties).toMatchObject({
      subagent_id: { type: "string" },
      deleted: { type: "boolean" },
    });
  });

  it("returns full wait reports and renders brief history with validated limits", async () => {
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
    for (const limit of [0, 101, 1.5]) {
      const response = await client.callTool({
        name: "get_subagent_history",
        arguments: { subagent_id: "one", limit },
      });
      expect(response.isError).toBe(true);
    }
    const history = await client.callTool({
      name: "get_subagent_history",
      arguments: { subagent_id: "one" },
    });
    expect(history.structuredContent).toEqual({
      items: [
        { type: "agent_message", summary: "[final_answer] Done" },
        { type: "command", status: "failed", summary: "verify (exit 7)" },
      ],
      next_cursor: historyCursor,
    });
    expect(history.content).toEqual([
      {
        type: "text",
        text: `[agent_message] [final_answer] Done\n[command:failed] verify (exit 7)\nNext cursor — ${historyCursor}`,
      },
    ]);
    const empty = await client.callTool({
      name: "get_subagent_history",
      arguments: { subagent_id: "one", limit: 1, cursor: historyCursor },
    });
    expect(empty.structuredContent).toEqual({ items: [], next_cursor: null });
    expect(empty.content).toEqual([{ type: "text", text: "No activity recorded." }]);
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
    await client.listTools();
    const result = await client.callTool({
      name: "send_input",
      arguments: { subagent_id: "fake", message: "continue" },
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({ type: "text" });
    if (result.content[0]?.type === "text") {
      expect(result.content[0].text).toContain("subagent_not_found");
    }
    const unconfirmed = await client.callTool({
      name: "delete_subagent",
      arguments: { subagent_id: "one", confirm: false },
    });
    expect(unconfirmed.isError).toBe(true);
    const deleted = await client.callTool({
      name: "delete_subagent",
      arguments: { subagent_id: "one", confirm: true },
    });
    expect(deleted.isError).toBeFalsy();
    expect(deleted.structuredContent).toEqual({ subagent_id: "one", deleted: true });
    expect(deleted.content).toEqual([{ type: "text", text: "one deleted" }]);
  });

  it("exposes list_models with default and refresh=true", async () => {
    const { server } = createNerdServer({ config, logger: silentLogger, manager });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    closeServer = () => server.close();

    client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);

    const tools = await client.listTools();
    const listModelsTool = tools.tools.find((tool) => tool.name === "list_models");
    expect(listModelsTool?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    const cached = await client.callTool({ name: "list_models", arguments: {} });
    expect(cached.isError).toBeFalsy();
    expect(cached.structuredContent).toMatchObject({
      config_path: "/tmp/models.json",
      mode: "auto",
      refreshed: false,
      tier_mapping: {
        hard: "gpt-6.2-astra",
        general: "gpt-6.2-sol",
        cheap: "gpt-6.1-terra",
      },
    });
    const refreshed = await client.callTool({
      name: "list_models",
      arguments: { refresh: true },
    });
    expect(refreshed.isError).toBeFalsy();
    expect(refreshed.structuredContent).toMatchObject({ refreshed: true });
    expect(refreshed.content[0]).toMatchObject({ type: "text" });
    if (refreshed.content[0]?.type === "text") {
      expect(refreshed.content[0].text).toContain("gpt-6.2-sol");
      expect(refreshed.content[0].text).toContain("(refreshed)");
    }
  });
});
