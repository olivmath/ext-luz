import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { getCurrentSession } from "../auth/session";
import { HeartbeatController } from "../context/heartbeat";
import { refreshSessionContext } from "../context/sync";
import { errorMessage, isApiError } from "../errors";
import * as log from "../log";
import { parseRepoCoords } from "../repoCoords";
import * as session from "../session";
import { cloneRepo, sessionsDir } from "../student/clone";
import { ensureFork } from "../student/fork";

interface SessionJoinResponse {
  baseRepo?: string;
  sessionId?: string;
}

interface ParsedJoin {
  id: string | undefined;
  repo: string | undefined;
}

export async function joinSession(): Promise<void> {
  const input = await vscode.window.showInputBox({
    title: "ext-luz — Join a class session",
    prompt: "Paste a vscode:// join link from the instructor.",
    placeHolder: "vscode://olivmath.ext-luz/join?id=...",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "URL is required";
      if (trimmed.startsWith("vscode://olivmath.ext-luz/join")) return null;
      return "Must be a vscode:// join link";
    },
  });
  if (!input) return;

  const trimmed = input.trim();
  const parsed = parseJoinUri(trimmed);
  if (!parsed?.id) {
    vscode.window.showErrorMessage(
      "ext-luz: join link missing 'id' — ask the instructor for a fresh link."
    );
    return;
  }

  await joinSessionWithId(parsed.id, parsed.repo);
}

function parseJoinUri(joinUri: string): ParsedJoin | undefined {
  try {
    const uri = vscode.Uri.parse(joinUri);
    const params = new URLSearchParams(uri.query);
    return {
      id: params.get("id") ?? undefined,
      repo: params.get("repo") ?? undefined,
    };
  } catch {
    return undefined;
  }
}

async function joinSessionWithId(
  sessionId: string,
  repoHint: string | undefined
): Promise<void> {
  // 1. Auth — required for both `session-join` and `ensureFork`.
  const auth = await getCurrentSession();
  if (!auth) {
    const choice = await vscode.window.showWarningMessage(
      "ext-luz: sign in with GitHub before joining.",
      "Sign in"
    );
    if (choice === "Sign in") {
      await vscode.commands.executeCommand("ext-luz.signIn");
    }
    return;
  }

  // 2. Hit the backend. The function validates the class and records the
  //    student's `joined` event. Falls back to the URL hint if the
  //    function isn't deployed yet.
  let baseRepo: string | undefined = repoHint;
  try {
    const r = await apiCall<SessionJoinResponse>("session-join", {
      sessionId,
    });
    if (r.baseRepo) baseRepo = r.baseRepo;
  } catch (err: unknown) {
    const detail = isApiError(err)
      ? `${err.status} ${err.message}`
      : errorMessage(err);
    log.error(`join: session-join failed: ${detail}`);
    if (!baseRepo) {
      vscode.window.showErrorMessage(`ext-luz: join failed — ${detail}`);
      return;
    }
    vscode.window.showWarningMessage(
      `ext-luz: backend unreachable, continuing with URL hint — ${detail}`
    );
  }

  if (!baseRepo) {
    vscode.window.showErrorMessage(
      "ext-luz: backend did not return a base repo and the join link had no 'repo' fallback."
    );
    return;
  }

  // 3. Fork (or skip if self-owned) and clone.
  const coords = parseRepoCoords(baseRepo);
  if (!coords) {
    vscode.window.showErrorMessage(
      `ext-luz: could not parse base repo: ${baseRepo}`
    );
    return;
  }

  let cloneUrl: string;
  try {
    const fork = await ensureFork({
      owner: coords.owner,
      repo: coords.repo,
      token: auth.accessToken,
      login: auth.login,
    });
    cloneUrl = fork.cloneUrl;
  } catch (err: unknown) {
    const msg = errorMessage(err);
    log.error(`join: ensureFork failed: ${msg}`);
    vscode.window.showErrorMessage(`ext-luz: fork failed — ${msg}`);
    return;
  }

  await joinSessionWithRepo(sessionId, cloneUrl);
}

async function joinSessionWithRepo(
  sessionId: string,
  cloneUrl: string
): Promise<void> {
  // Ask where to put the clone. Default to ~/ext-luz-sessions/, but let
  // the user pick anywhere — including their existing dev folder.
  const defaultDir = vscode.Uri.file(sessionsDir());
  await vscode.workspace.fs.createDirectory(defaultDir).then(
    () => undefined,
    () => undefined
  );
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    defaultUri: defaultDir,
    openLabel: "Clone here",
    title: "ext-luz — choose where to clone the session repo",
  });
  const pickedFolder = picked?.[0];
  if (!pickedFolder) return;
  const parentDir = pickedFolder.fsPath;

  const branchName = session.defaultBranchName(sessionId);

  let clonePath: string;
  try {
    const result = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "ext-luz — joining session",
        cancellable: false,
      },
      (progress) => cloneRepo(cloneUrl, sessionId, parentDir, progress)
    );
    clonePath = result.fsPath;
  } catch (err: unknown) {
    const msg = errorMessage(err);
    log.error(`clone failed: ${msg}`);
    vscode.window.showErrorMessage(`ext-luz: clone failed — ${msg}`);
    return;
  }

  await session.set({
    sessionId,
    repoUrl: cloneUrl,
    branchName,
    clonePath,
    joinedAt: Date.now(),
  });

  const choice = await vscode.window.showInformationMessage(
    `ext-luz: cloned to ${clonePath}. Open the session workspace now?`,
    "Open in This Window",
    "Open in New Window",
    "Later"
  );

  if (choice === "Open in This Window") {
    await vscode.commands.executeCommand(
      "vscode.openFolder",
      vscode.Uri.file(clonePath),
      false
    );
  } else if (choice === "Open in New Window") {
    await vscode.commands.executeCommand(
      "vscode.openFolder",
      vscode.Uri.file(clonePath),
      true
    );
  } else {
    await refreshSessionContext();
  }
}

export async function leaveSession(
  heartbeat: HeartbeatController,
  controller: vscode.TestController
): Promise<void> {
  const s = session.current();
  if (!s) {
    vscode.window.showInformationMessage("ext-luz: no active session.");
    return;
  }
  const choice = await vscode.window.showWarningMessage(
    `ext-luz: leave session ${s.sessionId}? The local clone at ${s.clonePath} will be kept.`,
    "Leave",
    "Cancel"
  );
  if (choice !== "Leave") return;
  await session.clear();
  heartbeat.dispose();
  await refreshSessionContext();
  // Drop discovered test items — without an active session the welcome
  // view should come back instead of stale tests staying on screen.
  controller.items.replace([]);
  vscode.window.showInformationMessage("ext-luz: session cleared.");
}

export function registerJoinUriHandler(): vscode.Disposable {
  return vscode.window.registerUriHandler({
    handleUri: async (uri) => {
      if (uri.path !== "/join") {
        log.warn(`ext-luz URI handler: unknown path ${uri.path}`);
        return;
      }
      const params = new URLSearchParams(uri.query);
      const sessionId = params.get("id");
      const repo = params.get("repo");
      if (!sessionId) {
        vscode.window.showErrorMessage(
          "ext-luz: join link missing 'id' parameter."
        );
        return;
      }
      await joinSessionWithId(sessionId, repo ?? undefined);
    },
  });
}
