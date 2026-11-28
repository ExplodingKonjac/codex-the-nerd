# Contributing

Thanks for improving `codex-the-nerd`.

## Setup

```bash
pnpm install
pnpm build
pnpm test
```

Requirements: Node.js ≥ 20.19, pnpm 10.24, and (for real integration tests)
Codex CLI 0.172.x logged in.

## Development loop

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm build` also regenerates the committed plugin bundle at
`plugins/codex-nerd/server/index.js`. Commit the rebuilt bundle with source
changes; CI fails when it is stale.

For protocol changes:

```bash
pnpm gen:protocol
git diff packages/core/src/protocol/generated
```

Review generated-type changes carefully: the app-server protocol is
experimental. Record the tested Codex version in `docs/compatibility.md`.

For plugin changes:

```bash
pnpm build:plugin
claude plugin validate plugins/codex-nerd
claude plugin validate .
agy plugin validate plugins/codex-nerd --strict
pnpm check:plugins
```

For model changes:

```bash
pnpm check:models
```

Update `packages/core/src/model-routing.ts`, `docs/models.md`, the README table,
and any skill/rule wording. Tests assert the agent-facing table.

## Adding a tool

1. Add the method to `packages/core/src/session/manager.ts` with typed inputs
   and a structured result.
2. Register it in `packages/mcp-server/src/tools.ts` with a tight description,
   Zod schema, and annotations (`readOnlyHint`, `destructiveHint`).
3. Add a renderer in `packages/mcp-server/src/render.ts`.
4. Add unit tests (fake client) and a surface test (tool count/annotations).
5. Update `docs/tools.md` and the README table.
6. Keep the tool count and description budget tight; hosts pay context for every
   tool.

## Adding a skill or prompt

- Skills live in `plugins/codex-nerd/skills/<name>/SKILL.md` with `name` and
  `description` frontmatter. They are shared by Claude Code and Antigravity.
- MCP prompts live in `packages/mcp-server/src/prompts.ts`; keep them thin
  wrappers over the tools.

## Versioning and release

1. Decide the version.
2. `node scripts/sync-version.mjs X.Y.Z`
3. `pnpm build` to regenerate the bundle with the new version.
4. Run the full gate: `pnpm lint && pnpm typecheck && pnpm build && pnpm test &&
   pnpm check:plugins && pnpm check:versions`.
5. Commit the version bump and the rebuilt bundle, tag `vX.Y.Z`, push the tag.
   The release workflow verifies the bundle, zips the plugin, and creates a
   GitHub release with the zip.

There is no npm publish step: the plugin version, bundle version, and package
versions are kept identical by `scripts/sync-version.mjs`.

## Security

- Never print protocol data to stdout in the MCP server; use the logger.
- Never weaken workspace containment, the `danger-full-access` gate, or
  `confirm: true` for deletion without a documented decision.
- Do not log prompts/transcripts by default; redact secrets by key name.
- Review plugin asset changes (skills/rules/MCP config) as code.

## Commit style

Conventional Commits. Commit at coherent milestones, for example:

```
feat(core): add turn waiters and event journal
fix(mcp): decline approval requests instead of hanging
docs(models): refresh Astra/Sol/Terra routing
test(plugin): validate fused manifest with agy
```
