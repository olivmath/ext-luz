import { spawn } from "child_process";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import * as log from "../log";

export interface CloneResult {
  fsPath: string;
  uri: vscode.Uri;
}

export function sessionsDir(): string {
  return path.join(os.homedir(), "ext-luz-sessions");
}

function repoNameFromUrl(url: string): string {
  // Extract last path segment, strip .git
  const m = url.match(/\/([^\/]+?)(?:\.git)?\/?$/);
  return m?.[1] ?? "repo";
}

export function targetPathFor(
  repoUrl: string,
  sessionId: string,
  parentDir: string = sessionsDir()
): string {
  const repoName = repoNameFromUrl(repoUrl);
  return path.join(parentDir, `${repoName}-${sessionId}`);
}

/**
 * Clone a repo (typically the student's fork URL produced by
 * `ensureFork`) to `<parentDir>/<repoName>-<sessionId>` and return the
 * resolved path. Progress lines from `git clone --progress` flow into
 * the VS Code progress notification and the debug log.
 */
export async function cloneRepo(
  repoUrl: string,
  sessionId: string,
  parentDir: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>
): Promise<CloneResult> {
  const fsPath = targetPathFor(repoUrl, sessionId, parentDir);
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(parentDir));

  progress.report({ message: `Cloning ${repoUrl}` });
  log.info(`clone start: ${repoUrl} → ${fsPath}`);

  return new Promise<CloneResult>((resolve, reject) => {
    const proc = spawn("git", ["clone", "--progress", repoUrl, fsPath]);
    let stderr = "";
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      // git emits progress lines on stderr — surface the most recent
      const lastLine = chunk.trim().split(/\r|\n/).filter(Boolean).pop();
      if (lastLine) {
        progress.report({ message: lastLine });
        log.debug(`clone: ${lastLine}`);
      }
    });
    proc.on("error", (err: NodeJS.ErrnoException) => {
      log.error(`clone spawn error: ${err.message}`);
      reject(err);
    });
    proc.on("close", (code: number | null) => {
      log.info(`clone done: exit=${code} ${repoUrl}`);
      if (code !== 0) {
        reject(new Error(`git clone exited ${code}\n${stderr}`));
      } else {
        resolve({ fsPath, uri: vscode.Uri.file(fsPath) });
      }
    });
  });
}
