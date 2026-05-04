import { spawn } from "child_process";
import * as vscode from "vscode";
import * as log from "../log";
import { current as currentSession } from "../session";

interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

function git(args: readonly string[], cwd: string): Promise<GitResult> {
  return new Promise<GitResult>((resolve, reject) => {
    const proc = spawn("git", [...args], { cwd });
    let stdout = "";
    let stderr = "";
    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (c: string) => (stdout += c));
    proc.stderr.on("data", (c: string) => (stderr += c));
    proc.on("error", (err: NodeJS.ErrnoException) => reject(err));
    proc.on("close", (code: number | null) =>
      resolve({ code: code ?? -1, stdout, stderr })
    );
  });
}

export async function submit(): Promise<void> {
  const session = currentSession();
  if (!session) {
    vscode.window.showWarningMessage(
      "ext-luz: no active session. Join one first."
    );
    return;
  }
  const cwd = session.clonePath;
  const branch = session.branchName;

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "ext-luz — submitting",
    },
    async (progress) => {
      progress.report({ message: "switching to submission branch" });
      const head = await git(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
      if (head.code !== 0) {
        log.error(head.stderr);
        vscode.window.showErrorMessage(
          `ext-luz: not a git repo at ${cwd}.`
        );
        return;
      }
      if (head.stdout.trim() !== branch) {
        const checkout = await git(["checkout", "-B", branch], cwd);
        if (checkout.code !== 0) {
          log.error(checkout.stderr);
          vscode.window.showErrorMessage(
            `ext-luz: checkout failed: ${checkout.stderr}`
          );
          return;
        }
      }

      progress.report({ message: "staging changes" });
      await git(["add", "-A"], cwd);

      progress.report({ message: "committing" });
      const msg = `ext-luz submission @ ${new Date().toISOString()}`;
      const commit = await git(["commit", "-m", msg], cwd);

      if (commit.code !== 0) {
        // Most common reason: nothing to commit
        if (
          commit.stdout.includes("nothing to commit") ||
          commit.stderr.includes("nothing to commit")
        ) {
          vscode.window.showInformationMessage(
            `ext-luz: nothing to submit — no local changes since the last commit on \`${branch}\`.`
          );
          return;
        }
        log.error(commit.stderr);
        vscode.window.showErrorMessage(
          `ext-luz: commit failed: ${commit.stderr}`
        );
        return;
      }

      // v0.4.0 mock: do not push. Real push goes through the backend
      // (GitHub App / fork plumbing) in v0.7+.
      vscode.window.showInformationMessage(
        `ext-luz: submission committed locally on \`${branch}\`. ` +
          `Real backend push lands in v0.7+.`
      );
    }
  );
}
