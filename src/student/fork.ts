import { errorMessage } from "../errors";
import * as log from "../log";

export interface EnsureForkArgs {
  owner: string;
  repo: string;
  token: string;
  login: string;
}

export interface EnsureForkResult {
  cloneUrl: string;
  /** True when the authenticated user owns the source repo and no fork is needed. */
  isSelf: boolean;
}

interface GithubRepoResponse {
  clone_url?: string;
  html_url?: string;
  full_name?: string;
}

const GITHUB_API = "https://api.github.com";

/**
 * Idempotently ensure a fork of `owner/repo` exists under the authed
 * user. Strategy:
 *
 * 1. If the user owns the source repo already, skip the API call and
 *    return the source repo URL — GitHub returns 422 in that case
 *    ("can't fork yourself") and we want to bypass that altogether.
 * 2. POST `/repos/{owner}/{repo}/forks`. GitHub returns 202 (or 201)
 *    with the fork's metadata even when the fork already existed.
 * 3. On 422 (already-exists race or some odd state), fall back to
 *    `GET /repos/{login}/{repo}` to fetch the existing fork's URL.
 */
export async function ensureFork(
  args: EnsureForkArgs
): Promise<EnsureForkResult> {
  const { owner, repo, token, login } = args;

  if (owner.toLowerCase() === login.toLowerCase()) {
    const cloneUrl = `https://github.com/${owner}/${repo}.git`;
    log.info(`fork: self-owned ${owner}/${repo}, skipping fork API`);
    return { cloneUrl, isSelf: true };
  }

  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    authorization: `token ${token}`,
    "x-github-api-version": "2022-11-28",
  };

  log.info(`fork: POST ${owner}/${repo}/forks as @${login}`);
  const startedAt = Date.now();
  const r = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/forks`, {
    method: "POST",
    headers,
  });
  const ms = Date.now() - startedAt;
  log.debug(`fork: ← ${r.status} (${ms}ms)`);

  if (r.ok) {
    const body = (await r.json().catch(() => ({}))) as GithubRepoResponse;
    const cloneUrl =
      body.clone_url ?? `https://github.com/${login}/${repo}.git`;
    log.info(`fork: created/exists ${cloneUrl}`);
    return { cloneUrl, isSelf: false };
  }

  if (r.status === 422) {
    // Fork already exists from a prior run. Read it back from the
    // authed user's namespace.
    log.warn(
      `fork: 422 from POST forks; falling back to GET /repos/${login}/${repo}`
    );
    return await readExistingFork(login, repo, token);
  }

  const text = await r.text().catch(() => "");
  const msg = `fork: GitHub returned ${r.status} ${r.statusText}: ${text}`;
  log.error(msg);
  throw new Error(msg);
}

async function readExistingFork(
  login: string,
  repo: string,
  token: string
): Promise<EnsureForkResult> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    authorization: `token ${token}`,
    "x-github-api-version": "2022-11-28",
  };
  try {
    const r = await fetch(`${GITHUB_API}/repos/${login}/${repo}`, {
      method: "GET",
      headers,
    });
    if (r.ok) {
      const body = (await r.json().catch(() => ({}))) as GithubRepoResponse;
      const cloneUrl =
        body.clone_url ?? `https://github.com/${login}/${repo}.git`;
      log.info(`fork: existing ${cloneUrl}`);
      return { cloneUrl, isSelf: false };
    }
    const text = await r.text().catch(() => "");
    const msg = `fork: GET fallback returned ${r.status} ${r.statusText}: ${text}`;
    log.error(msg);
    throw new Error(msg);
  } catch (err: unknown) {
    log.error(`fork: GET fallback failed: ${errorMessage(err)}`);
    throw err;
  }
}
