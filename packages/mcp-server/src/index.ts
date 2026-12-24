import {
  createLogger,
  type Logger,
  loadConfig,
  type PublicModelCatalog,
  SessionManager,
  SubagentManager,
} from "@codex-the-nerd/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { formatDoctorReport, runDoctor } from "./doctor";
import { createNerdServer } from "./server";
import { VERSION } from "./version";

const HELP = `codex-the-nerd ${VERSION} — Codex as a disciplined subagent MCP service

Usage:
  codex-the-nerd mcp            Run the MCP server over stdio (used by plugins)
  codex-the-nerd doctor [--json] Check Codex, authentication, workspace, and model catalog
  codex-the-nerd models [--refresh] [--json] Show or refresh analyzed Codex model catalog
  codex-the-nerd migrate         Register previously saved codex-the-nerd tasks
  codex-the-nerd --version      Print the version
  codex-the-nerd --help         Print this help

Environment:
  CODEX_NERD_CODEX_BIN          Codex executable (default: codex)
  CODEX_NERD_WORKSPACE          Default workspace
  CODEX_NERD_DEFAULT_MODEL      Default model id (default: gpt-6.2-sol)
  CODEX_NERD_MODEL_CONFIG       Persistent model catalog/preferences path (default: ~/.config/codex-the-nerd/models.json)
  CODEX_NERD_MODEL_CATALOG_TTL_HOURS Hours before re-checking model catalog (default: 24)
  CODEX_NERD_LLM_MODEL_ANALYSIS Analyze unknown models via ephemeral Codex session (default: true)
  CODEX_NERD_ALLOW_DANGER=1     Allow danger-full-access sessions
  CODEX_NERD_LOG                error|warn|info|debug (default: warn)
  CODEX_NERD_WAIT_MAX_SECONDS   Max subagent wait timeout (default: 300)
`;

async function runMcp(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel, format: config.logFormat });
  const { server, manager } = createNerdServer({ config, logger, version: VERSION });
  const transport = new StdioServerTransport();

  await server.connect(transport);
  logger.info("codex-the-nerd MCP server ready", { version: VERSION });
  void manager.warmModelCatalog();

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info("shutting down", { signal });
    try {
      await manager.shutdown();
      await server.close();
    } catch (error) {
      logger.error("shutdown failed", {
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void stop("SIGINT"));
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.stdin.on("end", () => void stop("stdin-end"));
  process.stdin.on("close", () => void stop("stdin-close"));
}

async function runDoctorCli(json: boolean): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: "error" });
  const report = await runDoctor(config, VERSION);
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatDoctorReport(report)}\n`);
  }
  process.exitCode = report.ok ? 0 : 1;
  void logger;
}

function formatModelCatalog(catalog: PublicModelCatalog): string {
  const lines = [
    `codex-the-nerd ${VERSION} — model catalog`,
    `Config: ${catalog.config_path}`,
    `Mode: ${catalog.mode} (default: ${catalog.default_model ?? "none"})`,
    `Tiers: hard=${catalog.tier_mapping.hard ?? "none"}, general=${catalog.tier_mapping.general ?? "none"}, cheap=${catalog.tier_mapping.cheap ?? "none"}`,
    `Fetched: ${catalog.fetched_at ?? "never"}${catalog.refreshed ? " (refreshed)" : ""}`,
    "",
  ];
  if (catalog.models.length === 0) {
    lines.push("No accessible models reported.");
    return lines.join("\n");
  }
  for (const model of catalog.models) {
    const flags = [
      model.is_default ? "default" : null,
      model.disabled ? "disabled" : null,
      `source:${model.source}`,
      `confidence:${model.confidence}`,
    ].filter(Boolean);
    lines.push(
      `- ${model.id} (${model.display_name}) [${model.tier}/${model.cost}] ${flags.join(" ")}`,
    );
    if (model.description) lines.push(`  ${model.description}`);
    if (model.capabilities.length > 0) {
      lines.push(`  capabilities: ${model.capabilities.join(", ")}`);
    }
  }
  return lines.join("\n");
}

async function runModelsCli(refresh: boolean, json: boolean): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel, format: config.logFormat });
  const manager = new SubagentManager(
    config,
    new SessionManager({ config, logger, clientVersion: VERSION }),
    logger,
  );
  try {
    const catalog = await manager.listModels({ refresh });
    if (json) {
      process.stdout.write(`${JSON.stringify(catalog, null, 2)}\n`);
    } else {
      process.stdout.write(`${formatModelCatalog(catalog)}\n`);
    }
  } finally {
    await manager.shutdown();
  }
}

async function runMigration(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel, format: config.logFormat });
  const manager = new SubagentManager(
    config,
    new SessionManager({ config, logger, clientVersion: VERSION }),
  );
  try {
    const { imported, existing } = await manager.migrate();
    process.stdout.write(`Imported ${imported} subagents. ${existing} were already registered.\n`);
  } finally {
    await manager.shutdown();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === "--help" || command === "-h" || command === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (command === "--version" || command === "-v" || command === "version") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (command === "mcp") {
    await runMcp();
    return;
  }
  if (command === "doctor") {
    await runDoctorCli(args.includes("--json"));
    return;
  }
  if (command === "models") {
    await runModelsCli(args.includes("--refresh"), args.includes("--json"));
    return;
  }
  if (command === "migrate") {
    await runMigration();
    return;
  }

  process.stderr.write(`Unknown command: ${command}\n\n${HELP}`);
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  const logger: Logger = createLogger({ level: "error" });
  logger.error("fatal", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
