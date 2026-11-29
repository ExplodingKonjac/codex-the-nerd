#!/usr/bin/env node
/**
 * Builds the self-contained MCP server that ships inside the plugin.
 *
 * The plugin must work without npm publishing: Claude Code, Antigravity, and
 * Agent Plugins all expand a plugin-root variable in the MCP command, so the
 * bundle can be referenced as ${PLUGIN_ROOT}/server/index.js. Everything except
 * Node built-ins is inlined, including @modelcontextprotocol/sdk and zod.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { build } from "tsup";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "plugins/codex-nerd/server");
const outFile = path.join(outDir, "index.js");

await build({
  entry: [path.join(root, "packages/mcp-server/src/index.ts")],
  outDir,
  format: ["esm"],
  platform: "node",
  target: "node22",
  removeNodeProtocol: false,
  bundle: true,
  splitting: false,
  sourcemap: false,
  dts: false,
  clean: true,
  minify: false,
  noExternal: [/.*/],
  banner: { js: "#!/usr/bin/env node" },
  tsconfig: path.join(root, "packages/mcp-server/tsconfig.json"),
  esbuildOptions(options) {
    options.alias = {
      ...options.alias,
      "@codex-the-nerd/core": path.join(root, "packages/core/src/index.ts"),
    };
  },
});

if (!fs.existsSync(outFile)) {
  console.error(`Expected bundle at ${outFile}`);
  process.exit(1);
}
fs.chmodSync(outFile, 0o755);
const { size } = fs.statSync(outFile);
console.log(`Wrote ${path.relative(root, outFile)} (${(size / 1024).toFixed(0)} KiB)`);
