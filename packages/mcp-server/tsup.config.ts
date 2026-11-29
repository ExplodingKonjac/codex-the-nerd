import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node22",
  removeNodeProtocol: false,
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  noExternal: ["@codex-the-nerd/core"],
  banner: {
    js: "#!/usr/bin/env node",
  },
});
