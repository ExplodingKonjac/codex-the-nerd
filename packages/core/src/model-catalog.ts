import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { NerdConfig } from "./config";
import { NerdError } from "./errors";
import type { Logger } from "./logger";
import {
  DEFAULT_MODEL_ID,
  MODEL_ROUTING,
  type ModelTier,
  routingForModelId,
} from "./model-routing";
import type { Model } from "./protocol";

export type ModelCost = "highest" | "economical" | "cheapest";
export type AnalysisConfidence = "high" | "medium" | "low";
export type AnalysisSource = "curated" | "heuristic" | "llm";

export interface UserModelOverride {
  tier?: ModelTier;
  cost?: ModelCost;
  bestFor?: string[];
  avoidFor?: string[];
  notes?: string;
}

export interface UserModelPreferences {
  mode: "auto" | "fixed";
  defaultModel: string | null;
  tierOverrides: Partial<Record<ModelTier, string>>;
  disabledModels: string[];
  modelOverrides: Record<string, UserModelOverride>;
  llmAnalysis: boolean;
}

export interface AnalyzedModel {
  id: string;
  displayName: string;
  description: string;
  isDefault: boolean;
  tier: ModelTier;
  cost: ModelCost;
  capabilities: string[];
  bestFor: string[];
  avoidFor: string[];
  reasoningEfforts: string[];
  defaultReasoningEffort: string | null;
  inputModalities: string[];
  specialty: string | null;
  multiAgentVersion?: string | null;
  confidence: AnalysisConfidence;
  source: AnalysisSource;
  analyzedAt: string;
}

export interface PersistedModelCatalog {
  codexHome: string;
  fetchedAt: string;
  fingerprint: string;
  defaultModel: string | null;
  tierMapping: Record<ModelTier, string | null>;
  models: AnalyzedModel[];
}

export interface ModelConfigFile {
  version: 1;
  user: UserModelPreferences;
  catalog: PersistedModelCatalog | null;
}

export interface LlmModelAnalysis {
  tier: ModelTier;
  cost: ModelCost;
  capabilities: string[];
  bestFor: string[];
  avoidFor: string[];
}

export interface ModelSelectionResult {
  id: string;
  tier: ModelTier | null;
  reason: string;
  source: "explicit" | "alias" | "user_fixed" | "env_default" | "auto" | "fallback";
  warning?: string;
}

export interface PublicModelCatalog {
  config_path: string;
  mode: "auto" | "fixed";
  default_model: string | null;
  tier_mapping: Record<ModelTier, string | null>;
  fetched_at: string | null;
  refreshed: boolean;
  warning?: string;
  models: Array<{
    id: string;
    display_name: string;
    description: string;
    is_default: boolean;
    disabled: boolean;
    tier: ModelTier;
    cost: ModelCost;
    capabilities: string[];
    best_for: string[];
    avoid_for: string[];
    reasoning_efforts: string[];
    input_modalities: string[];
    confidence: AnalysisConfidence;
    source: AnalysisSource;
  }>;
}

const VALID_TIERS = new Set<ModelTier>(["hard", "general", "cheap"]);
const VALID_COSTS = new Set<ModelCost>(["highest", "economical", "cheapest"]);
const VALID_CONFIDENCES = new Set<AnalysisConfidence>(["high", "medium", "low"]);
const VALID_SOURCES = new Set<AnalysisSource>(["curated", "heuristic", "llm"]);
const AUTHORITATIVE_CAPABILITIES = new Set([
  "vision",
  "multi-agent",
  "high-reasoning-effort",
  "routing-group",
  "auto-review",
]);
const LOCK_RETRY_MS = 25;
const LOCK_TIMEOUT_MS = 2_000;
const LOCK_STALE_MS = 30_000;
const LEGACY_ALIAS_TO_TIER: Record<string, ModelTier> = {
  astra: "hard",
  sol: "general",
  terra: "cheap",
};

const CHEAP_ID_RE = /(?:^|[-_.\s/])(terra|mini|nano|lite|micro|flash|small|fast)(?:$|[-_.\s])/i;
const CHEAP_TEXT_RE =
  /terra|\bmini\b|\bnano\b|\blite\b|\bmicro\b|\bflash\b|\bsmall\b|lightweight|cheapest|simple|mechanical/i;
const HARD_ID_RE = /(?:^|[-_.\s/])(astra|pro|ultra|max|opus|o1|o3)(?:$|[-_.\s])/i;
const HARD_TEXT_RE =
  /astra|\bpro\b|\bultra\b|\bmax\b|\bopus\b|\bo1\b|\bo3\b|most capable|complex coding|hardest|flagship|frontier|deep reasoning/i;
const GENERAL_TEXT_RE = /\bsol\b|go-to|everyday|general|balanced|standard|codex/i;
const ROUTING_GROUP_RE = /routing group/i;
const AUTO_REVIEW_RE = /auto[-_\s]review/i;

function unprefixedModelId(id: string): string {
  const slash = id.lastIndexOf("/");
  return slash >= 0 ? id.slice(slash + 1) : id;
}

const HARD_TASK_RE =
  /\b(concurrency|concurrent|race condition|deadlock|lock-free|atomics?|memory leak|use-after-free|security audit|vulnerabilit(?:y|ies)|cve|cryptograph(?:y|ic)|exploit|subtle algorithm|complex algorithm|graph algorithm|dynamic programming|proof|complexity analysis|distributed consensus|raft|paxos|cross-cutting refactor|deep refactor|architecture overhaul|sol failed|previous attempt failed|hardest|deep dive)\b|并发|竞态|死锁|安全审计|漏洞|加密|复杂算法|证明|内存泄漏|分布式一致性|深度重构|架构重构|重试失败|难题/i;

const CHEAP_TASK_RE =
  /\b(rename|reformat|format|lint|prettier|biome|typo|boilerplate|scaffold(?:ing)?|stub|simple lookup|list files|count lines|trivial edit|trivial change|update comment|fix typo)\b|重命名|格式化|拼写错误|样板代码|脚手架|简单查找|列出文件|统计行数|微调/i;

const NON_CHEAP_TASK_RE =
  /\b(review|debug|bug|fix|implement|refactor|design|architect|investigate|analyze|audit|security|test suite|verify|root cause|migration|optimize|performance)\b|审查|调试|修复|实现|重构|设计|架构|排查|分析|审计|安全|验证|根因|迁移|优化|性能/i;

export function defaultUserPreferences(): UserModelPreferences {
  return {
    mode: "auto",
    defaultModel: null,
    tierOverrides: {},
    disabledModels: [],
    modelOverrides: {},
    llmAnalysis: true,
  };
}

function normalizedReasoningEfforts(model: Model): string[] {
  return [
    ...new Set((model.supportedReasoningEfforts ?? []).map((entry) => entry.reasoningEffort)),
  ];
}

