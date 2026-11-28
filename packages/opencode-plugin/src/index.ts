import { Plugin } from "@opencode/plugin";
import { VERSION } from "./version";

const COMMAND_TEXT = `Delegate this assignment to a Codex nerd through the codex MCP server.

Workflow:
1. codex_start_session with workspace = the current project. Choose the model deliberately:
   - GPT 6.2 Sol (alias "sol", default): general implementation, review, debugging, tests; most economic for its capability.
   - GPT 6.2 Astra (alias "astra"): hardest work, most expensive; use only when Sol has failed or the task is genuinely hard.
   - GPT 6.1 Terra (alias "terra"): dummy/mechanical work; cheapest.
2. codex_send_task with the goal plus explicit, checkable acceptance criteria and constraints.
3. codex_wait_for_turn (60s default). If it returns running, inspect progress and call it again.
4. Verify the claimed result yourself (get_changes, re-run tests) before reporting back.
5. codex_close_session when finished.

Do not delegate goal-setting, product/design judgment, or ambiguous research; the nerd is for bounded, checkable work.

Assignment:
`;

export default Plugin.define({
  id: "codex-the-nerd",
  async setup(ctx) {
    // One-line installation: the plugin registers the Codex-backed MCP server
    // unless the user already configured a server named "codex".
    await ctx.mcp.transform((editor) => {
      if (editor.get("codex")) return;
      editor.set("codex", {
        type: "local",
        command: ["npx", "-y", `codex-the-nerd@${VERSION}`, "mcp"],
        cwd: ctx.location.directory,
        environment: { CODEX_NERD_LOG: "warn" },
        timeout: { execution: 900_000 },
      });
    });

    await ctx.command.transform((editor) => {
      editor.add({
        name: "nerd",
        description:
          "Delegate a bounded, checkable task to a Codex nerd (Astra/Sol/Terra model routing, explicit acceptance criteria).",
        execute: async ({ sessionID, prompt, delivery }) => {
          const text = prompt.text.trim();
          await ctx.session.prompt({
            sessionID,
            text: text ? `${COMMAND_TEXT}${text}` : COMMAND_TEXT,
            ...(prompt.files ? { files: prompt.files } : {}),
            ...(prompt.agents ? { agents: prompt.agents } : {}),
            ...(prompt.skills ? { skills: prompt.skills } : {}),
            delivery,
          });
        },
      });
    });
  },
});
