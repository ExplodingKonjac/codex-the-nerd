import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NerdError } from "../errors";

export type TaskSnapshot = {
  id: string;
  state: "running" | "completed" | "failed" | "interrupted";
  report: string | null;
};

export interface SubagentRecord {
  id: string;
  home: string;
  thread: string;
  workspace: string;
  title: string | null;
  access: "read-only" | "workspace-write" | null;
  created: number;
  owner: number | null;
  dispatch: string | null;
  baseline: string | null;
  uncertain: number;
  snapshot_dispatch: string | null;
  snapshot_turn: string | null;
  snapshot_state: TaskSnapshot["state"] | null;
  snapshot_report: string | null;
}

const idPattern = /^nerd_[0-9a-f-]{36}$/;

export class SubagentRegistry {
  private db?: DatabaseSync;

  constructor(private readonly stateDir: string) {}

  open(): void {
    if (this.db) return;
    let db: DatabaseSync | undefined;
    try {
      fs.mkdirSync(this.stateDir, { recursive: true, mode: 0o700 });
      const file = path.join(this.stateDir, "subagents.sqlite");
      if (!fs.existsSync(file)) fs.closeSync(fs.openSync(file, "a", 0o600));
      db = new DatabaseSync(file);
      db.exec("PRAGMA busy_timeout = 0;");
      const version = () => Number(db?.prepare("PRAGMA user_version").get()?.user_version);
      if (version() !== 2) {
        db.exec("BEGIN IMMEDIATE;");
        const current = version();
        if (current === 0) {
          db.exec(`
          CREATE TABLE subagents (
            id TEXT PRIMARY KEY, home TEXT NOT NULL, thread TEXT NOT NULL,
            workspace TEXT NOT NULL, title TEXT, access TEXT, created INTEGER NOT NULL,
            owner INTEGER, dispatch TEXT, baseline TEXT,
            uncertain INTEGER NOT NULL DEFAULT 0,
            UNIQUE (home, thread)
          );
          CREATE INDEX subagents_by_home ON subagents (home, created DESC, id DESC);
          `);
        } else if (current !== 1 && current !== 2) {
          throw new Error(`Unsupported database schema version ${current}`);
        }
        if (current < 2) {
          db.exec(`
            ALTER TABLE subagents ADD COLUMN snapshot_dispatch TEXT;
            ALTER TABLE subagents ADD COLUMN snapshot_turn TEXT;
            ALTER TABLE subagents ADD COLUMN snapshot_state TEXT;
            ALTER TABLE subagents ADD COLUMN snapshot_report TEXT;
            PRAGMA user_version = 2;
          `);
        }
        db.exec("COMMIT");
      }
      this.db = db;
    } catch (error) {
      db?.close();
      if (registryBusy(error)) throw error;
      throw registryError(error);
    }
  }

  close(): void {
    this.db?.close();
    this.db = undefined;
  }

  register(
    record: Pick<SubagentRecord, "home" | "thread" | "workspace" | "title" | "access" | "created">,
  ) {
    const db = this.database();
    const id = `nerd_${randomUUID()}`;
    const result = db
      .prepare(`
      INSERT INTO subagents (id, home, thread, workspace, title, access, created)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (home, thread) DO NOTHING
    `)
      .run(
        id,
        record.home,
        record.thread,
        record.workspace,
        record.title,
        record.access,
        record.created,
      );
    const saved = db
      .prepare("SELECT * FROM subagents WHERE home = ? AND thread = ?")
      .get(record.home, record.thread) as unknown as SubagentRecord;
    return { record: saved, inserted: result.changes === 1 };
  }

  get(home: string, id: string): SubagentRecord | undefined {
    return this.database()
      .prepare("SELECT * FROM subagents WHERE home = ? AND id = ?")
      .get(home, id) as unknown as SubagentRecord | undefined;
  }

