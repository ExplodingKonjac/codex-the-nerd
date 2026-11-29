import { fileURLToPath } from "node:url";
import {
  createLogger,
  type Logger,
  loadConfig,
  type NerdConfig,
  SERVER_INSTRUCTIONS,
  SessionManager,
  SubagentManager,
} from "@codex-the-nerd/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerPrompts } from "./prompts";
import { registerTools } from "./tools";
import { VERSION } from "./version";

export interface CreateNerdServerOptions {
  config?: NerdConfig;
  logger?: Logger;
  version?: string;
  sessions?: SessionManager;
  manager?: SubagentManager;
}

export interface NerdServer {
  server: McpServer;
  manager: SubagentManager;
  config: NerdConfig;
  logger: Logger;
}

function rootsFromUris(uris: Array<{ uri: string }>): string[] {
  const paths: string[] = [];
  for (const root of uris) {
    try {
      if (root.uri.startsWith("file:")) paths.push(fileURLToPath(root.uri));
    } catch {
      // Ignore malformed roots; they are an optional convenience.
    }
  }
  return paths;
}

export function createNerdServer(options: CreateNerdServerOptions = {}): NerdServer {
  const config = options.config ?? loadConfig();
  const logger =
    options.logger ?? createLogger({ level: config.logLevel, format: config.logFormat });
  const version = options.version ?? VERSION;

  const server = new McpServer(
    { name: "codex-the-nerd", version },
    { instructions: SERVER_INSTRUCTIONS },
  );

  const sessions =
    options.sessions ??
    new SessionManager({
      config,
      logger,
      clientVersion: version,
      getRoots: async () => {
        try {
          const result = await server.server.listRoots(undefined, { timeout: 1_500 });
          return rootsFromUris(result.roots);
        } catch {
          return [];
        }
      },
    });

  const manager = options.manager ?? new SubagentManager(config, sessions);
  registerTools({ server, manager, config, logger });
  registerPrompts(server);

  return { server, manager, config, logger };
}
