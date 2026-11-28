import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NerdError } from "./errors";

export interface ResolveWorkspaceOptions {
  /** Requested workspace path (may be relative to the first available root). */
  requested?: string;
  /** Candidate roots from the MCP client (`roots/list`), env, or cwd. */
  roots: string[];
  /** Roots the server is allowed to operate under. `["*"]` disables the check. */
  allowedRoots: string[];
  requireGit: boolean;
}

export interface ResolvedWorkspace {
  path: string;
  gitRoot: string | null;
  warnings: string[];
}

function isInside(parent: string, candidate: string): boolean {
  return (
    candidate === parent ||
    candidate.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep)
  );
}

function hasGitSegment(candidate: string): boolean {
  return candidate.split(path.sep).includes(".git");
}

async function realpathIfExists(candidate: string): Promise<string> {
  try {
    return await fs.realpath(candidate);
  } catch {
    return path.resolve(candidate);
  }
}

export async function findGitRoot(start: string): Promise<string | null> {
  let current = start;
  while (true) {
    try {
      const stat = await fs.stat(path.join(current, ".git"));
      if (stat.isDirectory() || stat.isFile()) return current;
    } catch {
      // keep walking
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export async function resolveWorkspace(
  options: ResolveWorkspaceOptions,
): Promise<ResolvedWorkspace> {
  const warnings: string[] = [];
  const firstRoot = options.roots.find((root) => Boolean(root));
  const requested = options.requested?.trim();

  if (!requested && !firstRoot) {
    throw new NerdError(
      "workspace_not_found",
      "No workspace was provided and the MCP client exposed no roots.",
      {
        hint: "Pass an absolute `workspace` path, or configure CODEX_NERD_WORKSPACE.",
      },
    );
  }

  const candidate = requested
    ? path.isAbsolute(requested)
      ? requested
      : path.resolve(firstRoot ?? process.cwd(), requested)
    : path.resolve(firstRoot as string);

  let stat: Awaited<ReturnType<typeof fs.stat>>;
  try {
    stat = await fs.stat(candidate);
  } catch {
    throw new NerdError("workspace_not_found", `Workspace does not exist: ${candidate}`, {
      hint: "Create the directory first, or point `workspace` at an existing project.",
    });
  }
  if (!stat.isDirectory()) {
    throw new NerdError("workspace_not_found", `Workspace is not a directory: ${candidate}`);
  }

  const resolved = await fs.realpath(candidate);
  const home = await realpathIfExists(os.homedir());
  if (resolved === path.parse(resolved).root) {
    throw new NerdError(
      "workspace_not_allowed",
      "Refusing to use the filesystem root as a workspace.",
    );
  }
  if (resolved === home) {
    throw new NerdError(
      "workspace_not_allowed",
      "Refusing to use the home directory itself as a workspace.",
      { hint: "Point the session at a project subdirectory instead." },
    );
  }
  if (path.basename(resolved) === ".git" || hasGitSegment(resolved)) {
    throw new NerdError(
      "workspace_not_allowed",
      "Refusing to use a git metadata path as a workspace.",
    );
  }
  if (resolved !== path.resolve(candidate)) {
    warnings.push(`Workspace symlink resolved to ${resolved}.`);
  }

  if (!options.allowedRoots.includes("*")) {
    const allowed = await Promise.all(
      options.allowedRoots.map(async (root) => realpathIfExists(path.resolve(root))),
    );
    const isAllowed = allowed.some((root) => isInside(root, resolved));
    if (!isAllowed) {
      throw new NerdError(
        "workspace_not_allowed",
        `Workspace ${resolved} is outside the allowed roots.`,
        {
          hint: `Allowed roots: ${allowed.join(", ")}. Set CODEX_NERD_ALLOWED_ROOTS to add one.`,
        },
      );
    }
  }

  const gitRoot = await findGitRoot(resolved);
  if (!gitRoot) {
    if (options.requireGit) {
      throw new NerdError(
        "workspace_not_git",
        `Workspace is not inside a git repository: ${resolved}`,
        {
          hint: "Run this in a git project, or set CODEX_NERD_REQUIRE_GIT=0 to allow non-git directories.",
        },
      );
    }
    warnings.push("Workspace is not a git repository; Codex may refuse to run or write changes.");
  }

  return { path: resolved, gitRoot, warnings };
}
