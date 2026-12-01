export type ModelTier = "hard" | "general" | "cheap";

export interface ModelRoutingEntry {
  /** Stable Codex model id. */
  readonly id: string;
  /** Short alias accepted by the tools. */
  readonly alias: string;
  readonly label: string;
  readonly tier: ModelTier;
  readonly cost: "highest" | "economical" | "cheapest";
  /** Curated delegation guidance. This is authoritative for the MCP tools. */
  readonly when: string;
  /** Description returned by `codex app-server` model/list at the time this table was written. */
  readonly catalogDescription: string;
}

export const DEFAULT_MODEL_ID = "gpt-6.2-sol";

export const MODEL_ROUTING: readonly ModelRoutingEntry[] = [
  {
    id: "gpt-6.2-astra",
    alias: "astra",
    label: "GPT 6.2 Astra",
    tier: "hard",
    cost: "highest",
    when: "Hardest still-checkable work: subtle algorithms, concurrency, deep refactors, security-sensitive reviews. Escalate only when Sol has failed or the task is clearly above general implementation.",
    catalogDescription: "Our most capable model for complex coding and professional work.",
  },
  {
    id: "gpt-6.2-sol",
    alias: "sol",
    label: "GPT 6.2 Sol",
    tier: "general",
    cost: "economical",
    when: "General nerd work and the default: codebase search and technical research, implementation from a precise plan, code review, debugging, test writing, verification. Best cost/capability balance.",
    catalogDescription: "Fast, go-to model for coding and everyday work.",
  },
  {
    id: "gpt-6.1-terra",
    alias: "terra",
    label: "GPT 6.1 Terra",
    tier: "cheap",
    cost: "cheapest",
    when: "Dummy/mechanical work: simple lookups, boilerplate, renames, formatting, simple test scaffolding, low-judgment edits. Do not use for judgment-heavy work.",
    catalogDescription: "Efficient model that excels at visual understanding and computer use.",
  },
] as const;

const BY_ALIAS = new Map(MODEL_ROUTING.map((entry) => [entry.alias, entry]));
const BY_ID = new Map(MODEL_ROUTING.map((entry) => [entry.id, entry]));

export interface ResolvedModel {
  id: string;
  routing: ModelRoutingEntry | null;
  warning?: string;
}

/**
 * Resolve an exact Codex model id or one of the curated aliases (`astra`, `sol`, `terra`).
 * Unknown ids are passed through: Codex remains the source of truth for its catalog.
 */
export function resolveModel(input?: string | null): ResolvedModel {
  const value = input?.trim();
  if (!value) {
    const routing = BY_ID.get(DEFAULT_MODEL_ID) ?? null;
    return { id: DEFAULT_MODEL_ID, routing };
  }

  const alias = BY_ALIAS.get(value.toLowerCase());
  if (alias) return { id: alias.id, routing: alias };

  const exact = BY_ID.get(value);
  if (exact) return { id: exact.id, routing: exact };

  return {
    id: value,
    routing: null,
    warning: `Model "${value}" is not one of the curated models (${MODEL_ROUTING.map((entry) => entry.id).join(", ")}). Passing it to Codex unchanged.`,
  };
}

export function routingForModelId(modelId: string): ModelRoutingEntry | null {
  return BY_ID.get(modelId) ?? null;
}

/** Compact table embedded in tool descriptions and server instructions. */
export function modelRoutingTable(): string {
  return MODEL_ROUTING.map(
    (entry) =>
      `${entry.label} (${entry.id}) — ${
        entry.tier === "hard"
          ? "hardest work, most expensive"
          : entry.tier === "general"
            ? "most general work, most economic, the default"
            : "dummy work, cheapest"
      }. ${entry.when}`,
  ).join("\n");
}

export function modelRoutingFieldDescription(): string {
  return `Codex model id or tier alias (astra | sol | terra). ${MODEL_ROUTING.map(
    (entry) => `${entry.alias}=${entry.id} (${entry.tier}: ${entry.when.split(".")[0]})`,
  ).join("; ")}. Default: ${DEFAULT_MODEL_ID}.`;
}

export function modelRoutingInstructions(): string {
  return `Model routing is deliberate:
- GPT 6.2 Astra (gpt-6.2-astra): hardest work, most expensive. Use only when Sol has failed or the task is clearly above general implementation.
- GPT 6.2 Sol (gpt-6.2-sol): most general work, most economic, the default. Use for codebase search, research, implementation, review, debugging, tests, and verification.
- GPT 6.1 Terra (gpt-6.1-terra): dummy work, cheapest. Use for simple lookups, boilerplate, renames, formatting, simple scaffolding.
Pass \`model\` as an exact id or alias astra/sol/terra.`;
}
