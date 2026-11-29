import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveWorkspace } from "../src/workspace";

const tempDirs: string[] = [];

async function makeTemp(prefix = "codex-nerd-ws-"): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("resolveWorkspace", () => {
  it("accepts an existing directory", async () => {
    const root = await makeTemp();
    const result = await resolveWorkspace({ roots: [root], requireGit: false });
    expect(result.path).toBe(await fs.realpath(root));
    expect(result.gitRoot).toBeNull();
    expect(result.warnings.join("\n")).toContain("not a git repository");
  });

  it("accepts an explicit directory outside the client roots", async () => {
    const root = await makeTemp();
    const explicit = await makeTemp("codex-nerd-explicit-");
    const result = await resolveWorkspace({
      requested: explicit,
      roots: [root],
      requireGit: false,
    });
    expect(result.path).toBe(await fs.realpath(explicit));
  });

  it("resolves a relative request against the first root", async () => {
    const root = await makeTemp();
    const child = path.join(root, "child");
    await fs.mkdir(child);
    const result = await resolveWorkspace({ requested: "child", roots: [root], requireGit: false });
    expect(result.path).toBe(await fs.realpath(child));
  });

  it("resolves symlinks and warns", async () => {
    const root = await makeTemp();
    const target = await makeTemp("codex-nerd-target-");
    const link = path.join(root, "link");
    await fs.symlink(target, link, "dir");
    const result = await resolveWorkspace({ requested: link, roots: [root], requireGit: false });
    expect(result.path).toBe(await fs.realpath(target));
    expect(result.warnings.join("\n")).toContain("symlink");
  });

  it("requires git when configured", async () => {
    const root = await makeTemp();
    await expect(resolveWorkspace({ roots: [root], requireGit: true })).rejects.toThrow(
      /not inside a git repository/,
    );
  });

  it("rejects the home directory and the filesystem root", async () => {
    const root = await makeTemp();
    await expect(
      resolveWorkspace({ requested: os.homedir(), roots: [root], requireGit: false }),
    ).rejects.toThrow(/home directory/);
    await expect(
      resolveWorkspace({ requested: "/", roots: [root], requireGit: false }),
    ).rejects.toThrow(/filesystem root/);
  });

  it("rejects missing directories and non-directories", async () => {
    const root = await makeTemp();
    await expect(
      resolveWorkspace({ requested: path.join(root, "missing"), roots: [root], requireGit: false }),
    ).rejects.toThrow(/does not exist/);

    const file = path.join(root, "file.txt");
    await fs.writeFile(file, "x");
    await expect(
      resolveWorkspace({ requested: file, roots: [root], requireGit: false }),
    ).rejects.toThrow(/not a directory/);
  });

  it("requires either a request or a root", async () => {
    await expect(resolveWorkspace({ roots: [], requireGit: false })).rejects.toThrow(
      /No workspace was provided/,
    );
  });
});
