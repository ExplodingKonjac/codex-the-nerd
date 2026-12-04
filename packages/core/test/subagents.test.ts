import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  function connect(overrides: Partial<NerdConfig> = {}, client = fake) {
    const options = { ...config, ...overrides };
    const sessions = new SessionManager({
      config: options,
      clientVersion: "test",
      logger: silentLogger,
      client,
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
  return { connect, fake, internal, workspace, child, sibling, config };
}

afterEach(async () => {
  while (managers.length) await managers.pop()?.shutdown();
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

const poll = { timeout: 0 };
const wait = { timeout: 1 };
const historyCalls = (fake: FakeCodexClient) =>
  fake.calls.filter(
    ({ method }) => method === "thread/turns/list" || method === "thread/items/list",
  );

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
    const report = `${"Done ".repeat(3000)}\n最后一段`;
    fake.completeTurn(thread.id, turn.id, { text: report });
    expect(await first.wait(spawned.subagent_id, poll)).toEqual({
      subagent_id: spawned.subagent_id,
      state: "completed",
      report,
    });
    await first.shutdown();
    const restored = connect();
    expect(spawned.subagent_id).not.toBe(thread.id);
    expect(await restored.wait(spawned.subagent_id, poll)).toMatchObject({
      state: "unavailable",
      error: { code: "timeout" },
    });
    expect(await restored.wait(spawned.subagent_id, wait)).toMatchObject({
      state: "completed",
      report,
    });
    expect((await restored.waitMany([spawned.subagent_id], poll)).results[0]?.report).toBe(report);
    expect(historyCalls(fake)).toEqual([]);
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

  it("reads one requested page of history with complete records and scoped cursors", async () => {
    const { connect, fake, internal } = await fixture();
    const manager = connect();
    const { subagent_id } = await manager.spawn({ task: "inspect", title: "paged" });
    const other = await manager.spawn({ task: "other" });
    const { thread, turn } = internal("paged");
    const output = "command output\n".repeat(1000);
    const diff = "+ line\n".repeat(1000);
    fake.completeTurn(thread.id, turn.id, {
      text: "Done",
      commands: [{ command: "verify", exitCode: 7, output }],
      files: [{ path: path.join(thread.cwd, "file.txt"), diff }],
    });
    const first = await manager.history(subagent_id, 1);
    expect(first.items).toMatchObject([
      { type: "file_change", changes: [{ path: "file.txt", diff }] },
    ]);
    expect(first.next_cursor).toBeTruthy();
    await expect(
      manager.history(other.subagent_id, 1, first.next_cursor as string),
    ).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(manager.history(subagent_id, 101)).rejects.toMatchObject({
      code: "invalid_input",
    });
    const second = await manager.history(subagent_id, 2, first.next_cursor as string);
    expect(second.items).toMatchObject([
      { type: "command", command: "verify", exit_code: 7, output },
      { type: "agent_message", text: "Done" },
    ]);
    expect(second.next_cursor).toBeNull();
    expect(historyCalls(fake).map(({ params }) => params)).toEqual([
      { threadId: thread.id, limit: 1, sortDirection: "desc" },
      { threadId: thread.id, limit: 2, sortDirection: "desc", cursor: "1" },
    ]);
    expect(JSON.stringify([first, second])).not.toContain(turn.id);
  });

  it("opens a version 1 database and reads legacy history through the separate tool", async () => {
    const { connect, fake, workspace, config } = await fixture();
    const { thread } = await fake.startThread({ cwd: workspace });
    const { turn } = await fake.startTurn({ threadId: thread.id });
    fake.completeTurn(thread.id, turn.id, { text: "older report" });
    const id = "nerd_00000000-0000-0000-0000-000000000001";
    await fs.mkdir(config.stateDir);
    const file = path.join(config.stateDir, "subagents.sqlite");
    const legacy = new DatabaseSync(file);
    try {
      legacy.exec(`
        CREATE TABLE subagents (
          id TEXT PRIMARY KEY, home TEXT NOT NULL, thread TEXT NOT NULL,
          workspace TEXT NOT NULL, title TEXT, access TEXT, created INTEGER NOT NULL,
          owner INTEGER, dispatch TEXT, baseline TEXT, uncertain INTEGER NOT NULL DEFAULT 0,
          UNIQUE (home, thread)
        );
        PRAGMA user_version = 1;
      `);
      legacy
        .prepare(
          "INSERT INTO subagents (id, home, thread, workspace, created) VALUES (?, ?, ?, ?, ?)",
        )
        .run(id, config.codexHome as string, thread.id, workspace, 0);
    } finally {
      legacy.close();
    }
    const manager = connect();
    expect(await manager.wait(id, wait)).toMatchObject({
      state: "unavailable",
      error: { code: "unavailable" },
    });
    expect(historyCalls(fake)).toEqual([]);
    expect(await manager.history(id, 1)).toMatchObject({
      items: [{ text: "older report" }],
      next_cursor: null,
    });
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
    expect(results[2]?.report).toBe("Finished");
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
    expect(historyCalls(fake)).toEqual([]);
  });

  it("returns by the shared deadline when SQLite is locked on a cold connection", async () => {
    const { connect, fake, config } = await fixture();
    const manager = connect();
    const first = await manager.spawn({ task: "running" });
    await manager.shutdown();
    const restored = connect();
    const lock = new DatabaseSync(path.join(config.stateDir, "subagents.sqlite"));
    try {
      lock.exec("BEGIN EXCLUSIVE;");
      const start = performance.now();
      const result = await restored.waitMany([first.subagent_id, "missing"], { timeout: 0.075 });
      expect(performance.now() - start).toBeLessThan(350);
      expect(result.results).toMatchObject([
        { subagent_id: first.subagent_id, state: "unavailable", error: { code: "timeout" } },
        { subagent_id: "missing", state: "unavailable", error: { code: "timeout" } },
      ]);
    } finally {
      lock.close();
    }
    expect(await restored.wait(first.subagent_id, wait)).toMatchObject({ state: "interrupted" });
    expect(historyCalls(fake)).toEqual([]);
  });

  it("does not await filesystem resolution on a zero poll or beyond a positive deadline", async () => {
    const { connect, fake } = await fixture();
    const manager = connect();
    const realpath = vi.spyOn(fs, "realpath").mockImplementation(() => new Promise(() => {}));
    try {
      expect(await manager.wait("missing", poll)).toMatchObject({ error: { code: "timeout" } });
      expect(realpath).not.toHaveBeenCalled();
      const start = performance.now();
      expect(await manager.wait("missing", { timeout: 0.05 })).toMatchObject({
        error: { code: "timeout" },
      });
      expect(performance.now() - start).toBeLessThan(300);
      expect(realpath).toHaveBeenCalledTimes(1);
      expect(historyCalls(fake)).toEqual([]);
    } finally {
      realpath.mockRestore();
    }
  });

  it("ignores late old-turn events and keeps only the final assistant message", async () => {
    const { connect, fake, internal } = await fixture();
    const manager = connect();
    const { subagent_id } = await manager.spawn({ task: "run", title: "multiple" });
    const { thread, turn: old } = internal("multiple");
    fake.completeTurn(thread.id, old.id, { text: "old report" });
    await manager.send(subagent_id, "again", false);
    const { turn } = internal("multiple");
    fake.emit("turn/completed", { threadId: thread.id, turn: old });
    const item = (id: string, phase: string, text: string) =>
      fake.emit("item/completed", {
        threadId: thread.id,
        turnId: turn.id,
        item: { id, type: "agentMessage", phase, text },
      });
    item("commentary", "commentary", "working");
    item("final", "final_answer", "new reply");
    item("partial", "partial_answer", "partial text");
    expect(await manager.wait(subagent_id, poll)).toEqual({ subagent_id, state: "running" });
    fake.emit("turn/completed", {
      threadId: thread.id,
      turn: { ...turn, status: "completed", items: [] },
    });
    expect(await manager.wait(subagent_id, wait)).toEqual({
      subagent_id,
      state: "completed",
      report: "new reply",
    });
    await manager.shutdown();
    expect(await connect().wait(subagent_id, wait)).toMatchObject({ report: "new reply" });
  });

  it("publishes a terminal result received before the turn start RPC returns", async () => {
    const { connect, fake } = await fixture();
    const producer = connect();
    const start = fake.startTurn.bind(fake);
    fake.startTurn = async (params) => {
      const { turn } = await start(params);
      fake.emit("turn/started", { threadId: params.threadId, turn });
      fake.completeTurn(params.threadId, turn.id, { text: "Finished early" });
      return { turn: { ...turn, status: "inProgress", items: [] } };
    };
    const { subagent_id } = await producer.spawn({ task: "run" });
    const observerClient = new FakeCodexClient();
    const observer = connect({}, observerClient);
    expect(await observer.wait(subagent_id, wait)).toEqual({
      subagent_id,
      state: "completed",
      report: "Finished early",
    });
    expect(observerClient.calls).toEqual([]);
  });

  it("preserves an interrupted state without treating unclassified text as a final report", async () => {
    const { connect, fake, internal } = await fixture();
    const manager = connect();
    const { subagent_id } = await manager.spawn({ task: "run", title: "interrupted" });
    const { thread, turn } = internal("interrupted");
    fake.completeTurn(thread.id, turn.id, { text: "still working", status: "interrupted" });
    expect(await manager.wait(subagent_id, wait)).toEqual({ subagent_id, state: "interrupted" });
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
