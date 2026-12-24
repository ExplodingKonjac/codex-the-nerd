import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import {
  asNerdError,
  createLogger,
  MODEL_ROUTING,
  type NerdConfig,
  SessionManager,
  SubagentManager,
} from "@codex-the-nerd/core";

const execFile = promisify(execFileCallback);

export type CheckStatus = "ok" | "warn" | "error";

export interface DoctorCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  version: string;
  checks: DoctorCheck[];
}

function statusIcon(status: CheckStatus): string {
  if (status === "ok") return "OK  ";
  if (status === "warn") return "WARN";
  return "FAIL";
}

function parseNodeVersion(version: string): [number, number, number] {
  const match = /v?(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) return [0, 0, 0];
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function nodeAtLeast(version: string, major: number, minor: number): boolean {
  const [currentMajor, currentMinor] = parseNodeVersion(version);
  return currentMajor > major || (currentMajor === major && currentMinor >= minor);
}

export async function runDoctor(config: NerdConfig, version: string): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const logger = createLogger({ level: "error" });

  checks.push({
    name: "node",
    status: nodeAtLeast(process.versions.node, 22, 13) ? "ok" : "error",
    detail: `Node ${process.version} (requires >=22.13.0)`,
  });

  try {
    const { stdout, stderr } = await execFile(config.codexBin, ["--version"], {
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    });
    const output = `${stdout}\n${stderr}`.trim();
    const match = /(\d+\.\d+\.\d+)/.exec(output);
    const installed = match?.[1] ?? null;
    if (!installed) {
      checks.push({
        name: "codex",
        status: "warn",
        detail: `Found ${config.codexBin} but could not parse a version: ${output.slice(0, 200)}`,
      });
    } else {
      const [major, minor] = installed.split(".").map(Number);
      const tested = major === 0 && minor === 172;
      checks.push({
        name: "codex",
        status: tested ? "ok" : "warn",
        detail: `codex-cli ${installed}${tested ? " (tested)" : " (codex-the-nerd is tested against 0.172.x; app-server protocol may drift)"}`,
      });
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    checks.push({
      name: "codex",
      status: "error",
      detail:
        code === "ENOENT"
          ? `Codex binary not found: ${config.codexBin}. Install Codex or set CODEX_NERD_CODEX_BIN.`
          : `Could not run ${config.codexBin} --version: ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  const manager = new SessionManager({ config, logger, clientVersion: version });
  const subagents = new SubagentManager(config, manager);
  try {
    await subagents.checkState();
    checks.push({ name: "state_dir", status: "ok", detail: config.stateDir });
  } catch (error) {
    const nerdError = asNerdError(error);
    checks.push({
      name: "state_dir",
      status: "error",
      detail: `${nerdError.message} ${nerdError.details ?? ""}`,
    });
  }
  try {
    const models = await manager.listModels();
    const authenticated = await manager.checkAccount();
    checks.push({
      name: "codex_auth",
      status: authenticated ? "ok" : "error",
      detail: authenticated
        ? "Codex authentication is available or the configured provider does not require it."
        : "Codex requires authentication. Run codex login.",
    });
    const curated = new Set(MODEL_ROUTING.map((entry) => entry.id));
    const present = new Set(models.models.map((model) => model.id));
    const missing = [...curated].filter((id) => !present.has(id));
    checks.push({
      name: "codex_app_server",
      status: "ok",
      detail: `initialize + model/list succeeded; default model ${models.default_model}`,
    });
    checks.push({
      name: "model_routing",
      status: missing.length ? "warn" : "ok",
      detail: missing.length
        ? `Curated model IDs missing from the live catalog: ${missing.join(", ")}. Pass a supported exact ID when spawning.`
        : `Curated routing ids present: ${[...curated].join(", ")}`,
    });
    try {
      const catalog = await subagents.listModels({ refresh: false });
      checks.push({
        name: "model_catalog",
        status: catalog.warning ? "warn" : "ok",
        detail: catalog.warning
          ? `${catalog.warning} (${catalog.config_path})`
          : `${catalog.models.length} analyzed model(s), mode=${catalog.mode}, hard=${catalog.tier_mapping.hard ?? "none"}, general=${catalog.tier_mapping.general ?? "none"}, cheap=${catalog.tier_mapping.cheap ?? "none"} (${catalog.config_path})`,
      });
    } catch (error) {
      checks.push({
        name: "model_catalog",
        status: "warn",
        detail: `Could not load persistent model catalog (${config.modelConfigPath}): ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const authHint = /auth|login|401|unauthorized|account/i.test(message)
      ? " Run `codex login` first."
      : "";
    checks.push({
      name: "codex_app_server",
      status: "error",
      detail: `Could not initialize Codex app-server: ${message}.${authHint}`,
    });
  }

  const workspace = await manager.doctorWorkspace();
  checks.push({
    name: "workspace",
    status: workspace.workspace ? (workspace.gitRoot ? "ok" : "warn") : "error",
    detail: workspace.workspace
      ? `${workspace.workspace}${workspace.gitRoot ? ` (git: ${workspace.gitRoot})` : " (not a git repository)"}${workspace.warnings.length ? ` — ${workspace.warnings.join("; ")}` : ""}`
      : workspace.warnings.join("; ") || "No workspace could be resolved",
  });
  await subagents.shutdown().catch(() => undefined);

  return {
    ok: checks.every((check) => check.status !== "error"),
    version,
    checks,
  };
}

export function formatDoctorReport(report: DoctorReport): string {
  const lines = [
    `codex-the-nerd ${report.version} — environment check`,
    "",
    ...report.checks.map((check) => `${statusIcon(check.status)}  ${check.name}: ${check.detail}`),
    "",
    report.ok ? "Overall: OK" : "Overall: FAIL (fix the FAIL lines above)",
  ];
  return lines.join("\n");
}
