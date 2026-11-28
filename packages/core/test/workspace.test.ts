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
  it("accepts a directory inside an allowed root", async () => {
    const root = await makeTemp();
    const result = await resolveWorkspace({
      roots: [root],
      allowedRoots: [root],
      requireGit: false,
    });
    expect(result.path).toBe(await fs.realpath(root));
    expect(result.gitRoot).toBeNull();
    expect(result.warnings.join("\n")).toContain("not a git repository");
  });

  it("rejects a workspace outside allowed roots", async () => {
    const root = await makeTemp();
    const outside = await makeTemp();
    await expect(
      resolveWorkspace({
        requested: outside,
        roots: [root],
        allowedRoots: [root],
        requireGit: false,
      }),
    ).rejects.toThrow(/outside the allowed roots/);
  });

  it("rejects a symlink that escapes the allowed root", async () => {
    const root = await makeTemp();
    const outside = await makeTemp();
    const link = path.join(root, "link");
    await fs.symlink(outside, link, "dir");
    await expect(
      resolveWorkspace({ requested: link, roots: [root], allowedRoots: [root], requireGit: false }),
    ).rejects.toThrow(/outside the allowed roots/);
  });

  it("requires git when configured", async () => {
    const root = await makeTemp();
    await expect(
      resolveWorkspace({ roots: [root], allowedRoots: [root], requireGit: true }),
    ).rejects.toThrow(/not inside a git repository/);
  });

  it("rejects the home directory and the filesystem root", async () => {
    const root = await makeTemp();
    await expect(
      resolveWorkspace({
        requested: os.homedir(),
        roots: [root],
        allowedRoots: ["*"],
        requireGit: false,
      }),
    ).rejects.toThrow(/home directory/);
    await expect(
      resolveWorkspace({ requested: "/", roots: [root], allowedRoots: ["*"], requireGit: false }),
    ).rejects.toThrow(/filesystem root/);
  });

  it("rejects missing directories and non-directories", async () => {
    const root = await makeTemp();
    await expect(
      resolveWorkspace({
        requested: path.join(root, "missing"),
        roots: [root],
        allowedRoots: [root],
        requireGit: false,
      }),
    ).rejects.toThrow(/does not exist/);

    const file = path.join(root, "file.txt");
    await fs.writeFile(file, "x");
    await expect(
      resolveWorkspace({ requested: file, roots: [root], allowedRoots: [root], requireGit: false }),
    ).rejects.toThrow(/not a directory/);
  });
});