function normalizedModalities(model: Model): string[] {
  return [...new Set(model.inputModalities ?? [])];
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

export function computeCatalogFingerprint(models: Model[]): string {
  const canonical = models
    .filter((model) => !model.hidden)
    .map((model) => ({
      id: model.id,
      displayName: model.displayName,
      description: model.description,
      modelSpecialty: model.modelSpecialty ?? null,
      isDefault: Boolean(model.isDefault),
      upgrade: model.upgrade ?? null,
      multiAgentVersion: model.multiAgentVersion ?? null,
      defaultReasoningEffort: model.defaultReasoningEffort ?? null,
      reasoningEfforts: uniqueSorted(normalizedReasoningEfforts(model)),
      inputModalities: uniqueSorted(normalizedModalities(model)),
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function extractCapabilities(model: Model, text: string, efforts: string[]): string[] {
  const caps = new Set<string>();
  const modalities = normalizedModalities(model);
  if (modalities.includes("image")) caps.add("vision");
  if (model.multiAgentVersion) caps.add("multi-agent");
  if (efforts.includes("high") || efforts.includes("xhigh")) caps.add("high-reasoning-effort");
  if (
    model.id.startsWith("group/") ||
    model.id.startsWith("auto/") ||
    ROUTING_GROUP_RE.test(model.displayName) ||
    ROUTING_GROUP_RE.test(model.description)
  ) {
    caps.add("routing-group");
  }
  if (AUTO_REVIEW_RE.test(model.id) || AUTO_REVIEW_RE.test(model.displayName)) {
    caps.add("auto-review");
  }
  if (/coding|code|software|developer|refactor|debug/i.test(text)) caps.add("coding");
  if (/reasoning|complex|hardest|deep|frontier|flagship|capable/i.test(text)) {
    caps.add("deep-reasoning");
  }
  if (/\bfast\b|quick|efficient|lightweight|low-latency|speed/i.test(text)) caps.add("fast");
  if (/computer use|visual understanding|vision|image/i.test(text)) caps.add("computer-use");
  if (caps.size === 0) caps.add("general");
  return [...caps];
}

function defaultGuidanceForTier(tier: ModelTier): { bestFor: string[]; avoidFor: string[] } {
  switch (tier) {
    case "hard":
      return {
        bestFor: [
          "Subtle algorithms and formal reasoning",
          "Concurrency, race conditions, and deep refactors",
          "Security-sensitive reviews and escalated tasks",
        ],
        avoidFor: ["Routine boilerplate, renames, or simple lookups (too expensive)"],
      };
    case "cheap":
      return {
        bestFor: [
          "Simple lookups, renames, formatting, and typos",
          "Boilerplate and straightforward test scaffolding",
          "Mechanical low-judgment edits",
        ],
        avoidFor: ["Architecture decisions, debugging, or security/code reviews"],
      };
    case "general":
      return {
        bestFor: [
          "Codebase search and technical research",
          "Implementation from a clear plan",
          "Debugging, code review, tests, and verification",
        ],
        avoidFor: ["Escalated hard problems where a general model has already struggled"],
      };
  }
}

export function analyzeModelHeuristic(model: Model, nowIso: string): AnalyzedModel {
  const efforts = normalizedReasoningEfforts(model);
  const modalities = normalizedModalities(model);
  const specialty = model.modelSpecialty ?? null;
  const combined = `${model.id} ${model.displayName} ${model.description} ${specialty ?? ""}`;
  const capabilities = extractCapabilities(model, combined, efforts);

  const curated = routingForModelId(model.id) ?? routingForModelId(unprefixedModelId(model.id));
  if (curated) {
    const guidance = defaultGuidanceForTier(curated.tier);
    return {
      id: model.id,
      displayName: model.displayName,
      description: model.description,
      isDefault: Boolean(model.isDefault),
      tier: curated.tier,
      cost: curated.cost,
      capabilities,
      bestFor: [curated.when],
      avoidFor: guidance.avoidFor,
      reasoningEfforts: efforts,
      defaultReasoningEffort: model.defaultReasoningEffort ?? null,
      inputModalities: modalities,
      specialty,
      multiAgentVersion: model.multiAgentVersion ?? null,
      confidence: "high",
      source: "curated",
      analyzedAt: nowIso,
    };
  }

  let tier: ModelTier = "general";
  let cost: ModelCost = "economical";
  let confidence: AnalysisConfidence = "low";

  const cheapId = CHEAP_ID_RE.test(model.id) || CHEAP_ID_RE.test(model.displayName);
  const cheapText = CHEAP_TEXT_RE.test(combined);
  const hardId = HARD_ID_RE.test(model.id) || HARD_ID_RE.test(model.displayName);
  const hardText = HARD_TEXT_RE.test(combined);
  const generalText = GENERAL_TEXT_RE.test(combined);

  if (cheapId || cheapText) {
    tier = "cheap";
    cost = "cheapest";
    confidence = cheapId ? "high" : "medium";
  } else if (hardId || hardText) {
    tier = "hard";
    cost = "highest";
    confidence = hardId ? "high" : "medium";
  } else if (model.isDefault || generalText) {
    tier = "general";
    cost = "economical";
    confidence = model.isDefault ? "high" : "medium";
  }

  const guidance = defaultGuidanceForTier(tier);
  return {
    id: model.id,
    displayName: model.displayName,
    description: model.description,
    isDefault: Boolean(model.isDefault),
    tier,
    cost,
    capabilities,
    bestFor: guidance.bestFor,
    avoidFor: guidance.avoidFor,
    reasoningEfforts: efforts,
    defaultReasoningEffort: model.defaultReasoningEffort ?? null,
    inputModalities: modalities,
    specialty,
    multiAgentVersion: model.multiAgentVersion ?? null,
    confidence,
    source: "heuristic",
    analyzedAt: nowIso,
  };
}

export function applyUserOverrides(
  model: AnalyzedModel,
  user: UserModelPreferences,
): AnalyzedModel {
  const override = user.modelOverrides[model.id];
  if (!override) return model;
  return {
    ...model,
    ...(override.tier && VALID_TIERS.has(override.tier) ? { tier: override.tier } : {}),
    ...(override.cost && VALID_COSTS.has(override.cost) ? { cost: override.cost } : {}),
    ...(override.bestFor ? { bestFor: override.bestFor } : {}),
    ...(override.avoidFor ? { avoidFor: override.avoidFor } : {}),
  };
}

function confidenceScore(confidence: AnalysisConfidence): number {
  if (confidence === "high") return 3;
  if (confidence === "medium") return 2;
  return 1;
}

function pickBestCandidate(models: AnalyzedModel[], tier: ModelTier): AnalyzedModel | null {
  if (models.length === 0) return null;
  const sorted = [...models].sort((left, right) => {
    const leftReview = left.capabilities.includes("auto-review") ? 1 : 0;
    const rightReview = right.capabilities.includes("auto-review") ? 1 : 0;
    if (leftReview !== rightReview) return leftReview - rightReview;
    if (tier !== "general") {
      const leftGroup = left.capabilities.includes("routing-group") ? 1 : 0;
      const rightGroup = right.capabilities.includes("routing-group") ? 1 : 0;
      if (leftGroup !== rightGroup) return leftGroup - rightGroup;
    }
    if (tier === "general" && left.isDefault !== right.isDefault) {
      return left.isDefault ? -1 : 1;
    }
    const leftCurated = left.source === "curated" ? 1 : 0;
    const rightCurated = right.source === "curated" ? 1 : 0;
    if (leftCurated !== rightCurated) return rightCurated - leftCurated;
    const confDiff = confidenceScore(right.confidence) - confidenceScore(left.confidence);
    if (confDiff !== 0) return confDiff;
    if (tier === "hard") {
      const effortDiff = right.reasoningEfforts.length - left.reasoningEfforts.length;
      if (effortDiff !== 0) return effortDiff;
    }
    if (tier === "cheap") {
      const leftFast = left.capabilities.includes("fast") ? 1 : 0;
      const rightFast = right.capabilities.includes("fast") ? 1 : 0;
      if (leftFast !== rightFast) return rightFast - leftFast;
    }
    return left.id.localeCompare(right.id);
  });
  return sorted[0] ?? null;
}

export function buildTierMapping(
  models: AnalyzedModel[],
  user: UserModelPreferences,
): Record<ModelTier, string | null> {
  const disabled = new Set(user.disabledModels);
  const enabled = models
    .filter((model) => !disabled.has(model.id))
    .map((model) => applyUserOverrides(model, user));

  const pick = (tier: ModelTier): string | null => {
    const rawOverride = user.tierOverrides[tier]?.trim();
    if (rawOverride) {
      const override = canonicalizeConfiguredAlias(
        rawOverride,
        new Set(models.map((model) => model.id)),
        null,
      );
      if (override && !disabled.has(override)) return override;
    }
    const exact = pickBestCandidate(
      enabled.filter((model) => model.tier === tier),
      tier,
    );
    return exact?.id ?? null;
  };

  let general = pick("general");
  if (!general) {
    const fallback = enabled.find((model) => model.isDefault) ?? enabled[0] ?? null;
    general = fallback?.id ?? null;
  }
  const hard = pick("hard") ?? general;
  const cheap = pick("cheap") ?? general;

  return { hard, general, cheap };
}

export function classifyTaskTier(
  task: string,
  _access: "read-only" | "workspace-write",
): { tier: ModelTier; reason: string } {
  const text = task.trim();
  const hardMatch = HARD_TASK_RE.exec(text);
  if (hardMatch) {
    return {
      tier: "hard",
      reason: `Task matches high-complexity signal (${hardMatch[0].toLowerCase()}).`,
    };
  }
  const cheapMatch = CHEAP_TASK_RE.exec(text);
  const textWithoutTypoFix = text
    .replace(/\bfix(?:ing)?\s+typos?\b/gi, "")
    .replace(/修复拼写(?:错误)?/g, "");
  if (text.length < 300 && cheapMatch && !NON_CHEAP_TASK_RE.test(textWithoutTypoFix)) {
    return {
      tier: "cheap",
      reason: `Short mechanical task matching "${cheapMatch[0].toLowerCase()}".`,
    };
  }
  return {
    tier: "general",
    reason: "General engineering work best balanced by the general tier.",
  };
}

function staticModelForTier(tier: ModelTier): string {
  return MODEL_ROUTING.find((entry) => entry.tier === tier)?.id ?? DEFAULT_MODEL_ID;
}

function pickEligible(
  candidates: Array<string | null | undefined>,
  disabled: Set<string>,
): string | null {
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value && !disabled.has(value)) return value;
  }
  return null;
}

function isExplicitExactModel(requestedModel?: string): boolean {
  const raw = requestedModel?.trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (lower === "auto") return false;
  if (VALID_TIERS.has(lower as ModelTier)) return false;
  if (Object.hasOwn(LEGACY_ALIAS_TO_TIER, lower)) return false;
  return true;
}

function canonicalizeConfiguredAlias(
  value: string | null | undefined,
  catalogIds: Set<string> | null,
  tierMapping: Record<ModelTier, string | null> | null,
): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  if (catalogIds?.has(trimmed)) return trimmed;
  const lower = trimmed.toLowerCase();
  if (VALID_TIERS.has(lower as ModelTier)) {
    const tier = lower as ModelTier;
    return tierMapping?.[tier] ?? staticModelForTier(tier);
  }
  if (Object.hasOwn(LEGACY_ALIAS_TO_TIER, lower)) {
    const legacyTier = LEGACY_ALIAS_TO_TIER[lower] as ModelTier;
    const curated = MODEL_ROUTING.find((entry) => entry.alias === lower);
    if (curated && (!catalogIds || catalogIds.has(curated.id))) {
      return curated.id;
    }
    return tierMapping?.[legacyTier] ?? curated?.id ?? trimmed;
  }
  return trimmed;
}

function noEligibleModelsError(): NerdError {
  return new NerdError(
    "invalid_input",
    "All available models are disabled in user model preferences. Enable a model in models.json or pass an explicit model ID.",
  );
}

export function selectModelFromState(options: {
  requestedModel?: string;
  task: string;
  access: "read-only" | "workspace-write";
  config: Pick<NerdConfig, "defaultModel" | "defaultModelExplicit">;
  user: UserModelPreferences;
  catalog: PersistedModelCatalog | null;
}): ModelSelectionResult {
  const { task, access, config, user, catalog } = options;
  const raw = options.requestedModel?.trim();
  const disabled = new Set(user.disabledModels);
  const catalogIds = catalog ? new Set(catalog.models.map((model) => model.id)) : null;
  const enabledCatalogIds = catalog
    ? catalog.models.filter((model) => !disabled.has(model.id)).map((model) => model.id)
    : [];
  const staticIds = MODEL_ROUTING.map((entry) => entry.id);
  const fallbackPool = catalog ? enabledCatalogIds : staticIds;

  const tierMapping: Record<ModelTier, string | null> = catalog
    ? buildTierMapping(catalog.models, user)
    : {
        hard: pickEligible(
          [
            canonicalizeConfiguredAlias(user.tierOverrides.hard, catalogIds, null),
            staticModelForTier("hard"),
          ],
          disabled,
        ),
        general: pickEligible(
          [
            canonicalizeConfiguredAlias(user.tierOverrides.general, catalogIds, null),
            staticModelForTier("general"),
          ],
          disabled,
        ),
        cheap: pickEligible(
          [
            canonicalizeConfiguredAlias(user.tierOverrides.cheap, catalogIds, null),
            staticModelForTier("cheap"),
          ],
          disabled,
        ),
      };

  const isAutoRequest = !raw || raw.toLowerCase() === "auto";

  const effectiveTierFor = (modelId: string): ModelTier | null => {
    const entry = catalog?.models.find((model) => model.id === modelId);
    return entry ? applyUserOverrides(entry, user).tier : null;
  };

  // 1. Explicit model or alias override always takes precedence.
  if (!isAutoRequest && raw) {
    const lower = raw.toLowerCase();
    if (!catalogIds?.has(raw) && VALID_TIERS.has(lower as ModelTier)) {
      const tier = lower as ModelTier;
      const resolvedId = pickEligible([tierMapping[tier], ...fallbackPool], disabled);
      if (!resolvedId) throw noEligibleModelsError();
      return {
        id: resolvedId,
        tier,
        source: tierMapping[tier] ? "alias" : "fallback",
        reason: `Explicit tier alias "${tier}" resolved to ${resolvedId}.`,
      };
    }

    const legacyTier =
      !catalogIds?.has(raw) && Object.hasOwn(LEGACY_ALIAS_TO_TIER, lower)
        ? LEGACY_ALIAS_TO_TIER[lower]
        : undefined;
    if (legacyTier) {
      const curated = MODEL_ROUTING.find((entry) => entry.alias === lower);
      const curatedAvailable =
        curated && !disabled.has(curated.id) && (!catalogIds || catalogIds.has(curated.id));
      const resolvedId = curatedAvailable
        ? curated.id
        : pickEligible([tierMapping[legacyTier], ...fallbackPool], disabled);
      if (!resolvedId) throw noEligibleModelsError();
      return {
        id: resolvedId,
        tier: legacyTier,
        source: curatedAvailable || tierMapping[legacyTier] ? "alias" : "fallback",
        reason: curatedAvailable
          ? `Legacy alias "${lower}" resolved to curated model ${resolvedId}.`
          : `Legacy alias "${lower}" mapped to live ${legacyTier} tier model ${resolvedId}.`,
      };
    }

    let warning: string | undefined;
    if (disabled.has(raw)) {
      warning = `Model "${raw}" is disabled in user model preferences, but passed through because it was explicitly requested.`;
    } else if (catalogIds && !catalogIds.has(raw)) {
      warning = `Model "${raw}" was not found in the cached Codex catalog. Passing it to Codex unchanged.`;
    }
    return {
      id: raw,
      tier: effectiveTierFor(raw),
      source: "explicit",
      reason: `Explicit model "${raw}" requested by caller.`,
      ...(warning ? { warning } : {}),
    };
  }

  const warnings: string[] = [];
  const canonicalUserDefault = canonicalizeConfiguredAlias(
    user.defaultModel,
    catalogIds,
    tierMapping,
  );
  const canonicalEnvDefault = config.defaultModelExplicit
    ? canonicalizeConfiguredAlias(config.defaultModel, catalogIds, tierMapping)
    : null;

  // 2. User fixed mode disables automatic selection.
  if (user.mode === "fixed") {
    if (canonicalUserDefault && disabled.has(canonicalUserDefault)) {
      warnings.push(
        `Configured fixed defaultModel "${user.defaultModel?.trim()}" is disabled; falling back to an eligible model.`,
      );
    }
    const fixedId = pickEligible(
      [
        canonicalUserDefault,
        canonicalEnvDefault,
        catalog?.defaultModel,
        tierMapping.general,
        catalog ? null : DEFAULT_MODEL_ID,
        ...fallbackPool,
      ],
      disabled,
    );
    if (!fixedId) throw noEligibleModelsError();
    return {
      id: fixedId,
      tier: effectiveTierFor(fixedId),
      source: "user_fixed",
      reason: `User model mode is "fixed" (selected ${fixedId}).`,
      ...(warnings.length ? { warning: warnings.join(" ") } : {}),
    };
  }

  // 3. Explicit CODEX_NERD_DEFAULT_MODEL wins when caller omits `model` (not explicit "auto").
  if (!raw && config.defaultModelExplicit && canonicalEnvDefault) {
    if (!disabled.has(canonicalEnvDefault)) {
      return {
        id: canonicalEnvDefault,
        tier: effectiveTierFor(canonicalEnvDefault),
        source: "env_default",
        reason: `CODEX_NERD_DEFAULT_MODEL is set to ${config.defaultModel}.`,
      };
    }
    warnings.push(
      `CODEX_NERD_DEFAULT_MODEL "${config.defaultModel}" is disabled; falling back to auto-selection.`,
    );
  }

  // 4. Automatic task-based selection from the analyzed catalog.
  const classification = classifyTaskTier(task, access);
  const selected = pickEligible(
    [
      tierMapping[classification.tier],
      canonicalUserDefault,
      catalog?.defaultModel,
      catalog ? null : DEFAULT_MODEL_ID,
      ...fallbackPool,
    ],
    disabled,
  );
  if (!selected) throw noEligibleModelsError();
  const source: ModelSelectionResult["source"] = tierMapping[classification.tier]
    ? "auto"
    : "fallback";
  return {
    id: selected,
    tier: classification.tier,
    source,
    reason: classification.reason,
    ...(warnings.length ? { warning: warnings.join(" ") } : {}),
  };
}

function sameModelMetadata(existing: AnalyzedModel, model: Model): boolean {
  return (
    existing.displayName === model.displayName &&
    existing.description === model.description &&
    existing.specialty === (model.modelSpecialty ?? null) &&
    existing.defaultReasoningEffort === (model.defaultReasoningEffort ?? null) &&
    (existing.multiAgentVersion ?? null) === (model.multiAgentVersion ?? null) &&
    JSON.stringify(uniqueSorted(existing.reasoningEfforts)) ===
      JSON.stringify(uniqueSorted(normalizedReasoningEfforts(model))) &&
    JSON.stringify(uniqueSorted(existing.inputModalities)) ===
      JSON.stringify(uniqueSorted(normalizedModalities(model)))
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUserPreferences(raw: unknown): UserModelPreferences {
  const defaults = defaultUserPreferences();
  if (!isPlainObject(raw)) return defaults;

  const mode = raw.mode === "fixed" ? "fixed" : "auto";
  const defaultModel =
    typeof raw.defaultModel === "string" && raw.defaultModel.trim()
      ? raw.defaultModel.trim()
      : null;

  const tierOverrides: Partial<Record<ModelTier, string>> = {};
  if (isPlainObject(raw.tierOverrides)) {
    for (const tier of VALID_TIERS) {
      const value = raw.tierOverrides[tier];
      if (typeof value === "string" && value.trim()) {
        tierOverrides[tier] = value.trim();
      }
    }
  }

  const disabledModels = Array.isArray(raw.disabledModels)
    ? raw.disabledModels.filter((entry): entry is string => typeof entry === "string")
    : [];

  const modelOverrides: Record<string, UserModelOverride> = {};
  if (isPlainObject(raw.modelOverrides)) {
    for (const [modelId, value] of Object.entries(raw.modelOverrides)) {
      if (!isPlainObject(value)) continue;
      const entry: UserModelOverride = {};
      if (typeof value.tier === "string" && VALID_TIERS.has(value.tier as ModelTier)) {
        entry.tier = value.tier as ModelTier;
      }
      if (typeof value.cost === "string" && VALID_COSTS.has(value.cost as ModelCost)) {
        entry.cost = value.cost as ModelCost;
      }
      if (Array.isArray(value.bestFor)) {
        entry.bestFor = value.bestFor.filter((item): item is string => typeof item === "string");
      }
      if (Array.isArray(value.avoidFor)) {
        entry.avoidFor = value.avoidFor.filter((item): item is string => typeof item === "string");
      }
      if (typeof value.notes === "string") {
        entry.notes = value.notes;
      }
      modelOverrides[modelId] = entry;
    }
  }

  const llmAnalysis = typeof raw.llmAnalysis === "boolean" ? raw.llmAnalysis : true;
  return {
    mode,
    defaultModel,
    tierOverrides,
    disabledModels,
    modelOverrides,
    llmAnalysis,
  };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function parseAnalyzedModel(raw: unknown): AnalyzedModel | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.id !== "string" ||
    !raw.id.trim() ||
    typeof raw.displayName !== "string" ||
    typeof raw.description !== "string" ||
    typeof raw.isDefault !== "boolean" ||
    typeof raw.tier !== "string" ||
    !VALID_TIERS.has(raw.tier as ModelTier) ||
    typeof raw.cost !== "string" ||
    !VALID_COSTS.has(raw.cost as ModelCost) ||
    typeof raw.confidence !== "string" ||
    !VALID_CONFIDENCES.has(raw.confidence as AnalysisConfidence) ||
    typeof raw.source !== "string" ||
    !VALID_SOURCES.has(raw.source as AnalysisSource) ||
    typeof raw.analyzedAt !== "string" ||
    !isStringArray(raw.capabilities) ||
    !isStringArray(raw.bestFor) ||
    !isStringArray(raw.avoidFor) ||
    !isStringArray(raw.reasoningEfforts) ||
    !isStringArray(raw.inputModalities)
  ) {
    return null;
  }
  return {
    id: raw.id,
    displayName: raw.displayName,
    description: raw.description,
    isDefault: raw.isDefault,
    tier: raw.tier as ModelTier,
    cost: raw.cost as ModelCost,
    capabilities: raw.capabilities,
    bestFor: raw.bestFor,
    avoidFor: raw.avoidFor,
    reasoningEfforts: raw.reasoningEfforts,
    defaultReasoningEffort:
      typeof raw.defaultReasoningEffort === "string" ? raw.defaultReasoningEffort : null,
    inputModalities: raw.inputModalities,
    specialty: typeof raw.specialty === "string" ? raw.specialty : null,
    multiAgentVersion: typeof raw.multiAgentVersion === "string" ? raw.multiAgentVersion : null,
    confidence: raw.confidence as AnalysisConfidence,
    source: raw.source as AnalysisSource,
    analyzedAt: raw.analyzedAt,
  };
}

function validateUserPreferences(raw: Record<string, unknown>): string | null {
  if ("mode" in raw && raw.mode !== "auto" && raw.mode !== "fixed") {
    return "Invalid 'user.mode' in models.json (expected 'auto' or 'fixed'); leaving file untouched.";
  }
  if ("defaultModel" in raw && raw.defaultModel !== null && typeof raw.defaultModel !== "string") {
    return "Invalid 'user.defaultModel' in models.json (expected string or null); leaving file untouched.";
  }
  if ("tierOverrides" in raw) {
    if (!isPlainObject(raw.tierOverrides)) {
      return "Invalid 'user.tierOverrides' in models.json (expected object); leaving file untouched.";
    }
    for (const tier of VALID_TIERS) {
      if (tier in raw.tierOverrides && typeof raw.tierOverrides[tier] !== "string") {
        return `Invalid 'user.tierOverrides.${tier}' in models.json (expected string); leaving file untouched.`;
      }
    }
  }
  if ("disabledModels" in raw && !isStringArray(raw.disabledModels)) {
    return "Invalid 'user.disabledModels' in models.json (expected string array); leaving file untouched.";
  }
  if ("modelOverrides" in raw) {
    if (!isPlainObject(raw.modelOverrides)) {
      return "Invalid 'user.modelOverrides' in models.json (expected object); leaving file untouched.";
    }
    for (const [modelId, override] of Object.entries(raw.modelOverrides)) {
      if (!isPlainObject(override)) {
        return `Invalid 'user.modelOverrides.${modelId}' in models.json (expected object); leaving file untouched.`;
      }
      if (
        "tier" in override &&
        (typeof override.tier !== "string" || !VALID_TIERS.has(override.tier as ModelTier))
      ) {
        return `Invalid 'user.modelOverrides.${modelId}.tier' in models.json; leaving file untouched.`;
      }
      if (
        "cost" in override &&
        (typeof override.cost !== "string" || !VALID_COSTS.has(override.cost as ModelCost))
      ) {
        return `Invalid 'user.modelOverrides.${modelId}.cost' in models.json; leaving file untouched.`;
      }
      if ("bestFor" in override && !isStringArray(override.bestFor)) {
        return `Invalid 'user.modelOverrides.${modelId}.bestFor' in models.json; leaving file untouched.`;
      }
      if ("avoidFor" in override && !isStringArray(override.avoidFor)) {
        return `Invalid 'user.modelOverrides.${modelId}.avoidFor' in models.json; leaving file untouched.`;
      }
      if ("notes" in override && typeof override.notes !== "string") {
        return `Invalid 'user.modelOverrides.${modelId}.notes' in models.json; leaving file untouched.`;
      }
    }
  }
  if ("llmAnalysis" in raw && typeof raw.llmAnalysis !== "boolean") {
    return "Invalid 'user.llmAnalysis' in models.json (expected boolean); leaving file untouched.";
  }
  return null;
}

function parseCatalog(raw: unknown): PersistedModelCatalog | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.codexHome !== "string" ||
    typeof raw.fetchedAt !== "string" ||
    typeof raw.fingerprint !== "string" ||
    !Array.isArray(raw.models)
  ) {
    return null;
  }
  const models: AnalyzedModel[] = [];
  for (const entry of raw.models) {
    const parsed = parseAnalyzedModel(entry);
    if (!parsed) return null;
    models.push(parsed);
  }
  const rawMapping = isPlainObject(raw.tierMapping) ? raw.tierMapping : {};
  const tierMapping: Record<ModelTier, string | null> = {
    hard: typeof rawMapping.hard === "string" ? rawMapping.hard : null,
    general: typeof rawMapping.general === "string" ? rawMapping.general : null,
    cheap: typeof rawMapping.cheap === "string" ? rawMapping.cheap : null,
  };
  return {
    codexHome: raw.codexHome,
    fetchedAt: raw.fetchedAt,
    fingerprint: raw.fingerprint,
    defaultModel: typeof raw.defaultModel === "string" ? raw.defaultModel : null,
    tierMapping,
    models,
  };
}

async function withFileLock<T>(targetPath: string, fn: () => Promise<T>): Promise<T> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const lockPath = `${targetPath}.lock`;
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let handle: fs.FileHandle | null = null;
  while (!handle) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for lock ${lockPath}`);
    }
    try {
      handle = await fs.open(lockPath, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const stat = await fs.stat(lockPath).catch(() => null);
      if (stat && Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
        const tombPath = `${lockPath}.stale.${process.pid}.${randomUUID()}`;
        const renamed = await fs
          .rename(lockPath, tombPath)
          .then(() => true)
          .catch(() => false);
        if (renamed) {
          await fs.rm(tombPath, { force: true }).catch(() => undefined);
        }
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for lock ${lockPath}`);
        }
        await delay(LOCK_RETRY_MS);
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock ${lockPath}`);
      }
      await delay(LOCK_RETRY_MS);
    }
  }
  try {
    return await fn();
  } finally {
    await handle.close().catch(() => undefined);
    await fs.rm(lockPath, { force: true }).catch(() => undefined);
  }
}

export interface ModelCatalogManagerOptions {
  config: NerdConfig;
  logger: Logger;
  fetchModels: () => Promise<Model[]>;
  analyzeModels?: (
    unknowns: Model[],
    analyzerModelId: string,
  ) => Promise<Record<string, LlmModelAnalysis>>;
  getCodexHome: () => Promise<string>;
  isClosed?: () => boolean;
  now?: () => number;
}

export class ModelCatalogManager {
  private readonly config: NerdConfig;
  private readonly logger: Logger;
  private readonly fetchModels: () => Promise<Model[]>;
  private readonly analyzeModels?: (
    unknowns: Model[],
    analyzerModelId: string,
  ) => Promise<Record<string, LlmModelAnalysis>>;
  private readonly getCodexHome: () => Promise<string>;
  private readonly isClosed: () => boolean;
  private readonly now: () => number;
  private refreshGeneration = 0;
  private activeRefresh: Promise<{
    configFile: ModelConfigFile;
    refreshed: boolean;
    warning?: string;
  }> | null = null;

  constructor(options: ModelCatalogManagerOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.fetchModels = options.fetchModels;
    this.analyzeModels = options.analyzeModels;
    this.getCodexHome = options.getCodexHome;
    this.isClosed = options.isClosed ?? (() => false);
    this.now = options.now ?? (() => Date.now());
  }

  async ensureCatalog(
    options: { refresh?: boolean } = {},
  ): Promise<{ configFile: ModelConfigFile; refreshed: boolean; warning?: string }> {
    const refresh = Boolean(options.refresh);
    if (!refresh && this.activeRefresh) return this.activeRefresh;

    const generation = ++this.refreshGeneration;
    const previous = this.activeRefresh;
    const work = (async () => {
      if (refresh && previous) {
        await previous.catch(() => undefined);
      }
      return this.ensureCatalogInner(refresh, generation);
    })();
    this.activeRefresh = work;
    const clear = () => {
      if (this.activeRefresh === work) this.activeRefresh = null;
    };
    void work.then(clear, clear);
    return work;
  }

  private async ensureCatalogInner(
    refresh: boolean,
    generation: number,
  ): Promise<{ configFile: ModelConfigFile; refreshed: boolean; warning?: string }> {
    if (this.isClosed()) {
      const existing = await this.readConfigFile();
      return {
        configFile: existing.file ?? {
          version: 1,
          user: defaultUserPreferences(),
          catalog: null,
        },
        refreshed: false,
        ...(existing.warning ? { warning: existing.warning } : {}),
      };
    }

    const codexHome = await this.getCodexHome();
    const { file: existing, rawUser, malformed, warning } = await this.readConfigFile();
    const user = existing?.user ?? defaultUserPreferences();
    const existingCatalog = existing?.catalog ?? null;
    const ttlMs = this.config.modelCatalogTtlHours * 60 * 60_000;

    if (!refresh && existingCatalog && existingCatalog.codexHome === codexHome) {
      const fetchedMs = Date.parse(existingCatalog.fetchedAt);
      const isFresh =
        Number.isFinite(fetchedMs) &&
        ttlMs > 0 &&
        this.now() - fetchedMs < ttlMs &&
        existingCatalog.models.length > 0;
      if (isFresh) {
        return {
          configFile: { version: 1, user, catalog: existingCatalog },
          refreshed: false,
          ...(warning ? { warning } : {}),
        };
      }
    }

    if (this.isClosed()) {
      return {
        configFile: { version: 1, user, catalog: existingCatalog },
        refreshed: false,
        ...(warning ? { warning } : {}),
      };
    }

    const liveModels = await this.fetchModels();
    const visibleModels = liveModels.filter((model) => !model.hidden);
    const fingerprint = computeCatalogFingerprint(visibleModels);
    const nowIso = new Date(this.now()).toISOString();
    const defaultModel = visibleModels.find((model) => model.isDefault)?.id ?? null;

    const initialFetchedMs =
      existingCatalog && existingCatalog.codexHome === codexHome
        ? Date.parse(existingCatalog.fetchedAt)
        : Number.NEGATIVE_INFINITY;
    const needsLlmRetry =
      this.config.llmModelAnalysis &&
      user.llmAnalysis !== false &&
      !malformed &&
      Boolean(this.analyzeModels) &&
      Boolean(existingCatalog?.models.some((model) => model.confidence === "low"));

    if (
      !refresh &&
      !needsLlmRetry &&
      existingCatalog &&
      existingCatalog.codexHome === codexHome &&
      existingCatalog.fingerprint === fingerprint
    ) {
      let finalUser = user;
      let finalWarning = warning;
      let updatedCatalog: PersistedModelCatalog = {
        ...existingCatalog,
        fetchedAt: nowIso,
        defaultModel,
        tierMapping: buildTierMapping(existingCatalog.models, user),
      };
      if (!malformed && generation === this.refreshGeneration && !this.isClosed()) {
        await withFileLock(this.config.modelConfigPath, async () => {
          if (generation !== this.refreshGeneration || this.isClosed()) return;
          const latest = await this.readConfigFile();
          if (latest.malformed) {
            finalWarning = latest.warning ?? warning;
            return;
          }
          finalUser = latest.file?.user ?? user;
          const lockedCatalog = latest.file?.catalog ?? null;
          if (lockedCatalog && lockedCatalog.codexHome === codexHome) {
            const lockedFetchedMs = Date.parse(lockedCatalog.fetchedAt);
            if (
              Number.isFinite(lockedFetchedMs) &&
              (!Number.isFinite(initialFetchedMs) || lockedFetchedMs > initialFetchedMs)
            ) {
              updatedCatalog = lockedCatalog;
              return;
            }
          }
          updatedCatalog = {
            ...existingCatalog,
            fetchedAt: nowIso,
            defaultModel,
            tierMapping: buildTierMapping(existingCatalog.models, finalUser),
          };
          await this.writeConfigFile({
            version: 1,
            user: latest.rawUser ?? rawUser ?? defaultUserPreferences(),
            catalog: updatedCatalog,
          });
        });
      }
      return {
        configFile: { version: 1, user: finalUser, catalog: updatedCatalog },
        refreshed: false,
        ...(finalWarning ? { warning: finalWarning } : {}),
      };
    }

    const previousById = new Map(
      (existingCatalog && existingCatalog.codexHome === codexHome
        ? existingCatalog.models
        : []
      ).map((entry) => [entry.id, entry]),
    );
    const analyzed: AnalyzedModel[] = [];
    const lowConfidenceModels: Model[] = [];
    const indexById = new Map<string, number>();

    for (const model of visibleModels) {
      const entry = analyzeModelHeuristic(model, nowIso);
      if (entry.confidence === "low") {
        const previous = previousById.get(model.id);
        if (
          !refresh &&
          previous &&
          previous.source === "llm" &&
          sameModelMetadata(previous, model)
        ) {
          const authoritativeCaps = entry.capabilities.filter((cap) =>
            AUTHORITATIVE_CAPABILITIES.has(cap),
          );
          const sanitizedPreviousCaps = previous.capabilities.filter(
            (cap) => !AUTHORITATIVE_CAPABILITIES.has(cap),
          );
          analyzed.push({
            ...previous,
            isDefault: Boolean(model.isDefault),
            capabilities: [...new Set([...authoritativeCaps, ...sanitizedPreviousCaps])],
          });
          continue;
        }
        lowConfidenceModels.push(model);
      }
      indexById.set(model.id, analyzed.length);
      analyzed.push(entry);
    }

    const requestedLowIds = new Set(lowConfidenceModels.map((model) => model.id));
    const disabled = new Set(user.disabledModels);

    if (
      lowConfidenceModels.length > 0 &&
      !malformed &&
      this.config.llmModelAnalysis &&
      user.llmAnalysis !== false &&
      this.analyzeModels &&
      !this.isClosed()
    ) {
      const analyzerModel = pickEligible(
        [
          defaultModel,
          ...analyzed
            .filter((entry) => entry.confidence === "high" || entry.confidence === "medium")
            .map((entry) => entry.id),
          ...analyzed.map((entry) => entry.id),
        ],
        disabled,
      );
      if (!analyzerModel) {
        this.logger.warn("Skipping LLM model analysis because all candidate models are disabled");
      } else {
        try {
          const llmResults = await this.analyzeModels(lowConfidenceModels, analyzerModel);
          for (const [modelId, result] of Object.entries(llmResults)) {
            if (!requestedLowIds.has(modelId)) continue;
            const idx = indexById.get(modelId);
            if (idx === undefined) continue;
            const base = analyzed[idx];
            if (
              !base ||
              base.source !== "heuristic" ||
              base.confidence !== "low" ||
              !VALID_TIERS.has(result.tier) ||
              !VALID_COSTS.has(result.cost)
            ) {
              continue;
            }
            const authoritativeCaps = base.capabilities.filter((cap) =>
              AUTHORITATIVE_CAPABILITIES.has(cap),
            );
            const sanitizedLlmCaps = result.capabilities.filter(
              (cap) => !AUTHORITATIVE_CAPABILITIES.has(cap),
            );
            const mergedCaps =
              result.capabilities.length > 0
                ? [...new Set([...authoritativeCaps, ...sanitizedLlmCaps])]
                : base.capabilities;
            analyzed[idx] = {
              ...base,
              tier: result.tier,
              cost: result.cost,
              capabilities: mergedCaps,
              bestFor: result.bestFor.length > 0 ? result.bestFor : base.bestFor,
              avoidFor: result.avoidFor.length > 0 ? result.avoidFor : base.avoidFor,
              confidence: "high",
              source: "llm",
              analyzedAt: nowIso,
            };
          }
        } catch (error) {
          this.logger.warn("LLM model analysis failed; keeping heuristic profiles", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    if (generation !== this.refreshGeneration || this.isClosed()) {
      return {
        configFile: {
          version: 1,
          user,
          catalog: {
            codexHome,
            fetchedAt: nowIso,
            fingerprint,
            defaultModel,
            tierMapping: buildTierMapping(analyzed, user),
            models: analyzed,
          },
        },
        refreshed: false,
        ...(warning ? { warning } : {}),
      };
    }

    let finalUser = user;
    let finalWarning = warning;
    let didRefresh = true;
    let finalCatalog: PersistedModelCatalog = {
      codexHome,
      fetchedAt: nowIso,
      fingerprint,
      defaultModel,
      tierMapping: buildTierMapping(analyzed, user),
      models: analyzed,
    };

    if (!malformed) {
      await withFileLock(this.config.modelConfigPath, async () => {
        if (generation !== this.refreshGeneration || this.isClosed()) return;
        const latest = await this.readConfigFile();
        if (latest.malformed) {
          finalWarning = latest.warning ?? warning;
          this.logger.warn("Skipping models.json write because existing file is malformed", {
            path: this.config.modelConfigPath,
          });
          return;
        }
        finalUser = latest.file?.user ?? user;
        const lockedCatalog = latest.file?.catalog ?? null;
        if (lockedCatalog && lockedCatalog.codexHome === codexHome) {
          const lockedFetchedMs = Date.parse(lockedCatalog.fetchedAt);
          if (
            Number.isFinite(lockedFetchedMs) &&
            (!Number.isFinite(initialFetchedMs) || lockedFetchedMs > initialFetchedMs)
          ) {
            finalCatalog = lockedCatalog;
            didRefresh = false;
            return;
          }
        }
        finalCatalog = {
          codexHome,
          fetchedAt: nowIso,
          fingerprint,
          defaultModel,
          tierMapping: buildTierMapping(analyzed, finalUser),
          models: analyzed,
        };
        await this.writeConfigFile({
          version: 1,
          user: latest.rawUser ?? rawUser ?? defaultUserPreferences(),
          catalog: finalCatalog,
        });
      });
    } else {
      this.logger.warn("Skipping models.json write because existing file is malformed", {
        path: this.config.modelConfigPath,
      });
    }

    return {
      configFile: { version: 1, user: finalUser, catalog: finalCatalog },
      refreshed: didRefresh,
      ...(finalWarning ? { warning: finalWarning } : {}),
    };
  }

  async warmCatalog(): Promise<boolean> {
    if (this.isClosed()) return false;
    try {
      await this.ensureCatalog({ refresh: false });
      return true;
    } catch (error) {
      this.logger.warn("Startup model catalog warm-up failed", {
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  async selectModel(options: {
    requestedModel?: string;
    task: string;
    access: "read-only" | "workspace-write";
  }): Promise<ModelSelectionResult> {
    const codexHome = await this.getCodexHome().catch(() => null);
    const sameHomeCatalog = (
      catalog: PersistedModelCatalog | null,
    ): PersistedModelCatalog | null =>
      catalog && (!codexHome || catalog.codexHome === codexHome) ? catalog : null;

    // Fast-path: explicit exact model IDs never block on live discovery or optional LLM analysis.
    if (isExplicitExactModel(options.requestedModel)) {
      const disk = await this.readConfigFile();
      return selectModelFromState({
        requestedModel: options.requestedModel,
        task: options.task,
        access: options.access,
        config: this.config,
        user: disk.file?.user ?? defaultUserPreferences(),
        catalog: sameHomeCatalog(disk.file?.catalog ?? null),
      });
    }

    let configFile: ModelConfigFile | null = null;
    try {
      const result = await this.ensureCatalog({ refresh: false });
      configFile = result.configFile;
    } catch (error) {
      this.logger.warn("Could not refresh Codex model catalog; using cached or static routing", {
        error: error instanceof Error ? error.message : String(error),
      });
      const fallback = await this.readConfigFile();
      configFile = fallback.file;
    }

    return selectModelFromState({
      requestedModel: options.requestedModel,
      task: options.task,
      access: options.access,
      config: this.config,
      user: configFile?.user ?? defaultUserPreferences(),
      catalog: sameHomeCatalog(configFile?.catalog ?? null),
    });
  }

  async getPublicCatalog(options: { refresh?: boolean } = {}): Promise<PublicModelCatalog> {
    const { configFile, refreshed, warning } = await this.ensureCatalog(options);
    const { user, catalog } = configFile;
    const disabled = new Set(user.disabledModels);
    const models = (catalog?.models ?? []).map((entry) => {
      const merged = applyUserOverrides(entry, user);
      return {
        id: merged.id,
        display_name: merged.displayName,
        description: merged.description,
        is_default: merged.isDefault,
        disabled: disabled.has(merged.id),
        tier: merged.tier,
        cost: merged.cost,
        capabilities: merged.capabilities,
        best_for: merged.bestFor,
        avoid_for: merged.avoidFor,
        reasoning_efforts: merged.reasoningEfforts,
        input_modalities: merged.inputModalities,
        confidence: merged.confidence,
        source: merged.source,
      };
    });
    const tierMapping = catalog
      ? buildTierMapping(catalog.models, user)
      : {
          hard: pickEligible([user.tierOverrides.hard, staticModelForTier("hard")], disabled),
          general: pickEligible(
            [user.tierOverrides.general, staticModelForTier("general")],
            disabled,
          ),
          cheap: pickEligible([user.tierOverrides.cheap, staticModelForTier("cheap")], disabled),
        };
    const catalogIds = catalog ? new Set(catalog.models.map((model) => model.id)) : null;
    const enabledCatalogIds = catalog
      ? catalog.models.filter((model) => !disabled.has(model.id)).map((model) => model.id)
      : [];
    const fallbackPool = catalog ? enabledCatalogIds : MODEL_ROUTING.map((entry) => entry.id);
    const canonicalUserDefault = canonicalizeConfiguredAlias(
      user.defaultModel,
      catalogIds,
      tierMapping,
    );
    const canonicalEnvDefault = this.config.defaultModelExplicit
      ? canonicalizeConfiguredAlias(this.config.defaultModel, catalogIds, tierMapping)
      : null;
    const defaultModel = pickEligible(
      user.mode === "fixed"
        ? [
            canonicalUserDefault,
            canonicalEnvDefault,
            catalog?.defaultModel,
            tierMapping.general,
            catalog ? null : DEFAULT_MODEL_ID,
            ...fallbackPool,
          ]
        : [
            canonicalEnvDefault,
            tierMapping.general,
            canonicalUserDefault,
            catalog?.defaultModel,
            catalog ? null : DEFAULT_MODEL_ID,
            ...fallbackPool,
          ],
      disabled,
    );

    return {
      config_path: this.config.modelConfigPath,
      mode: user.mode,
      default_model: defaultModel,
      tier_mapping: tierMapping,
      fetched_at: catalog?.fetchedAt ?? null,
      refreshed,
      ...(warning ? { warning } : {}),
      models,
    };
  }

  private async readConfigFile(): Promise<{
    file: ModelConfigFile | null;
    rawUser: Record<string, unknown> | null;
    malformed: boolean;
    warning?: string;
  }> {
    let content: string;
    try {
      content = await fs.readFile(this.config.modelConfigPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { file: null, rawUser: null, malformed: false };
      }
      const warning = `Could not read model config file: ${error instanceof Error ? error.message : String(error)}`;
      this.logger.warn("Could not read model config file", {
        path: this.config.modelConfigPath,
        error: error instanceof Error ? error.message : String(error),
      });
      return { file: null, rawUser: null, malformed: true, warning };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (error) {
      const warning = `Model config file contains invalid JSON; leaving it untouched.`;
      this.logger.warn("Model config file contains invalid JSON; leaving it untouched", {
        path: this.config.modelConfigPath,
        error: error instanceof Error ? error.message : String(error),
      });
      return { file: null, rawUser: null, malformed: true, warning };
    }

    if (!isPlainObject(parsed)) {
      const warning = "Model config file root must be a JSON object; leaving it untouched.";
      this.logger.warn(warning, { path: this.config.modelConfigPath });
      return { file: null, rawUser: null, malformed: true, warning };
    }

    if (parsed.version !== 1) {
      const warning =
        "Unsupported or unrecognized models.json schema (expected version: 1); leaving file untouched.";
      this.logger.warn(warning, { path: this.config.modelConfigPath });
      return { file: null, rawUser: null, malformed: true, warning };
    }

    if (!("user" in parsed) || !isPlainObject(parsed.user)) {
      const warning =
        "Unrecognized or invalid 'user' section in models.json (expected object); leaving file untouched.";
      this.logger.warn(warning, { path: this.config.modelConfigPath });
      return { file: null, rawUser: null, malformed: true, warning };
    }

    if (!("catalog" in parsed) || (parsed.catalog !== null && !isPlainObject(parsed.catalog))) {
      const warning =
        "Unrecognized or invalid 'catalog' section in models.json (expected object or null); leaving file untouched.";
      this.logger.warn(warning, { path: this.config.modelConfigPath });
      return { file: null, rawUser: null, malformed: true, warning };
    }

    const userError = validateUserPreferences(parsed.user);
    if (userError) {
      this.logger.warn(userError, { path: this.config.modelConfigPath });
      return { file: null, rawUser: null, malformed: true, warning: userError };
    }

    const rawUser = parsed.user;
    const user = parseUserPreferences(parsed.user);
    const catalog = parsed.catalog ? parseCatalog(parsed.catalog) : null;
    if (parsed.catalog && !catalog) {
      this.logger.warn(
        "Discarding structurally invalid catalog cache in models.json; user preferences preserved.",
        { path: this.config.modelConfigPath },
      );
    }
    return {
      file: { version: 1, user, catalog },
      rawUser,
      malformed: false,
    };
  }

  private async writeConfigFile(payload: {
    version: 1;
    user: UserModelPreferences | Record<string, unknown>;
    catalog: PersistedModelCatalog | null;
  }): Promise<void> {
    const target = this.config.modelConfigPath;
    const resolvedTarget = await fs.realpath(target).catch(() => target);
    await fs.mkdir(path.dirname(resolvedTarget), { recursive: true, mode: 0o700 });
    const existingMode = await fs
      .stat(resolvedTarget)
      .then((stat) => stat.mode & 0o777)
      .catch(() => 0o600);
    const tempPath = `${resolvedTarget}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(tempPath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: "utf8",
        mode: existingMode,
      });
      await fs.chmod(tempPath, existingMode).catch(() => undefined);
      await fs.rename(tempPath, resolvedTarget);
    } catch (error) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}
