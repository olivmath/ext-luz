import { spawn } from "child_process";
import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { getCurrentSession } from "../auth/session";
import { errorMessage, isApiError } from "../errors";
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
        // Most common reason: nothing to commit. We *still* push so a
        // re-submit pushes any prior local commits to the fork.
        if (
          commit.stdout.includes("nothing to commit") ||
          commit.stderr.includes("nothing to commit")
        ) {
          log.info(
            `submit: nothing to commit on ${branch}; pushing existing HEAD`
          );
        } else {
          log.error(commit.stderr);
          vscode.window.showErrorMessage(
            `ext-luz: commit failed: ${commit.stderr}`
          );
          return;
        }
      }

      // The OS keychain may have a different GitHub identity cached
      // (typically the prof's), which gets the fork push rejected. We
      // bypass the credential helper by pushing to a one-shot URL that
      // carries the student's GitHub token inline. Token has `repo` scope
      // (set in auth/session.ts).
      progress.report({ message: `pushing origin ${branch}` });
      const auth = await getCurrentSession();
      if (!auth) {
        vscode.window.showErrorMessage(
          "ext-luz: sign in with GitHub to submit."
        );
        return;
      }
      const originUrl = await readOriginUrl(cwd);
      if (!originUrl) {
        vscode.window.showErrorMessage(
          "ext-luz: origin remote missing — was the session cloned correctly?"
        );
        return;
      }
      const authedUrl = withGithubToken(originUrl, auth.accessToken);
      if (!authedUrl) {
        vscode.window.showErrorMessage(
          `ext-luz: cannot push to non-GitHub remote ${originUrl}`
        );
        return;
      }
      const push = await git(
        ["push", authedUrl, `refs/heads/${branch}:refs/heads/${branch}`],
        cwd
      );
      if (push.code !== 0) {
        log.error(`submit: git push failed: ${push.stderr}`);
        vscode.window.showErrorMessage(
          `ext-luz: push failed — ${push.stderr.trim() || "see Output channel"}`
        );
        return;
      }
      // Set the local upstream once the push succeeded so future plain
      // `git push` from the terminal still tracks origin/<branch>.
      await git(
        ["branch", "--set-upstream-to", `origin/${branch}`, branch],
        cwd
      );
      log.info(`submit: pushed origin/${branch}`);

      const sha = await readHeadSha(cwd);
      const forkUrl = originUrl;

      progress.report({ message: "notifying classroom" });
      try {
        await apiCall("event-submit", {
          sessionId: session.sessionId,
          sha,
          branch_name: branch,
          fork_url: forkUrl,
        });
      } catch (err: unknown) {
        const detail = isApiError(err)
          ? `${err.status} ${err.message}`
          : errorMessage(err);
        log.error(`submit: event-submit failed: ${detail}`);
        vscode.window.showWarningMessage(
          `ext-luz: pushed to fork, but the classroom couldn't be notified — ${detail}`
        );
        return;
      }

      vscode.window.showInformationMessage(
        `ext-luz: submitted ${sha?.slice(0, 7) ?? "HEAD"} on \`${branch}\`.`
      );
    }
  );
}

async function readHeadSha(cwd: string): Promise<string | undefined> {
  const r = await git(["rev-parse", "HEAD"], cwd);
  if (r.code !== 0) return undefined;
  const sha = r.stdout.trim();
  return sha.length > 0 ? sha : undefined;
}

async function readOriginUrl(cwd: string): Promise<string | undefined> {
  const r = await git(["remote", "get-url", "origin"], cwd);
  if (r.code !== 0) return undefined;
  const url = r.stdout.trim();
  return url.length > 0 ? url : undefined;
}

/**
 * Rewrite a GitHub remote URL into an HTTPS URL with the access token
 * embedded as Basic-auth username `x-access-token`. Returns undefined
 * for non-GitHub remotes so submit can fail with a clear message.
 */
export function withGithubToken(
  originUrl: string,
  token: string
): string | undefined {
  // https://github.com/owner/repo(.git)?
  const https = originUrl.match(
    /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
  );
  if (https) {
    return `https://x-access-token:${token}@github.com/${https[1]}/${https[2]}.git`;
  }
  // git@github.com:owner/repo(.git)?
  const ssh = originUrl.match(
    /^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/
  );
  if (ssh) {
    return `https://x-access-token:${token}@github.com/${ssh[1]}/${ssh[2]}.git`;
  }
  // ssh://git@github.com/owner/repo(.git)?
  const sshProto = originUrl.match(
    /^ssh:\/\/git@github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?$/
  );
  if (sshProto) {
    return `https://x-access-token:${token}@github.com/${sshProto[1]}/${sshProto[2]}.git`;
  }
  return undefined;
}
