import { describe, expect, it } from "vitest";
import plugin from "../src/index";

describe("OpenCode plugin", () => {
  it("registers the codex MCP server and the /nerd command", async () => {
    const mcpServers: Record<string, unknown> = {};
    const commands: Array<{ name: string; execute: (input: unknown) => Promise<void> }> = [];
    const prompts: Array<{ sessionID: string; text: string }> = [];

    const ctx = {
      location: { directory: "/tmp/project" },
      mcp: {
        async transform(callback: (editor: any) => void) {
          const editor = {
            get: (name: string) => mcpServers[name],
            set: (name: string, config: unknown) => {
              mcpServers[name] = config;
            },
            list: () => Object.entries(mcpServers),
          };
          await callback(editor);
        },
      },
      command: {
        async transform(callback: (editor: any) => void) {
          await callback({
            add: (definition: any) => commands.push(definition),
          });
        },
      },
      session: {
        async prompt(input: { sessionID: string; text: string }) {
          prompts.push(input);
        },
      },
    };

    await plugin.setup(ctx as never);

    expect(plugin.id).toBe("codex-the-nerd");
    expect(mcpServers.codex).toMatchObject({
      type: "local",
      command: ["npx", "-y", expect.stringContaining("codex-the-nerd@"), "mcp"],
      cwd: "/tmp/project",
      timeout: { execution: 900_000 },
    });
    expect(commands).toHaveLength(1);
    expect(commands[0]?.name).toBe("nerd");

    await commands[0]?.execute({
      sessionID: "s1",
      prompt: { text: "fix the failing test" },
      delivery: "queue",
    });
    expect(prompts[0]?.sessionID).toBe("s1");
    expect(prompts[0]?.text).toContain("codex_start_session");
    expect(prompts[0]?.text).toContain("fix the failing test");
    expect(prompts[0]?.text).toContain("GPT 6.2 Astra");
  });
});
