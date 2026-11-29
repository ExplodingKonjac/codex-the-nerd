import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { AppServerClient } from "../src/app-server/client";
import { NerdError } from "../src/errors";
import { silentLogger } from "../src/logger";

class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = false;

  kill(): boolean {
    this.killed = true;
    this.emit("exit", 0, null);
    return true;
  }
}

function fakeSpawn() {
  const child = new FakeChild();
  const requests: any[] = [];
  let buffer = "";
  child.stdin.on("data", (chunk) => {
    buffer += chunk.toString();
    for (let index = buffer.indexOf("\n"); index >= 0; index = buffer.indexOf("\n")) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      requests.push(message);
      if (message.id === undefined) continue;
      if (message.method === "initialize") {
        child.stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              userAgent: "codex-test/0.172.0",
              codexHome: "/tmp/codex",
              platformFamily: "unix",
              platformOs: "linux",
            },
          })}\n`,
        );
      } else if (message.method === "model/list") {
        child.stdout.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { data: [], nextCursor: null } })}\n`,
        );
      } else if (message.method === "slow") {
        // never respond
      } else {
        child.stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32601, message: "Method not found" },
          })}\n`,
        );
      }
    }
  });
  return { child, requests };
}

function makeClient(requestsRef: { current: any[] }) {
  const { child, requests } = fakeSpawn();
  requestsRef.current = requests;
  const client = new AppServerClient({
    command: "codex",
    args: ["app-server", "--listen", "stdio://"],
    env: process.env,
    logger: silentLogger,
    clientVersion: "0.0.0-test",
    requestTimeoutMs: 1_000,
    spawnFn: () => child as never,
  });
  return { client, child };
}

describe("AppServerClient", () => {
  it("can retry initialization after the child fails to spawn", async () => {
    const failed = new FakeChild();
    const { child } = fakeSpawn();
    let attempts = 0;
    const client = new AppServerClient({
      command: "codex",
      args: [],
      env: {},
      logger: silentLogger,
      clientVersion: "test",
      spawnFn: () => {
        if (attempts++ > 0) return child as never;
        queueMicrotask(() => failed.emit("error", new Error("ENOENT")));
        return failed as never;
      },
    });
    await expect(client.ensureStarted()).rejects.toMatchObject({ code: "codex_not_installed" });
    await expect(client.ensureStarted()).resolves.toMatchObject({ codexHome: "/tmp/codex" });
    expect(attempts).toBe(2);
    await client.close();
  });

  it("initializes, sends initialized, and calls typed methods", async () => {
    const requests: { current: any[] } = { current: [] };
    const { client } = makeClient(requests);
    const info = await client.ensureStarted();
    expect(info.userAgent).toContain("codex-test");

    const models = await client.listModels({});
    expect(models.data).toEqual([]);
    expect(requests.current.map((request) => request.method)).toContain("initialized");
    await client.close();
  });

  it("dispatches notifications and answers server requests", async () => {
    const requests: { current: any[] } = { current: [] };
    const { client, child } = makeClient(requests);
    await client.ensureStarted();

    const notifications: any[] = [];
    client.onNotification((notification) => notifications.push(notification));
    child.stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "turn/completed", params: { threadId: "t1", turn: {} } })}\n`,
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(notifications[0]?.method).toBe("turn/completed");

    client.onServerRequest(async () => ({ decision: "decline" }));
    child.stdout.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 99, method: "item/commandExecution/requestApproval", params: {} })}\n`,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    const response = requests.current.find((request) => request.id === 99);
    expect(response?.result).toEqual({ decision: "decline" });
    await client.close();
  });

  it("maps unsupported methods to codex_unsupported and times out requests", async () => {
    const requests: { current: any[] } = { current: [] };
    const { client } = makeClient(requests);
    await client.ensureStarted();

    await expect(client.rawRequest("nope", {})).rejects.toMatchObject({
      code: "codex_unsupported",
    });
    await expect(client.rawRequest("slow", {}, 10)).rejects.toBeInstanceOf(NerdError);
    await client.close();
  });
});
