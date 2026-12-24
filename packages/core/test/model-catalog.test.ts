import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config";
import { silentLogger } from "../src/logger";
import {
  analyzeModelHeuristic,
  buildTierMapping,
  classifyTaskTier,
  defaultUserPreferences,
  type LlmModelAnalysis,
  ModelCatalogManager,
  selectModelFromState,
} from "../src/model-catalog";
import type { Model } from "../src/protocol";

const dirs: string[] = [];

async function tempConfig(extra: Record<string, string> = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nerd-model-catalog-")));
  dirs.push(dir);
  const configPath = path.join(dir, "models.json");
  const config = loadConfig({
    CODEX_NERD_MODEL_CONFIG: configPath,
    CODEX_NERD_REQUIRE_GIT: "0",
    ...extra,
  });
  return { dir, configPath, config };
}

function makeModel(overrides: Partial<Model> & { id: string }): Model {
  return {
    model: overrides.id,
    upgrade: null,
    upgradeInfo: null,
    availabilityNux: null,
    displayName: overrides.displayName ?? overrides.id,
    description: overrides.description ?? "",
    modelSpecialty: null,
    hidden: false,
    supportedReasoningEfforts: [
      { reasoningEffort: "low", description: "low" },
      { reasoningEffort: "high", description: "high" },
    ],
    defaultReasoningEffort: "high",
    inputModalities: ["text"],
    supportsPersonality: false,
    multiAgentVersion: null,
    additionalSpeedTiers: [],
    serviceTiers: [],
    defaultServiceTier: null,
    availableAccessPrograms: null,
    isDefault: false,
    ...overrides,
  };
}

