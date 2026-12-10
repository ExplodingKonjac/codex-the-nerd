#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const file = path.join(process.env.CODEX_NERD_SMOKE_DIR, "history.json");
const persisted = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const ephemeral = {};
const save = () => fs.writeFileSync(file, JSON.stringify(persisted));
const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

for await (const line of readline.createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const record = persisted[params?.threadId] ?? ephemeral[params?.threadId];
  let result;
  switch (method) {
    case "initialize":
      result = {
        userAgent: "smoke",
        codexHome: process.env.CODEX_HOME,
        platformOs: process.platform,
      };
      break;
    case "thread/start": {
      const threadId = randomUUID();
      const timestamp = Math.floor(Date.now() / 1000);
      const isEphemeral = Boolean(params.ephemeral);
      const thread = {
        id: threadId,
        cwd: params.cwd,
        status: { type: "idle" },
        threadSource: params.threadSource,
        createdAt: timestamp,
        updatedAt: timestamp,
        name: null,
        turns: [],
        preview: "",
        ephemeral: isEphemeral,
      };
      const entry = {
        thread,
        history: [],
        model: params.model,
        sandbox: { type: params.sandbox === "read-only" ? "readOnly" : "workspaceWrite" },
        approvalPolicy: "on-request",
      };
      if (isEphemeral) {
        ephemeral[threadId] = entry;
      } else {
        persisted[threadId] = entry;
        save();
      }
      result = { thread, model: params.model };
      break;
    }
    case "thread/name/set":
      if (record && !record.thread.ephemeral) {
        record.thread.name = params.name;
        save();
        result = {};
      }
      break;
    case "thread/resume":
      if (record && !record.thread.ephemeral) result = record;
      break;
    case "thread/turns/list":
      if (record && !record.thread.ephemeral) {
        result = {
          data: record.history.slice().reverse().slice(0, params.limit),
          nextCursor: null,
        };
      }
      break;
    case "thread/items/list": {
      if (!record || record.thread.ephemeral) break;
      const selected = params.turnId
        ? record.history.filter((turn) => turn.id === params.turnId)
        : record.history;
      const items = selected.flatMap((turn) =>
        turn.items.map((item) => ({ turnId: turn.id, item })),
      );
      if (params.sortDirection === "desc") items.reverse();
      const offset = Number(params.cursor ?? 0);
      const end = offset + params.limit;
      result = {
        data: items.slice(offset, end),
        nextCursor: end < items.length ? String(end) : null,
      };
      break;
    }
    case "turn/start": {
      const input = params.input[0].text;
      const turn = { id: randomUUID(), status: "inProgress", itemsView: "summary", items: [] };
      record.history.push(turn);
      record.thread.status = { type: "active" };
      if (!record.thread.ephemeral) save();
      result = { turn };
      if (!input.includes("keep running")) {
        setTimeout(() => {
          turn.status = "completed";
          turn.items = [
            {
              id: randomUUID(),
              type: "commandExecution",
              command: "check",
              status: "failed",
              exitCode: 7,
            },
            {
              id: randomUUID(),
              type: "agentMessage",
              phase: "final_answer",
              text: `Report for ${input.split("\n").at(-1)}`,
            },
          ];
          record.thread.status = { type: "idle" };
          if (!record.thread.ephemeral) save();
          for (const item of turn.items) {
            send({
              method: "item/completed",
              params: { threadId: params.threadId, turnId: turn.id, item },
            });
          }
          send({
            method: "turn/completed",
            params: { threadId: params.threadId, turn: { ...turn, items: [] } },
          });
        }, 100);
      }
      break;
    }
    case "turn/interrupt": {
      const turn = record.history.find((entry) => entry.id === params.turnId);
      turn.status = "interrupted";
      record.thread.status = { type: "idle" };
      if (!record.thread.ephemeral) save();
      send({ method: "turn/completed", params: { threadId: params.threadId, turn } });
      result = {};
      break;
    }
  }
  if (result === undefined)
    send({ id, error: { code: -32602, message: "thread not found or unsupported by fixture" } });
  else send({ id, result });
}
