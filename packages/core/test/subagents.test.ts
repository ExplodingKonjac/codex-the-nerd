import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, type NerdConfig } from "../src/config";
import { NerdError } from "../src/errors";
import { silentLogger } from "../src/logger";
import { SessionManager } from "../src/session/manager";
import { SubagentManager } from "../src/subagents/manager";
import { FakeCodexClient } from "./helpers/fake-client";

const dirs: string[] = [];
const managers: SubagentManager[] = [];

async function fixture() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nerd-subagents-")));
  dirs.push(root);
  const workspace = path.join(root, "project");
  const child = path.join(workspace, "child");
  const sibling = path.join(root, "project-other");
  await Promise.all([fs.mkdir(child, { recursive: true }), fs.mkdir(sibling)]);
  const config = loadConfig({
    CODEX_NERD_REQUIRE_GIT: "0",
    CODEX_NERD_WORKSPACE: workspace,
    CODEX_HOME: path.join(root, "codex"),
    CODEX_NERD_STATE_DIR: path.join(root, "state"),
  });
  const fake = new FakeCodexClient();
  function connect(overrides: Partial<NerdConfig> = {}) {
    const options = { ...config, ...overrides };
    const sessions = new SessionManager({
      config: options,
      clientVersion: "test",
      logger: silentLogger,
      client: fake,
    });
    const manager = new SubagentManager(options, sessions);
    managers.push(manager);
    return manager;
  }
  function internal(title: string) {
    const thread = [...fake.threads.values()].find((entry) => entry.name === title);
    const turns = fake.turns.get(thread.id);
    return { thread, turn: turns?.at(-1) };
  }
  return { connect, fake, internal, workspace, child, sibling };
}