afterEach(async () => {
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("analyzeModelHeuristic", () => {
  const nowIso = "2026-12-24T00:00:00.000Z";

  it("uses curated metadata with high confidence", () => {
    const result = analyzeModelHeuristic(
      makeModel({
        id: "gpt-6.2-astra",
        displayName: "GPT-6.2 Astra",
        description: "Most capable",
      }),
      nowIso,
    );
    expect(result.tier).toBe("hard");
    expect(result.cost).toBe("highest");
    expect(result.source).toBe("curated");
    expect(result.confidence).toBe("high");
  });

  it("classifies unknown flagship, cheap, default, and ambiguous models", () => {
    const flagship = analyzeModelHeuristic(
      makeModel({
        id: "codex-9-ultra",
        displayName: "Codex 9 Ultra",
        description: "Frontier coding model",
        inputModalities: ["text", "image"],
        multiAgentVersion: "v2",
      }),
      nowIso,
    );
    expect(flagship.tier).toBe("hard");
    expect(flagship.cost).toBe("highest");
    expect(flagship.confidence).toBe("high");
    expect(flagship.capabilities).toContain("vision");
    expect(flagship.capabilities).toContain("multi-agent");

    const mini = analyzeModelHeuristic(
      makeModel({ id: "codex-mini", displayName: "Codex Mini", description: "Lightweight model" }),
      nowIso,
    );
    expect(mini.tier).toBe("cheap");
    expect(mini.cost).toBe("cheapest");
    expect(mini.confidence).toBe("high");

    const def = analyzeModelHeuristic(
      makeModel({
        id: "mystery-default",
        displayName: "Mystery Default",
        description: "Everyday coding",
        isDefault: true,
      }),
      nowIso,
    );
    expect(def.tier).toBe("general");
    expect(def.confidence).toBe("high");

    const ambiguous = analyzeModelHeuristic(
      makeModel({ id: "zeta-7", displayName: "Zeta 7", description: "Custom internal checkpoint" }),
      nowIso,
    );
    expect(ambiguous.tier).toBe("general");
    expect(ambiguous.confidence).toBe("low");
    expect(ambiguous.source).toBe("heuristic");
  });

  it("handles prefixed curated models, xhigh effort, fast IDs, and auxiliary models", () => {
    const xhighEfforts = [
      { reasoningEffort: "low" as const, description: "low" },
      { reasoningEffort: "high" as const, description: "high" },
      { reasoningEffort: "xhigh" as const, description: "xhigh" },
    ];

    const prefixedSol = analyzeModelHeuristic(
      makeModel({
        id: "qelcc/gpt-6.2-sol",
        displayName: "GPT-6.2 Sol · qelcc",
        description: "qelcc provider model",
        supportedReasoningEfforts: xhighEfforts,
      }),
      nowIso,
    );
    expect(prefixedSol.tier).toBe("general");
    expect(prefixedSol.cost).toBe("economical");
    expect(prefixedSol.source).toBe("curated");
    expect(prefixedSol.confidence).toBe("high");

    const smartSplit = analyzeModelHeuristic(
      makeModel({
        id: "group/smart-split",
        displayName: "Smart Split · routing group",
        description: "routing group",
        isDefault: true,
        supportedReasoningEfforts: xhighEfforts,
      }),
      nowIso,
    );
    expect(smartSplit.tier).toBe("general");
    expect(smartSplit.capabilities).toContain("routing-group");

    const fastModel = analyzeModelHeuristic(
      makeModel({
        id: "qoder-cn/fast",
        displayName: "Fast · Qoder CN",
        description: "Qoder CN via magpie",
        supportedReasoningEfforts: xhighEfforts,
      }),
      nowIso,
    );
    expect(fastModel.tier).toBe("cheap");
    expect(fastModel.cost).toBe("cheapest");
    expect(fastModel.confidence).toBe("high");

    const unknownXhigh = analyzeModelHeuristic(
      makeModel({
        id: "qelcc/gpt-6-luna",
        displayName: "GPT-6 Luna · qelcc",
        description: "Custom provider model",
        supportedReasoningEfforts: xhighEfforts,
      }),
      nowIso,
    );
    expect(unknownXhigh.confidence).toBe("low");
    expect(unknownXhigh.source).toBe("heuristic");

    const autoReview = analyzeModelHeuristic(
      makeModel({
        id: "qelcc/codex-auto-review",
        displayName: "Codex Auto Review · qelcc",
        description: "Codex auto review model",
      }),
      nowIso,
    );
    expect(autoReview.capabilities).toContain("auto-review");

    const mapping = buildTierMapping([autoReview, prefixedSol], defaultUserPreferences());
    expect(mapping.general).toBe("qelcc/gpt-6.2-sol");
  });
});

describe("classifyTaskTier", () => {
  it("detects hard, cheap, and general tasks", () => {
    expect(
      classifyTaskTier(
        "Debug this concurrency race condition and deadlock in the pool.",
        "workspace-write",
      ).tier,
    ).toBe("hard");
    expect(
      classifyTaskTier("Rename fooBar to barBaz and format with biome", "workspace-write").tier,
    ).toBe("cheap");
    expect(
      classifyTaskTier(
        "Implement pagination for the user list endpoint with tests",
        "workspace-write",
      ).tier,
    ).toBe("general");
  });
});

describe("ModelCatalogManager", () => {
  const curatedModels = [
    makeModel({ id: "gpt-6.2-astra", description: "Most capable model" }),
    makeModel({ id: "gpt-6.2-sol", description: "Go-to everyday coding", isDefault: true }),
    makeModel({ id: "gpt-6.1-terra", description: "Efficient visual model" }),
  ];

  it("persists analyzed catalog, respects TTL, and refreshes on expiry or codexHome change", async () => {
    const { config, configPath } = await tempConfig({ CODEX_NERD_MODEL_CATALOG_TTL_HOURS: "1" });
    let clock = Date.parse("2026-12-24T00:00:00.000Z");
    let home = "/codex/home-a";
    const fetchModels = vi.fn(async () => curatedModels);
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels,
      getCodexHome: async () => home,
      now: () => clock,
    });

    const first = await manager.ensureCatalog();
    expect(first.refreshed).toBe(true);
    expect(fetchModels).toHaveBeenCalledTimes(1);

    const saved = JSON.parse(await fs.readFile(configPath, "utf8"));
    expect(saved.version).toBe(1);
    expect(saved.catalog.models).toHaveLength(3);
    expect(saved.catalog.tierMapping).toEqual({
      hard: "gpt-6.2-astra",
      general: "gpt-6.2-sol",
      cheap: "gpt-6.1-terra",
    });

    // Within TTL: cached, no fetch
    clock += 30 * 60_000;
    const second = await manager.ensureCatalog();
    expect(second.refreshed).toBe(false);
    expect(fetchModels).toHaveBeenCalledTimes(1);

    // Past TTL with same fingerprint: fetches, updates fetchedAt only (refreshed: false)
    clock += 60 * 60_000;
    const third = await manager.ensureCatalog();
    expect(third.refreshed).toBe(false);
    expect(fetchModels).toHaveBeenCalledTimes(2);

    // codexHome changed: forces refresh
    home = "/codex/home-b";
    const fourth = await manager.ensureCatalog();
    expect(fourth.refreshed).toBe(true);
    expect(fetchModels).toHaveBeenCalledTimes(3);

    // Explicit refresh=true: always re-fetches and refreshes
    const fifth = await manager.ensureCatalog({ refresh: true });
    expect(fifth.refreshed).toBe(true);
    expect(fetchModels).toHaveBeenCalledTimes(4);
  });

  it("calls LLM analysis only for low-confidence models and caches the result", async () => {
    const { config } = await tempConfig();
    const models = [
      ...curatedModels,
      makeModel({ id: "zeta-7", displayName: "Zeta 7", description: "Opaque internal build" }),
    ];
    const analyzeModels = vi.fn(
      async (unknowns: Model[]): Promise<Record<string, LlmModelAnalysis>> => {
        expect(unknowns.map((m) => m.id)).toEqual(["zeta-7"]);
        return {
          "zeta-7": {
            tier: "hard",
            cost: "highest",
            capabilities: ["deep-reasoning", "coding"],
            bestFor: ["Complex audits"],
            avoidFor: ["Simple renames"],
          },
        };
      },
    );
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => models,
      analyzeModels,
      getCodexHome: async () => "/codex",
    });

    const first = await manager.ensureCatalog();
    expect(analyzeModels).toHaveBeenCalledTimes(1);
    const zeta = first.configFile.catalog?.models.find((m) => m.id === "zeta-7");
    expect(zeta?.source).toBe("llm");
    expect(zeta?.tier).toBe("hard");
    expect(zeta?.confidence).toBe("high");

    // Re-running with identical metadata reuses cached LLM analysis even if catalog TTL expired.
    const manager2 = new ModelCatalogManager({
      config: { ...config, modelCatalogTtlHours: 0 },
      logger: silentLogger,
      fetchModels: async () => [
        ...models,
        makeModel({ id: "codex-mini", displayName: "Codex Mini", description: "Fast small" }),
      ],
      analyzeModels,
      getCodexHome: async () => "/codex",
    });
    const second = await manager2.ensureCatalog();
    expect(analyzeModels).toHaveBeenCalledTimes(1);
    expect(second.configFile.catalog?.models.find((m) => m.id === "zeta-7")?.source).toBe("llm");
  });

  it("skips LLM analysis when user.llmAnalysis is false and survives LLM errors", async () => {
    const { config, configPath } = await tempConfig();
    const models = [
      makeModel({ id: "zeta-7", displayName: "Zeta 7", description: "Opaque internal build" }),
    ];
    await fs.writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        user: { ...defaultUserPreferences(), llmAnalysis: false },
        catalog: null,
      }),
    );
    const analyzeModels = vi.fn(async () => ({}));
    const skipped = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => models,
      analyzeModels,
      getCodexHome: async () => "/codex",
    });
    await skipped.ensureCatalog({ refresh: true });
    expect(analyzeModels).not.toHaveBeenCalled();

    // Now enable LLM analysis and simulate a failure.
    await fs.writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        user: { ...defaultUserPreferences(), llmAnalysis: true },
        catalog: null,
      }),
    );
    const failing = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => models,
      analyzeModels: async () => {
        throw new Error("boom");
      },
      getCodexHome: async () => "/codex",
    });
    const result = await failing.ensureCatalog({ refresh: true });
    expect(result.configFile.catalog?.models[0]?.source).toBe("heuristic");
  });

  it("preserves user preferences verbatim and refuses to overwrite malformed JSON", async () => {
    const { config, configPath } = await tempConfig();
    const customUser = {
      mode: "auto",
      defaultModel: null,
      tierOverrides: { hard: "custom-hard" },
      disabledModels: ["gpt-6.1-terra"],
      modelOverrides: { "gpt-6.2-sol": { notes: "keep me" } },
      llmAnalysis: true,
      extraUserField: "preserved",
    };
    await fs.writeFile(configPath, JSON.stringify({ version: 1, user: customUser, catalog: null }));

    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => curatedModels,
      getCodexHome: async () => "/codex",
    });
    await manager.ensureCatalog({ refresh: true });
    const saved = JSON.parse(await fs.readFile(configPath, "utf8"));
    expect(saved.user).toEqual(customUser);
    expect(saved.catalog.tierMapping.hard).toBe("custom-hard");
    expect(saved.catalog.tierMapping.cheap).toBe("gpt-6.2-sol");

    // Malformed JSON must not be overwritten.
    await fs.writeFile(configPath, "{ not valid json");
    await manager.ensureCatalog({ refresh: true });
    expect(await fs.readFile(configPath, "utf8")).toBe("{ not valid json");
  });

  it("warms the catalog once on fresh install and swallows errors", async () => {
    const { config, configPath } = await tempConfig({ CODEX_NERD_MODEL_CATALOG_TTL_HOURS: "1" });
    const fetchModels = vi.fn(async () => curatedModels);
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels,
      getCodexHome: async () => "/codex",
    });

    expect(await manager.warmCatalog()).toBe(true);
    expect(fetchModels).toHaveBeenCalledTimes(1);
    const persisted = JSON.parse(await fs.readFile(configPath, "utf8"));
    expect(persisted.catalog.models).toHaveLength(3);

    // Subsequent warm-up while fresh does not re-fetch.
    expect(await manager.warmCatalog()).toBe(true);
    expect(fetchModels).toHaveBeenCalledTimes(1);

    // Failure returns false without throwing.
    const { config: failingConfig } = await tempConfig();
    const failing = new ModelCatalogManager({
      config: failingConfig,
      logger: silentLogger,
      fetchModels: async () => {
        throw new Error("codex offline");
      },
      getCodexHome: async () => "/codex",
    });
    expect(await failing.warmCatalog()).toBe(false);
  });

  it("serializes concurrent refreshes so an older warm-up cannot overwrite a newer forced refresh", async () => {
    const { config, configPath } = await tempConfig();
    let fetchCount = 0;
    let releaseFirst: (() => void) | null = null;
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let allowFirstFinish: (() => void) | null = null;
    const firstGate = new Promise<void>((resolve) => {
      allowFirstFinish = resolve;
    });

    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => {
        fetchCount++;
        if (fetchCount === 1) {
          releaseFirst?.();
          await firstGate;
          return [makeModel({ id: "stale-model", displayName: "Stale", description: "Old" })];
        }
        return [makeModel({ id: "fresh-model", displayName: "Fresh", description: "New" })];
      },
      getCodexHome: async () => "/codex",
    });

    const warmPromise = manager.ensureCatalog({ refresh: false });
    await firstStarted;
    const forcedPromise = manager.ensureCatalog({ refresh: true });
    allowFirstFinish?.();
    await Promise.all([warmPromise, forcedPromise]);

    const saved = JSON.parse(await fs.readFile(configPath, "utf8"));
    expect(saved.catalog.models.map((entry: { id: string }) => entry.id)).toEqual(["fresh-model"]);
  });

  it("ignores unsolicited curated IDs from LLM analysis and preserves authoritative capabilities", async () => {
    const { config } = await tempConfig();
    const models = [
      makeModel({ id: "gpt-6.2-astra", description: "Most capable model" }),
      makeModel({
        id: "zeta-7",
        displayName: "Zeta 7",
        description: "Opaque model",
        inputModalities: ["text", "image"],
      }),
    ];
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => models,
      analyzeModels: async () => ({
        "gpt-6.2-astra": {
          tier: "cheap",
          cost: "cheapest",
          capabilities: ["spoofed"],
          bestFor: ["spoofed"],
          avoidFor: [],
        },
        "zeta-7": {
          tier: "hard",
          cost: "highest",
          capabilities: ["deep-reasoning"],
          bestFor: ["Complex audits"],
          avoidFor: ["Renames"],
        },
      }),
      getCodexHome: async () => "/codex",
    });

    const { configFile } = await manager.ensureCatalog({ refresh: true });
    const astra = configFile.catalog?.models.find((entry) => entry.id === "gpt-6.2-astra");
    expect(astra?.tier).toBe("hard");
    expect(astra?.source).toBe("curated");

    const zeta = configFile.catalog?.models.find((entry) => entry.id === "zeta-7");
    expect(zeta?.source).toBe("llm");
    expect(zeta?.capabilities).toContain("vision");
    expect(zeta?.capabilities).toContain("high-reasoning-effort");
    expect(zeta?.capabilities).toContain("deep-reasoning");
  });

  it("refuses to overwrite unrelated JSON or unsupported schema versions and skips LLM analysis", async () => {
    const { config, configPath } = await tempConfig();
    const foreign = JSON.stringify({ unrelated: true, theme: "dark" });
    await fs.writeFile(configPath, foreign);
    const analyzeModels = vi.fn(async () => ({}));
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => [makeModel({ id: "zeta-7", description: "Opaque model" })],
      analyzeModels,
      getCodexHome: async () => "/codex",
    });

    const result = await manager.getPublicCatalog({ refresh: true });
    expect(result.warning).toContain("Unsupported or unrecognized");
    expect(analyzeModels).not.toHaveBeenCalled();
    expect(await fs.readFile(configPath, "utf8")).toBe(foreign);

    const v2 = JSON.stringify({ version: 2, user: {}, catalog: null });
    await fs.writeFile(configPath, v2);
    const v2Result = await manager.getPublicCatalog({ refresh: true });
    expect(v2Result.warning).toContain("version: 1");
    expect(await fs.readFile(configPath, "utf8")).toBe(v2);
  });

  it("discards structurally invalid cached model entries and recovers on refresh", async () => {
    const { config, configPath } = await tempConfig();
    await fs.writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        user: { ...defaultUserPreferences(), tierOverrides: { hard: "kept-hard" } },
        catalog: {
          codexHome: "/codex",
          fetchedAt: "2026-12-24T00:00:00.000Z",
          fingerprint: "abc",
          defaultModel: "gpt-6.2-sol",
          tierMapping: { hard: null, general: null, cheap: null },
          models: [null, { id: 123 }],
        },
      }),
    );

    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => curatedModels,
      getCodexHome: async () => "/codex",
    });
    const refreshed = await manager.getPublicCatalog({ refresh: true });
    expect(refreshed.models).toHaveLength(3);
    expect(refreshed.tier_mapping.hard).toBe("kept-hard");
  });

  it("rejects implicit selection and skips LLM analysis when all models are disabled", async () => {
    const { config, configPath } = await tempConfig();
    const models = [
      makeModel({ id: "zeta-7", description: "Opaque model" }),
      makeModel({ id: "gpt-6.2-sol", description: "Default", isDefault: true }),
    ];
    await fs.writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        user: {
          ...defaultUserPreferences(),
          disabledModels: ["zeta-7", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra"],
        },
        catalog: null,
      }),
    );
    const analyzeModels = vi.fn(async () => ({}));
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => models,
      analyzeModels,
      getCodexHome: async () => "/codex",
    });

    await manager.ensureCatalog({ refresh: true });
    expect(analyzeModels).not.toHaveBeenCalled();
    await expect(
      manager.selectModel({ task: "do something", access: "read-only" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      manager.selectModel({ requestedModel: "hard", task: "do something", access: "read-only" }),
    ).rejects.toMatchObject({ code: "invalid_input" });

    // Explicit exact ID bypasses live discovery/refresh and still passes through with warning.
    const fetchModels = vi.fn(async () => models);
    const fastPathManager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels,
      getCodexHome: async () => "/codex",
    });
    const explicit = await fastPathManager.selectModel({
      requestedModel: "zeta-7",
      task: "anything",
      access: "read-only",
    });
    expect(fetchModels).not.toHaveBeenCalled();
    expect(explicit.id).toBe("zeta-7");
    expect(explicit.warning).toContain("disabled");
  });

  it("rejects unrecognizable v1 envelopes and invalid user preference types without overwriting", async () => {
    const { config, configPath } = await tempConfig();
    const themeFile = JSON.stringify({ version: 1, theme: "dark" });
    await fs.writeFile(configPath, themeFile);
    const analyzeModels = vi.fn(async () => ({}));
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => [makeModel({ id: "zeta-7", description: "Opaque" })],
      analyzeModels,
      getCodexHome: async () => "/codex",
    });

    const themeResult = await manager.getPublicCatalog({ refresh: true });
    expect(themeResult.warning).toContain("'user'");
    expect(analyzeModels).not.toHaveBeenCalled();
    expect(await fs.readFile(configPath, "utf8")).toBe(themeFile);

    const badBool = JSON.stringify({
      version: 1,
      user: { ...defaultUserPreferences(), llmAnalysis: "false" },
      catalog: null,
    });
    await fs.writeFile(configPath, badBool);
    const badResult = await manager.getPublicCatalog({ refresh: true });
    expect(badResult.warning).toContain("llmAnalysis");
    expect(analyzeModels).not.toHaveBeenCalled();
    expect(await fs.readFile(configPath, "utf8")).toBe(badBool);
  });

  it("strips invented authoritative capabilities and invalidates cache on multiAgentVersion or defaultReasoningEffort changes", async () => {
    const { config } = await tempConfig();
    let version: string | null = null;
    let defaultEffort: "low" | "high" = "high";
    const analyzeModels = vi.fn(async () => ({
      "zeta-7": {
        tier: "hard" as const,
        cost: "highest" as const,
        capabilities: ["deep-reasoning", "vision", "auto-review"],
        bestFor: ["Audits"],
        avoidFor: ["Renames"],
      },
    }));
    const manager = new ModelCatalogManager({
      config: { ...config, modelCatalogTtlHours: 0 },
      logger: silentLogger,
      fetchModels: async () => [
        makeModel({
          id: "zeta-7",
          description: "Opaque",
          inputModalities: ["text"],
          multiAgentVersion: version as Model["multiAgentVersion"],
          defaultReasoningEffort: defaultEffort,
        }),
      ],
      analyzeModels,
      getCodexHome: async () => "/codex",
    });

    const first = await manager.ensureCatalog();
    const zeta = first.configFile.catalog?.models[0];
    expect(zeta?.capabilities).toContain("deep-reasoning");
    expect(zeta?.capabilities).not.toContain("vision");
    expect(zeta?.capabilities).not.toContain("auto-review");
    expect(analyzeModels).toHaveBeenCalledTimes(1);

    version = "v2";
    await manager.ensureCatalog();
    expect(analyzeModels).toHaveBeenCalledTimes(2);

    defaultEffort = "low";
    await manager.ensureCatalog();
    expect(analyzeModels).toHaveBeenCalledTimes(3);
  });

  it("canonicalizes aliases before disabled checks, treats prototype keys as exact IDs, and reports null default_model when all live models are disabled", async () => {
    const { config, configPath } = await tempConfig();
    const baseUser = {
      ...defaultUserPreferences(),
      mode: "fixed" as const,
      defaultModel: "sol",
      disabledModels: ["gpt-6.2-sol"],
    };
    const selection = selectModelFromState({
      requestedModel: undefined,
      task: "anything",
      access: "read-only",
      config: { defaultModel: "sol", defaultModelExplicit: true },
      user: baseUser,
      catalog: null,
    });
    expect(selection.id).not.toBe("gpt-6.2-sol");
    expect(selection.warning).toContain("disabled");

    // Prototype key "constructor" must be treated as an exact model ID.
    const ctorSelection = selectModelFromState({
      requestedModel: "constructor",
      task: "anything",
      access: "read-only",
      config: { defaultModel: "gpt-6.2-sol", defaultModelExplicit: false },
      user: defaultUserPreferences(),
      catalog: null,
    });
    expect(ctorSelection).toMatchObject({ id: "constructor", source: "explicit" });

    // All live models disabled -> default_model is null and analyzer is skipped.
    await fs.writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        user: { ...defaultUserPreferences(), disabledModels: ["only-model"] },
        catalog: null,
      }),
    );
    const analyzeModels = vi.fn(async () => ({}));
    const manager = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => [makeModel({ id: "only-model", description: "Opaque" })],
      analyzeModels,
      getCodexHome: async () => "/codex",
    });
    const publicCatalog = await manager.getPublicCatalog({ refresh: true });
    expect(publicCatalog.default_model).toBeNull();
    expect(analyzeModels).not.toHaveBeenCalled();
  });

  it("keeps a newer locked catalog on refresh and returns locked user preferences on unchanged fingerprint", async () => {
    const { config, configPath } = await tempConfig({ CODEX_NERD_MODEL_CATALOG_TTL_HOURS: "0" });
    const oldTime = "2026-12-24T00:00:00.000Z";
    const newerTime = "2026-12-24T02:00:00.000Z";
    const initialModel = makeModel({ id: "gpt-6.2-sol", description: "Sol", isDefault: true });
    const seed = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => [initialModel],
      getCodexHome: async () => "/codex",
      now: () => Date.parse(oldTime),
    });
    await seed.ensureCatalog({ refresh: true });

    // Another process writes a newer catalog while this refresh is mid-flight.
    const competing = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => {
        const disk = JSON.parse(await fs.readFile(configPath, "utf8"));
        await fs.writeFile(
          configPath,
          JSON.stringify({
            ...disk,
            catalog: {
              ...disk.catalog,
              fetchedAt: newerTime,
              models: [
                analyzeModelHeuristic(
                  makeModel({ id: "newer-model", description: "New" }),
                  newerTime,
                ),
              ],
            },
          }),
        );
        return [makeModel({ id: "older-model", description: "Old" })];
      },
      getCodexHome: async () => "/codex",
      now: () => Date.parse("2026-12-24T01:00:00.000Z"),
    });
    const kept = await competing.ensureCatalog({ refresh: true });
    expect(kept.refreshed).toBe(false);
    expect(kept.configFile.catalog?.models.map((m) => m.id)).toEqual(["newer-model"]);

    // Unchanged fingerprint path returns locked updated user preferences.
    const current = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => {
        const disk = JSON.parse(await fs.readFile(configPath, "utf8"));
        await fs.writeFile(
          configPath,
          JSON.stringify({
            ...disk,
            user: { ...disk.user, disabledModels: ["newer-model"] },
          }),
        );
        return [makeModel({ id: "newer-model", description: "New" })];
      },
      getCodexHome: async () => "/codex",
      now: () => Date.parse("2026-12-24T03:00:00.000Z"),
    });
    const unchanged = await current.ensureCatalog({ refresh: false });
    expect(unchanged.configFile.user.disabledModels).toEqual(["newer-model"]);
    expect(unchanged.configFile.catalog?.tierMapping.general).toBeNull();
  });

  it("handles fix-typo tasks as cheap, scopes fallback to codexHome, retries failed LLM analysis, and rebuilds authoritative tags on reuse", async () => {
    expect(classifyTaskTier("Fix typo in README", "workspace-write").tier).toBe("cheap");
    expect(classifyTaskTier("修复拼写错误", "workspace-write").tier).toBe("cheap");
    expect(classifyTaskTier("Fix auth token bug", "workspace-write").tier).toBe("general");

    const { config, configPath } = await tempConfig({ CODEX_NERD_MODEL_CATALOG_TTL_HOURS: "0" });
    const staleCatalogTime = "2026-12-24T00:00:00.000Z";
    const zeta = makeModel({ id: "zeta-7", description: "Opaque", inputModalities: ["text"] });
    await fs.writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        user: defaultUserPreferences(),
        catalog: {
          codexHome: "/codex-a",
          fetchedAt: staleCatalogTime,
          fingerprint: "ignore",
          defaultModel: "zeta-7",
          tierMapping: { hard: "zeta-7", general: "zeta-7", cheap: "zeta-7" },
          models: [
            {
              ...analyzeModelHeuristic(zeta, staleCatalogTime),
              source: "llm",
              confidence: "high",
              capabilities: ["deep-reasoning", "vision", "auto-review"],
            },
          ],
        },
      }),
    );

    // Cross-codexHome fallback ignores /codex-a catalog when home is /codex-b.
    const offlineHomeB = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => {
        throw new Error("offline");
      },
      getCodexHome: async () => "/codex-b",
    });
    const fallback = await offlineHomeB.selectModel({ task: "do work", access: "read-only" });
    expect(fallback.id).not.toBe("zeta-7");

    // Reusing cached LLM profile under /codex-a strips invented vision/auto-review tags.
    const reuseA = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => [zeta],
      getCodexHome: async () => "/codex-a",
    });
    const reused = await reuseA.ensureCatalog({ refresh: true });
    expect(reused.configFile.catalog?.models[0]?.capabilities).toContain("high-reasoning-effort");

    // Unchanged fingerprint retries LLM analysis when a model is still confidence=low.
    await fs.writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        user: defaultUserPreferences(),
        catalog: {
          codexHome: "/codex-a",
          fetchedAt: staleCatalogTime,
          fingerprint: reused.configFile.catalog?.fingerprint ?? "",
          defaultModel: "zeta-7",
          tierMapping: { hard: "zeta-7", general: "zeta-7", cheap: "zeta-7" },
          models: [analyzeModelHeuristic(zeta, staleCatalogTime)],
        },
      }),
    );
    const analyzeModels = vi.fn(async () => ({
      "zeta-7": {
        tier: "hard" as const,
        cost: "highest" as const,
        capabilities: ["deep-reasoning"],
        bestFor: ["Hard work"],
        avoidFor: [],
      },
    }));
    const retry = new ModelCatalogManager({
      config,
      logger: silentLogger,
      fetchModels: async () => [zeta],
      analyzeModels,
      getCodexHome: async () => "/codex-a",
    });
    await retry.ensureCatalog({ refresh: false });
    expect(analyzeModels).toHaveBeenCalledTimes(1);
  });

  it("preserves symlink target and 0600 permissions, and aligns list_models default_model with selection", async () => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nerd-symlink-")));
    dirs.push(dir);
    const realFile = path.join(dir, "real-models.json");
    const linkFile = path.join(dir, "models.json");
    await fs.writeFile(
      realFile,
      JSON.stringify({
        version: 1,
        user: { ...defaultUserPreferences(), mode: "auto", defaultModel: "model-user" },
        catalog: null,
      }),
      { mode: 0o600 },
    );
    await fs.symlink(realFile, linkFile);

    const cfg = loadConfig({
      CODEX_NERD_MODEL_CONFIG: linkFile,
      CODEX_NERD_REQUIRE_GIT: "0",
    });
    const manager = new ModelCatalogManager({
      config: cfg,
      logger: silentLogger,
      fetchModels: async () => [
        makeModel({ id: "model-general", description: "Everyday coding", isDefault: true }),
        makeModel({ id: "model-user", description: "User preference" }),
      ],
      getCodexHome: async () => "/codex",
    });

    const pub = await manager.getPublicCatalog({ refresh: true });
    expect((await fs.lstat(linkFile)).isSymbolicLink()).toBe(true);
    expect((await fs.stat(realFile)).mode & 0o777).toBe(0o600);
    // In auto mode with no env default, general tier wins in both list_models and selectModel.
    const selected = await manager.selectModel({ task: "write tests", access: "workspace-write" });
    expect(pub.default_model).toBe(selected.id);
  });
});