  list(home: string, workspace: string, size: number, cursor?: string) {
    const anchor = cursor ? decodeCursor(cursor, home, workspace) : null;
    const prefix = workspace.endsWith(path.sep) ? workspace : `${workspace}${path.sep}`;
    const query = this.database().prepare(`
    SELECT id, title, workspace, created FROM subagents WHERE home = ?
        AND (workspace = ? OR substr(workspace, 1, length(?)) = ?)
        AND (? IS NULL OR (created, id) < (?, ?))
      ORDER BY created DESC, id DESC LIMIT ?
    `);
    const records = query.all(
      home,
      workspace,
      prefix,
      prefix,
      anchor?.created ?? null,
      anchor?.created ?? null,
      anchor?.id ?? null,
      size + 1,
    ) as unknown as Pick<SubagentRecord, "id" | "title" | "workspace" | "created">[];
    const last = records[size - 1];
    return {
      records: records.slice(0, size),
      nextCursor:
        records.length > size && last
          ? Buffer.from(JSON.stringify([home, workspace, last.created, last.id])).toString(
              "base64url",
            )
          : null,
    };
  }

  claim(record: SubagentRecord, baseline: string | null): SubagentRecord | null {
    const dispatch = randomUUID();
    const result = this.database()
      .prepare(`
      UPDATE subagents SET owner = ?, dispatch = ?, baseline = ?, uncertain = 1
      WHERE id = ? AND dispatch IS ?
    `)
      .run(process.pid, dispatch, baseline, record.id, record.dispatch);
    return result.changes === 1
      ? { ...record, owner: process.pid, dispatch, baseline, uncertain: 1 }
      : null;
  }

  acknowledge(record: SubagentRecord): void {
    this.database()
      .prepare("UPDATE subagents SET uncertain = 0 WHERE id = ? AND dispatch = ?")
      .run(record.id, record.dispatch);
  }

  saveSnapshot(record: SubagentRecord, task: TaskSnapshot): void {
    this.database()
      .prepare(`
      UPDATE subagents
      SET snapshot_dispatch = ?, snapshot_turn = ?, snapshot_state = ?,
          snapshot_report = CASE WHEN snapshot_dispatch = ? AND snapshot_turn = ?
                                 THEN COALESCE(?, snapshot_report) ELSE ? END,
          uncertain = 0
      WHERE id = ? AND dispatch = ?
        AND (snapshot_dispatch IS NOT ? OR
             (snapshot_turn = ? AND (snapshot_state = 'running' OR ? <> 'running')))
    `)
      .run(
        record.dispatch,
        task.id,
        task.state,
        record.dispatch,
        task.id,
        task.report,
        task.report,
        record.id,
        record.dispatch,
        record.dispatch,
        task.id,
        task.state,
      );
  }

  release(record: SubagentRecord): void {
    this.database()
      .prepare(`
      UPDATE subagents SET owner = NULL, dispatch = NULL, baseline = NULL, uncertain = 0
      WHERE id = ? AND dispatch = ?
    `)
      .run(record.id, record.dispatch);
  }

  delete(home: string, id: string): boolean {
    const result = this.database()
      .prepare("DELETE FROM subagents WHERE home = ? AND id = ?")
      .run(home, id);
    return result.changes === 1;
  }

  private database(): DatabaseSync {
    this.open();
    return this.db as DatabaseSync;
  }
}

export function registryBusy(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("errcode" in error)) return false;
  const code = typeof error.errcode === "number" ? error.errcode & 0xff : 0;
  return code === 5 || code === 6; // SQLITE_BUSY or SQLITE_LOCKED, including extended codes.
}

export function registryError(error: unknown): NerdError {
  return new NerdError("state_store_error", "Could not access the subagent database.", {
    hint: "Check CODEX_NERD_STATE_DIR and its write permissions, or retry if the database is busy.",
    details: error instanceof Error ? error.message : String(error),
  });
}

function decodeCursor(
  cursor: string,
  home: string,
  workspace: string,
): { created: number; id: string } {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString());
    if (
      Array.isArray(value) &&
      value.length === 4 &&
      value[0] === home &&
      value[1] === workspace &&
      Number.isSafeInteger(value[2]) &&
      typeof value[3] === "string" &&
      idPattern.test(value[3])
    ) {
      return { created: value[2], id: value[3] };
    }
  } catch {
    // Scope and format errors use the same public error.
  }
  throw new NerdError(
    "invalid_input",
    "Invalid cursor for this workspace. Start a new list request.",
  );
}