afterEach(async () => {
  while (managers.length) await managers.pop()?.shutdown();
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

const poll = { timeout: 0, evidence: false };

describe("persistent subagents", () => {
  it("restores reports and continues with the same public ID after restart", async () => {
    const { connect, fake, internal } = await fixture();
    const first = connect();
    const spawned = await first.spawn({ task: "inspect", title: "saved", access: "read-only" });
    const firstTurnStart = fake.calls.find((call) => call.method === "turn/start");
    expect((firstTurnStart?.params as { input: Array<{ text?: string }> }).input[0]?.text).toBe(
      "inspect",
    );
    const { thread, turn } = internal("saved");
    fake.completeTurn(thread.id, turn.id, { text: "Done" });
    await first.shutdown();
    const restored = connect();
    expect(spawned.subagent_id).not.toBe(thread.id);
    expect(await restored.wait(spawned.subagent_id, poll)).toMatchObject({
      state: "completed",
      report: "Done",
    });
    expect(await restored.send(spawned.subagent_id, "check again", false)).toMatchObject({
      state: "running",
    });
    const secondTurnStart = fake.calls.filter((call) => call.method === "turn/start").at(-1);
    expect((secondTurnStart?.params as { input: Array<{ text?: string }> }).input[0]?.text).toBe(
      "check again",
    );
    expect(fake.calls.find((call) => call.method === "thread/resume")?.params).toMatchObject({
      sandbox: "read-only",
    });
  });

  it("hydrates a recovered report across pages and bounds public evidence", async () => {
    const { connect, fake, internal } = await fixture();
    const manager = connect();
    const { subagent_id } = await manager.spawn({ task: "inspect", title: "paged" });
    const { turn } = internal("paged");
    turn.status = "completed";
    fake.turnItems.set(turn.id, [
      ...Array.from({ length: 110 }, (_, i) => ({
        id: `command-${i}`,
        type: "commandExecution",
        command: `command ${i}`,
        status: i === 2 ? "failed" : "completed",
        exitCode: i === 2 ? 7 : 0,
        aggregatedOutput: "internal command output",
      })),
      { type: "exitedReviewMode", id: "review", review: "findings ".repeat(1000) },
    ]);
    await manager.shutdown();
    const other = connect();
    const summary = await other.wait(subagent_id, poll);
    expect(summary.report).toHaveLength(8000);
    expect(summary.truncated).toContain("report");
    expect(summary.commands).toEqual([{ command: "command 2", exit_code: 7, status: "failed" }]);
    const detail = await other.wait(subagent_id, { ...poll, evidence: true });
    expect(detail.commands).toHaveLength(20);
    expect(detail.commands?.[0]?.exit_code).toBe(7);
    expect(detail.truncated).toContain("commands");
    expect(JSON.stringify(detail)).not.toContain("internal command output");
  });

  it("scopes persisted workspace pagination and migration", async () => {
    const { connect, fake, workspace, child, sibling } = await fixture();
    const manager = connect();
    const foreign = await fake.startThread({ cwd: workspace });
    const archived = await fake.startThread({ cwd: workspace, threadSource: "codex-the-nerd" });
    await fake.archiveThread({ threadId: archived.thread.id });
    const legacy = await fake.startThread({ cwd: child, threadSource: "codex-the-nerd" });
    expect(await manager.migrate()).toEqual({ imported: 1, existing: 0 });
    const imported = (await manager.list()).subagents[0]?.subagent_id;
    expect(imported).toBeTruthy();
    expect(await connect().migrate()).toEqual({ imported: 0, existing: 1 });
    await manager.spawn({ task: "work", workspace, title: "parent" });
    await manager.spawn({ task: "work", workspace: sibling, title: "sibling" });
    const first = await manager.list(undefined, 1);
    const second = await manager.list(undefined, 1, first.next_cursor ?? undefined);
    expect(second.next_cursor).toBeNull();
    expect([...first.subagents, ...second.subagents].map((entry) => entry.subagent_id)).toContain(
      imported,
    );
    expect(JSON.stringify(await manager.list())).not.toContain(foreign.thread.id);
    expect(JSON.stringify(await manager.list())).not.toContain(legacy.thread.id);
    expect((await connect({ codexHome: `${sibling}/different-codex` }).list()).subagents).toEqual(
      [],
    );
    await expect(manager.list(sibling, 1, first.next_cursor ?? undefined)).rejects.toMatchObject({
      code: "invalid_input",
    });
  });

  it("polls batches in order and wakes on the first completion", async () => {
    const { connect, fake, internal } = await fixture();
    const manager = connect();
    const first = await manager.spawn({ task: "first", title: "first" });
    const second = await manager.spawn({ task: "second", title: "second" });
    const ids = [second.subagent_id, "unknown", first.subagent_id];
    expect(
      (await manager.waitMany(ids, { timeout: 0 })).results.map((entry) => entry.state),
    ).toEqual(["running", "unavailable", "running"]);
    const waiting = manager.waitMany(ids, { timeout: 3 });
    const { thread, turn } = internal("first");
    fake.completeTurn(thread.id, turn.id, { text: "Finished" });
    const { results } = await waiting;
    expect(results.map((entry) => entry.subagent_id)).toEqual(ids);
    expect(results.map((entry) => entry.state)).toEqual(["running", "unavailable", "completed"]);
    expect(results[2]).not.toHaveProperty("report");
    await expect(
      manager.waitMany([second.subagent_id, second.subagent_id], { timeout: 0 }),
    ).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect((await manager.wait(second.subagent_id, { ...poll, timeout: 0.02 })).state).toBe(
      "running",
    );
    const controller = new AbortController();
    const cancelled = manager.waitMany([second.subagent_id], {
      timeout: 3,
      signal: controller.signal,
    });
    controller.abort();
    expect((await cancelled).results[0]?.state).toBe("cancelled");
    expect((await manager.wait(second.subagent_id, poll)).state).toBe("running");
  });

  it("returns in input order when one history lookup exceeds the batch deadline", async () => {
    const { connect, fake } = await fixture();
    const manager = connect();
    const first = await manager.spawn({ task: "running" });
    await manager.shutdown();
    const restored = connect();
    fake.listTurns = () => new Promise(() => {});
    const result = await restored.waitMany([first.subagent_id, "missing"], { timeout: 0.025 });
    expect(result.results).toMatchObject([
      { subagent_id: first.subagent_id, state: "unavailable", error: { code: "timeout" } },
      { subagent_id: "missing", state: "unavailable", error: { code: "subagent_not_found" } },
    ]);
  });

  it("blocks overlapping submissions and reconciles an unacknowledged start", async () => {
    const { connect, fake, internal } = await fixture();
    const manager = connect();
    const original = fake.startTurn.bind(fake);
    fake.startTurn = async (params) => {
      await original(params);
      throw new NerdError("timeout", "simulated timeout after dispatch");
    };
    const spawned = await manager.spawn({ task: "run once", title: "once" });
    expect(spawned).toMatchObject({
      state: "submission_failed",
      error: { code: "submission_uncertain" },
    });
    await expect(manager.send(spawned.subagent_id, "again", false)).rejects.toMatchObject({
      code: "turn_conflict",
    });
    expect(fake.calls.filter((call) => call.method === "turn/start")).toHaveLength(1);
    const { thread, turn } = internal("once");
    fake.completeTurn(thread.id, turn.id, { text: "Only once" });
    expect(await manager.wait(spawned.subagent_id, poll)).toMatchObject({
      state: "completed",
      report: "Only once",
    });
    await expect(manager.send(spawned.subagent_id, "idle steer", true)).rejects.toMatchObject({
      code: "turn_conflict",
    });
  });

  it("checks database availability before starting a Codex thread", async () => {
    const { connect, fake, workspace } = await fixture();
    const badDir = path.join(workspace, "not-a-directory");
    await fs.writeFile(badDir, "file");
    await expect(connect({ stateDir: badDir }).spawn({ task: "test" })).rejects.toMatchObject({
      code: "state_store_error",
    });
    expect(fake.threads.size).toBe(0);
  });
});
