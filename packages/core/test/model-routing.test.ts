import { describe, expect, it } from "vitest";
import {
  DEFAULT_MODEL_ID,
  MODEL_ROUTING,
  modelRoutingFieldDescription,
  modelRoutingTable,
  resolveModel,
} from "../src/model-routing";

describe("model routing", () => {
  it("defaults to GPT 6.2 Sol", () => {
    const resolved = resolveModel();
    expect(resolved.id).toBe(DEFAULT_MODEL_ID);
    expect(resolved.id).toBe("gpt-6.2-sol");
    expect(resolved.routing?.tier).toBe("general");
  });

  it("resolves aliases case-insensitively", () => {
    expect(resolveModel("ASTRA").id).toBe("gpt-6.2-astra");
    expect(resolveModel("sol").id).toBe("gpt-6.2-sol");
    expect(resolveModel("terra").id).toBe("gpt-6.1-terra");
  });

  it("resolves exact ids and passes unknown ids through with a warning", () => {
    expect(resolveModel("gpt-6.2-astra").routing?.tier).toBe("hard");
    const unknown = resolveModel("gpt-experimental");
    expect(unknown.id).toBe("gpt-experimental");
    expect(unknown.routing).toBeNull();
    expect(unknown.warning).toContain("not one of the curated models");
  });

  it("keeps the agent-facing descriptions authoritative", () => {
    const table = modelRoutingTable();
    expect(table).toContain("GPT 6.2 Astra (gpt-6.2-astra) — hardest work");
    expect(table).toContain("GPT 6.2 Sol (gpt-6.2-sol) — general work");
    expect(table).toContain("GPT 6.1 Terra (gpt-6.1-terra) — dummy/mechanical work");
    expect(MODEL_ROUTING.map((entry) => entry.id)).toEqual([
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "gpt-6.1-terra",
    ]);
    expect(modelRoutingFieldDescription()).toContain("astra=gpt-6.2-astra");
  });
});
