import * as vscode from "vscode";
import { getCurrentSession } from "../auth/session";
import { errorMessage } from "../errors";
import * as log from "../log";
import { active as activeClass } from "./profClass";
import { ProfessorTreeProvider } from "./panel";

/**
 * Custom URI scheme used to surface raw GitHub file content to VS Code's
 * built-in `vscode.diff` command. Path format:
 *
 *   extluz-gh:/<owner>/<repo>/<ref>/<path>
 *
 * The provider fetches the raw bytes via the GitHub Contents API, with
 * the user's OAuth token. Cached aggressively because compare diffs are
 * read-only snapshots — students push, prof clicks, content for that
 * commit never changes.
 */
export const GH_SCHEME = "extluz-gh";

const GITHUB_API = "https://api.github.com";

interface RepoCoords {
  owner: string;
  repo: string;
}

let providerRef: GithubContentProvider | undefined;
let panelRef: ProfessorTreeProvider | undefined;

/**
 * Wire the diff support: registers a content provider for the
 * `extluz-gh:` scheme and stores a handle to the panel so the diff
 * command can resolve student fork metadata.
 */
export function registerDiffSupport(
  context: vscode.ExtensionContext,
  panel: ProfessorTreeProvider
): void {
  panelRef = panel;
  const provider = new GithubContentProvider();
  providerRef = provider;
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(GH_SCHEME, provider)
  );
}

class GithubContentProvider implements vscode.TextDocumentContentProvider {
  private readonly cache = new Map<string, string>();
  private readonly _onDidChange = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this._onDidChange.event;

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const key = uri.toString();
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;

    const parts = uri.path.replace(/^\//, "").split("/");
    if (parts.length < 4) {
      log.warn(`extluz-gh: bad uri ${uri.toString()}`);
      return "";
    }
    const owner = parts[0]!;
    const repo = parts[1]!;
    const ref = parts[2]!;
    const filePath = parts.slice(3).join("/");

    const session = await getCurrentSession();
    if (!session) {
      log.warn("extluz-gh: not authenticated");
      return "";
    }

    const url = `${GITHUB_API}/repos/${owner}/${repo}/contents/${encodeURIComponent(
      filePath
    ).replace(/%2F/g, "/")}?ref=${encodeURIComponent(ref)}`;
    log.debug(`extluz-gh: GET ${owner}/${repo}@${ref} ${filePath}`);
    try {
      const r = await fetch(url, {
        headers: {
          accept: "application/vnd.github.raw",
          authorization: `token ${session.accessToken}`,
          "x-github-api-version": "2022-11-28",
        },
      });
      if (r.status === 404) {
        log.debug(
          `extluz-gh: 404 ${owner}/${repo}@${ref} ${filePath} (treated as empty)`
        );
        this.cache.set(key, "");
        return "";
      }
      if (!r.ok) {
        const text = await r.text().catch(() => "");
        log.error(`extluz-gh: ${r.status} ${r.statusText}: ${text}`);
        return `// ext-luz: failed to load ${filePath} (${r.status})`;
      }
      const text = await r.text();
      this.cache.set(key, text);
      return text;
    } catch (err: unknown) {
      log.error(`extluz-gh: fetch failed: ${errorMessage(err)}`);
      return `// ext-luz: fetch failed for ${filePath}`;
    }
  }
}

/**
 * Open a side-by-side diff for `<file>` between the prof's base repo
 * (`main`) and the student's submission branch on their fork.
 */
export async function openStudentDiff(
  nick: string,
  filePath: string
): Promise<void> {
  if (!providerRef) {
    vscode.window.showErrorMessage(
      "ext-luz: diff provider not initialized."
    );
    return;
  }
  const cls = activeClass();
  const student = panelRef?.studentByNick(nick);
  if (!cls || !student || !student.forkUrl || !student.branchName) {
    vscode.window.showWarningMessage(
      `ext-luz: missing fork/branch metadata for @${nick}.`
    );
    return;
  }

  const baseRepo = parseRepo(cls.baseRepo);
  const fork = parseRepo(student.forkUrl);
  if (!baseRepo || !fork) {
    vscode.window.showErrorMessage(
      `ext-luz: could not parse repo coords (base=${cls.baseRepo}, fork=${student.forkUrl})`
    );
    return;
  }

  const left = vscode.Uri.from({
    scheme: GH_SCHEME,
    path: `/${baseRepo.owner}/${baseRepo.repo}/main/${filePath}`,
  });
  const right = vscode.Uri.from({
    scheme: GH_SCHEME,
    path: `/${fork.owner}/${fork.repo}/${student.branchName}/${filePath}`,
  });

  log.info(
    `diff: ${baseRepo.owner}/${baseRepo.repo}@main ↔ ${fork.owner}/${fork.repo}@${student.branchName} ${filePath}`
  );

  await vscode.commands.executeCommand(
    "vscode.diff",
    left,
    right,
    `${filePath} — base ↔ @${nick}`
  );
}

function parseRepo(input: string): RepoCoords | undefined {
  if (!input) return undefined;
  // Short form: owner/repo
  const short = input.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (short) return { owner: short[1]!, repo: short[2]! };

  // SSH form: git@github.com:owner/repo(.git)?
  const ssh = input.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (ssh) return { owner: ssh[1]!, repo: ssh[2]! };

  // HTTPS form: https://github.com/owner/repo(.git)?
  const https = input.match(
    /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
  );
  if (https) return { owner: https[1]!, repo: https[2]! };

  return undefined;
}
