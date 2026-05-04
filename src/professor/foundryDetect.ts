import { spawn } from "child_process";
import * as fs from "fs/promises";
import * as path from "path";
import * as vscode from "vscode";
import { parseRepoCoords } from "../repoCoords";

// Detection layer for the prof's `createClass` flow: figures out
// whether the active workspace is already a Foundry repo with a
// usable GitHub remote, so the command can skip the owner/repo
// prompt and only ask for a title.

export type FoundryRepoStatus =
  | { kind: "no-workspace" }
  | { kind: "no-foundry" }
  | { kind: "no-remote"; folderPath: string }
  | { kind: "non-github-remote"; folderPath: string; remoteUrl: string }
  | { kind: "unparseable-remote"; folderPath: string; remoteUrl: string }
  | {
      kind: "ok";
      folderPath: string;
      remoteUrl: string;
      coords: { owner: string; repo: string };
    };

export function isGitHubUrl(url: string): boolean {
  if (/^https?:\/\/github\.com\//.test(url)) return true;
  if (/^git@github\.com:/.test(url)) return true;
  if (/^ssh:\/\/git@github\.com\//.test(url)) return true;
  if (/^git:\/\/github\.com\//.test(url)) return true;
  return false;
}

export function parseGitHubRemote(
  url: string
): { owner: string; repo: string } | undefined {
  if (!isGitHubUrl(url)) return undefined;

  // Strip a trailing slash so `parseRepoCoords` patterns (which only
  // accept it on the https form) don't bail on ssh-style URLs.
  let normalized = url.replace(/\/$/, "");

  // Normalize `ssh://git@github.com/owner/repo(.git)?` into the
  // `git@github.com:owner/repo(.git)?` form that `parseRepoCoords`
  // already understands.
  const ssh = normalized.match(
    /^ssh:\/\/git@github\.com\/([\w.-]+\/[\w.-]+(?:\.git)?)$/
  );
  if (ssh) {
    normalized = `git@github.com:${ssh[1]}`;
  }

  // `git://github.com/owner/repo(.git)?` — translate directly into
  // owner/repo since `parseRepoCoords` doesn't recognize the proto.
  const gitProto = normalized.match(
    /^git:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?$/
  );
  if (gitProto) {
    return { owner: gitProto[1]!, repo: gitProto[2]! };
  }

  return parseRepoCoords(normalized);
}

export async function detectFoundryRepo(): Promise<FoundryRepoStatus> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) return { kind: "no-workspace" };

  const folderPath = folder.uri.fsPath;
  const foundryToml = path.join(folderPath, "foundry.toml");
  try {
    await fs.access(foundryToml);
  } catch {
    return { kind: "no-foundry" };
  }

  const remoteUrl = await getOriginRemote(folderPath);
  if (!remoteUrl) return { kind: "no-remote", folderPath };

  if (!isGitHubUrl(remoteUrl)) {
    return { kind: "non-github-remote", folderPath, remoteUrl };
  }

  const coords = parseGitHubRemote(remoteUrl);
  if (!coords) {
    return { kind: "unparseable-remote", folderPath, remoteUrl };
  }

  return { kind: "ok", folderPath, remoteUrl, coords };
}

function getOriginRemote(cwd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const proc = spawn("git", ["remote", "get-url", "origin"], { cwd });
    let stdout = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    // Drain stderr without buffering — git emits hints on missing
    // origin which we don't surface here.
    proc.stderr.resume();
    proc.on("error", () => {
      // git binary missing or unspawnable — treat as no remote
      resolve(undefined);
    });
    proc.on("close", (code) => {
      if (code !== 0) {
        resolve(undefined);
        return;
      }
      const trimmed = stdout.trim();
      if (!trimmed) {
        resolve(undefined);
        return;
      }
      resolve(trimmed);
    });
  });
}