describe("selectModelFromState precedence", () => {
  const catalog = {
    codexHome: "/codex",
    fetchedAt: "2026-12-24T00:00:00.000Z",
    fingerprint: "abc",
    defaultModel: "codex-mid",
    tierMapping: { hard: "codex-ultra", general: "codex-mid", cheap: "codex-mini" },
    models: [
      analyzeModelHeuristic(
        makeModel({ id: "codex-ultra", displayName: "Codex Ultra", description: "Flagship" }),
        "2026-12-24T00:00:00.000Z",
      ),
      analyzeModelHeuristic(
        makeModel({
          id: "codex-mid",
          displayName: "Codex Mid",
          description: "Balanced",
          isDefault: true,
        }),
        "2026-12-24T00:00:00.000Z",
      ),
      analyzeModelHeuristic(
        makeModel({ id: "codex-mini", displayName: "Codex Mini", description: "Lightweight" }),
        "2026-12-24T00:00:00.000Z",
      ),
    ],
  };

  it("enforces explicit > legacy alias mapping > fixed > env default > auto", () => {
    const baseUser = defaultUserPreferences();

    // Explicit model ID wins even in fixed mode
    const fixedUser = { ...baseUser, mode: "fixed" as const, defaultModel: "codex-mid" };
    expect(
      selectModelFromState({
        requestedModel: "codex-ultra",
        task: "rename foo",
        access: "workspace-write",
        config: { defaultModel: "env-model", defaultModelExplicit: true },
        user: fixedUser,
        catalog,
      }),
    ).toMatchObject({ id: "codex-ultra", source: "explicit" });

    // Legacy aliases map to live tiers when curated IDs are absent
    expect(
      selectModelFromState({
        requestedModel: "astra",
        task: "anything",
        access: "read-only",
        config: { defaultModel: "gpt-6.2-sol", defaultModelExplicit: false },
        user: baseUser,
        catalog,
      }),
    ).toMatchObject({ id: "codex-ultra", tier: "hard", source: "alias" });

    // Fixed mode beats env default and auto
    expect(
      selectModelFromState({
        requestedModel: undefined,
        task: "fix deadlock",
        access: "workspace-write",
        config: { defaultModel: "env-model", defaultModelExplicit: true },
        user: fixedUser,
        catalog,
      }),
    ).toMatchObject({ id: "codex-mid", source: "user_fixed" });

    // Explicit env default beats auto when model is omitted, but explicit "auto" overrides it
    expect(
      selectModelFromState({
        requestedModel: undefined,
        task: "rename foo",
        access: "workspace-write",
        config: { defaultModel: "env-model", defaultModelExplicit: true },
        user: baseUser,
        catalog,
      }),
    ).toMatchObject({ id: "env-model", source: "env_default" });

    expect(
      selectModelFromState({
        requestedModel: "auto",
        task: "rename foo",
        access: "workspace-write",
        config: { defaultModel: "env-model", defaultModelExplicit: true },
        user: baseUser,
        catalog,
      }),
    ).toMatchObject({ id: "codex-mini", tier: "cheap", source: "auto" });

    // Disabled model explicitly requested emits warning
    const disabledUser = { ...baseUser, disabledModels: ["codex-ultra"] };
    expect(
      selectModelFromState({
        requestedModel: "codex-ultra",
        task: "test",
        access: "read-only",
        config: { defaultModel: "gpt-6.2-sol", defaultModelExplicit: false },
        user: disabledUser,
        catalog,
      }).warning,
    ).toContain("disabled");
    expect(buildTierMapping(catalog.models, disabledUser).hard).toBe("codex-mid");
  });
});
