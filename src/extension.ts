import * as vscode from "vscode";
import { apiCall } from "./api/client";
import { installAuthContext } from "./auth/context";
import {
  getCurrentSession,
  initAuthSession,
  signIn,
  signOut,
} from "./auth/session";
import { installStatusBar } from "./auth/statusbar";
import { installAuthViewLabel } from "./auth/viewLabel";
import { errorMessage, isApiError } from "./errors";
import { discoverWorkspace } from "./forge/discovery";
import { runItem } from "./forge/runner";
import * as log from "./log";
import {
  copyJoinUrl,
  createClassFlow,
  endClass,
} from "./professor/createClass";
import { openStudentDiff, registerDiffSupport } from "./professor/diff";
import { ClassroomNode, ProfessorTreeProvider } from "./professor/panel";
import * as profClass from "./professor/profClass";
import * as profStatus from "./professor/statusBar";
import * as session from "./session";
import * as attention from "./student/attention";
import { cloneRepo, sessionsDir } from "./student/clone";
import { ensureFork } from "./student/fork";
import { startHeartbeat } from "./student/heartbeat";
import { submit as submitSession } from "./student/submit";
import { emitTestsEvent } from "./student/testsEvent";
import { TestStatusTracker } from "./testStatus";
import { FoundryTreeProvider, TreeNode } from "./treeView";

interface ExtensionPackageJSON {
  version: string;
  [key: string]: unknown;
}

interface SessionJoinResponse {
  baseRepo?: string;
  sessionId?: string;
}

function packageJsonOf(extension: vscode.Extension<unknown>): ExtensionPackageJSON {
  return extension.packageJSON as ExtensionPackageJSON;
}

let controller: vscode.TestController | undefined;
let treeProvider: FoundryTreeProvider | undefined;
let statusTracker: TestStatusTracker | undefined;
let professorProvider: ProfessorTreeProvider | undefined;
let classroomViewRef: vscode.TreeView<ClassroomNode> | undefined;
let heartbeat: vscode.Disposable | undefined;

export async function activate(
  context: vscode.ExtensionContext
): Promise<void> {
  log.info("Activating ext-luz");

  initAuthSession(context);
  session.init(context);
  attention.init(context);
  profClass.init(context);
  // A persisted active class from a previous session would otherwise
  // drop the user into the classroom view on cold open — we want them
  // to land on the welcome (Create class / Join with link) every time
  // and explicitly opt back in via Recents (or Create class).
  await profClass.setActive(undefined);
  profStatus.init(context);

  const syncAuthContext = installAuthContext(context);
  const syncStatusBar = installStatusBar(context);

  controller = vscode.tests.createTestController("ext-luz", "Foundry");
  context.subscriptions.push(controller);

  statusTracker = new TestStatusTracker();
  context.subscriptions.push({ dispose: () => statusTracker?.dispose() });

  // Tell the package.json `when` clauses whether the current window is
  // hosting a session or a class, so the views and toolbars swap accordingly.
  await refreshSessionContext();
  await refreshClassroomContext();

  // If this workspace was opened as a session clone, drop the user
  // straight onto the ext-luz panel so the tests/dashboard are visible
  // without a manual click on the activity bar.
  if (session.isActiveInWorkspace()) {
    await vscode.commands.executeCommand("workbench.view.extension.ext-luz");
    syncHeartbeat(context);
  }

  treeProvider = new FoundryTreeProvider(controller, statusTracker);
  const treeView = vscode.window.createTreeView("ext-luz.testTree", {
    treeDataProvider: treeProvider,
  });
  context.subscriptions.push(treeView);

  professorProvider = new ProfessorTreeProvider();
  context.subscriptions.push(professorProvider);
  const classroomView = vscode.window.createTreeView("ext-luz.classroomTree", {
    treeDataProvider: professorProvider,
  });
  context.subscriptions.push(classroomView);
  classroomViewRef = classroomView;

  // Dynamic view titles: surface the running build version. The activity
  // bar container already says "ext-luz" — VS Code joins them with " : "
  // so we keep the per-view title short to avoid `ext-luz: ext-luz vX`.
  const version = packageJsonOf(context.extension).version;
  const baseTitle = `v${version}`;
  treeView.title = baseTitle;
  const syncAuthLabel = installAuthViewLabel(context, treeView, baseTitle);
  // Initial classroom title; updated dynamically by refreshClassroomContext.
  classroomView.title = baseTitle;
  registerDiffSupport(context, professorProvider);

  controller.resolveHandler = async (item) => {
    if (item) return; // we discover everything up-front per workspace folder
    await discoverAll();
  };

  controller.createRunProfile(
    "Run",
    vscode.TestRunProfileKind.Run,
    async (request, token) => {
      await handleRunRequest(request, token);
    },
    true
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("ext-luz.signIn", async () => {
      try {
        const s = await signIn();
        await syncAuthContext();
        await syncStatusBar();
        await syncAuthLabel();
        vscode.window.showInformationMessage(
          `ext-luz: signed in as @${s.login}`
        );
      } catch (err: unknown) {
        vscode.window.showErrorMessage(
          `ext-luz sign-in failed: ${errorMessage(err)}`
        );
      }
    }),
    vscode.commands.registerCommand("ext-luz.signOut", async () => {
      await signOut();
      await syncAuthContext();
      await syncStatusBar();
      await syncAuthLabel();
      vscode.window.showInformationMessage("ext-luz: signed out");
    }),
    vscode.commands.registerCommand("ext-luz.dev.ping", async () => {
      try {
        const r = await apiCall<{ ok: boolean; login: string }>(
          "session-create",
          {}
        );
        vscode.window.showInformationMessage(
          `ext-luz: api echo OK — login=${r.login}`
        );
      } catch (err: unknown) {
        vscode.window.showErrorMessage(
          `ext-luz api ping failed: ${errorMessage(err)}`
        );
      }
    }),
    vscode.commands.registerCommand("ext-luz.refresh", async () => {
      log.info("Manual refresh triggered");
      statusTracker?.reset();
      await discoverAll();
    }),
    vscode.commands.registerCommand(
      "ext-luz.runTest",
      async (node?: TreeNode) => {
        if (!controller) return;
        const target = testItemFromNode(node);
        if (!target) {
          vscode.window.showWarningMessage(
            "ext-luz: no test selected to run."
          );
          return;
        }
        const request = new vscode.TestRunRequest([target]);
        const tokenSource = new vscode.CancellationTokenSource();
        try {
          await handleRunRequest(request, tokenSource.token);
        } finally {
          tokenSource.dispose();
        }
      }
    ),
    vscode.commands.registerCommand("ext-luz.askAI", async (prompt: string) => {
      // Try the built-in Chat command first (Copilot Chat / VS Code AI).
      // If unavailable, copy the prompt to the clipboard and notify.
      try {
        await vscode.commands.executeCommand("workbench.action.chat.open", {
          query: prompt,
        });
      } catch {
        try {
          // Older VS Code / alternative chat extensions
          await vscode.commands.executeCommand(
            "workbench.panel.chat.view.copilot.focus"
          );
          await vscode.env.clipboard.writeText(prompt);
          vscode.window.showInformationMessage(
            "ext-luz: chat opened — prompt copied to clipboard, paste it in."
          );
        } catch {
          await vscode.env.clipboard.writeText(prompt);
          vscode.window.showInformationMessage(
            "ext-luz: no chat extension available. Failure prompt copied to clipboard."
          );
        }
      }
    }),
    vscode.commands.registerCommand("ext-luz.joinSession", () => joinSession()),
    vscode.commands.registerCommand("ext-luz.submit", () => submitSession()),
    vscode.commands.registerCommand("ext-luz.requestAttention", () =>
      attention.toggle()
    ),
    vscode.commands.registerCommand("ext-luz.leaveSession", () =>
      leaveSession()
    ),
    vscode.commands.registerCommand("ext-luz.classroom.refresh", () => {
      professorProvider?.refresh();
    }),
    vscode.commands.registerCommand("ext-luz.openRepo", async () => {
      await vscode.env.openExternal(
        vscode.Uri.parse("https://github.com/olivmath/ext-luz")
      );
    }),
    vscode.commands.registerCommand(
      "ext-luz.classroom.removeStudent",
      async (node?: ClassroomNode) => {
        const student = node?.kind === "student" ? node.student : undefined;
        const nick = student?.nick;
        const displayName = student?.displayName ?? nick;
        if (!nick) {
          vscode.window.showWarningMessage(
            "ext-luz: no student selected."
          );
          return;
        }
        const choice = await vscode.window.showWarningMessage(
          `Remove @${displayName} from the class?`,
          { modal: false },
          "Remove",
          "Cancel"
        );
        if (choice !== "Remove") return;
        professorProvider?.removeStudent(nick);
        vscode.window.showInformationMessage(
          `ext-luz: @${displayName} removed.`
        );
      }
    ),
    vscode.commands.registerCommand(
      "ext-luz.openStudentDiff",
      (nick: string, filePath: string) => openStudentDiff(nick, filePath)
    ),
    vscode.commands.registerCommand("ext-luz.classroom.focus", async () => {
      await vscode.commands.executeCommand(
        "workbench.view.extension.ext-luz"
      );
    }),
    vscode.commands.registerCommand("ext-luz.classroom.setFilter", async () => {
      const q = await vscode.window.showInputBox({
        title: "Filter students",
        prompt: "Free text (nick, display name, status)",
        value: "",
        ignoreFocusOut: true,
      });
      if (q === undefined) return;
      professorProvider?.setFilter(q);
    }),
    vscode.commands.registerCommand("ext-luz.createClass", async () => {
      const cls = await createClassFlow();
      await refreshClassroomContext();
      if (cls) {
        // Reveal the classroom view. Two-step:
        //   1. Open the ext-luz container so the panel becomes visible.
        //   2. After a small delay, focus the classroom view (the `when`
        //      clause needs a tick to re-evaluate after setContext).
        await vscode.commands.executeCommand(
          "workbench.view.extension.ext-luz"
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
        try {
          await vscode.commands.executeCommand(
            "ext-luz.classroomTree.focus"
          );
        } catch (err: unknown) {
          log.warn(`could not focus classroomTree: ${errorMessage(err)}`);
        }
      }
    }),
    vscode.commands.registerCommand("ext-luz.copyJoinUrl", async () => {
      const cls = profClass.active();
      if (!cls) {
        vscode.window.showInformationMessage(
          "ext-luz: sem aula ativa pra copiar link."
        );
        return;
      }
      await copyJoinUrl(cls);
    }),
    vscode.commands.registerCommand("ext-luz.endClass", async () => {
      const cls = profClass.active();
      if (!cls) return;
      await endClass(cls);
      await refreshClassroomContext();
    }),
    vscode.commands.registerCommand(
      "ext-luz.openClass",
      async (classId: string) => {
        const cls = profClass.recents().find((c) => c.classId === classId);
        if (!cls) {
          vscode.window.showWarningMessage(
            `ext-luz: class #${classId} is not in recent.`
          );
          return;
        }
        await profClass.setActive({ ...cls, createdAt: Date.now() });
        await refreshClassroomContext();
        vscode.window.showInformationMessage(
          `ext-luz: class #${classId} reopened.`
        );
      }
    ),
  );

  context.subscriptions.push(
    vscode.window.registerUriHandler({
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
    })
  );

  // File watcher: re-discover when test files change
  const watcher = vscode.workspace.createFileSystemWatcher("**/*.t.sol");
  context.subscriptions.push(
    watcher,
    watcher.onDidCreate(() => discoverAll()),
    watcher.onDidDelete(() => discoverAll()),
    watcher.onDidChange(() => discoverAll())
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration("ext-luz.forgeBinary") ||
        e.affectsConfiguration("ext-luz.forgeArgs")
      ) {
        log.info("forge configuration changed, re-discovering");
        discoverAll();
      }
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => discoverAll())
  );

  // Trigger initial discovery
  await discoverAll();
}

export function deactivate(): void {
  if (heartbeat) {
    heartbeat.dispose();
    heartbeat = undefined;
  }
  log.dispose();
}

async function discoverAll(): Promise<void> {
  if (!controller) return;
  const folders = vscode.workspace.workspaceFolders || [];
  await Promise.all(
    folders.map((folder) => discoverWorkspace(controller!, folder))
  );
  treeProvider?.refresh();
}

async function handleRunRequest(
  request: vscode.TestRunRequest,
  token: vscode.CancellationToken
): Promise<void> {
  if (!controller || !statusTracker) return;
  const run = controller.createTestRun(request);

  const targets = collectTargets(controller, request);

  // Reset only the items we're about to run, not the whole tracker —
  // unrelated tests should keep their last-known status icon.
  for (const item of targets) {
    statusTracker.resetForItem(item);
  }

  const startedAt = Date.now();
  try {
    for (const item of targets) {
      if (token.isCancellationRequested) {
        run.skipped(item);
        statusTracker.setRecursive(item, "skipped");
        continue;
      }
      try {
        await runItem(controller, item, run, token, statusTracker);
      } catch (err: unknown) {
        const msg = errorMessage(err);
        log.error(`runItem threw for ${item.id}: ${msg}`);
        run.errored(
          item,
          new vscode.TestMessage(`Internal error: ${msg}`)
        );
        statusTracker.setRecursive(item, "errored");
      }
    }
  } finally {
    run.end();
    // After the run completes, surface the aggregate score to the
    // classroom event stream so the prof's panel updates live.
    const active = session.current();
    if (active && statusTracker) {
      const { passed, total } = statusTracker.countLeaves(targets);
      if (total > 0) {
        emitTestsEvent({
          sessionId: active.sessionId,
          passed,
          total,
          durationMs: Date.now() - startedAt,
        });
      }
    }
  }
}

async function refreshSessionContext(): Promise<void> {
  // sessionActive == there is *any* active session in globalState.
  const active = session.current() !== undefined;
  await vscode.commands.executeCommand(
    "setContext",
    "ext-luz.sessionActive",
    active
  );
}

async function refreshClassroomContext(): Promise<void> {
  const cls = profClass.active();
  const active = cls !== undefined;
  await vscode.commands.executeCommand(
    "setContext",
    "ext-luz.classroomActive",
    active
  );
  if (classroomViewRef) {
    if (cls) {
      // Class title takes the prominent header slot — VS Code shows it as
      // "EXT-LUZ: <CLASS NAME>". Drop the version string here so the
      // class name reads as a real title.
      classroomViewRef.title = cls.title;
      classroomViewRef.description = `#${cls.classId}`;
    } else {
      const ext = vscode.extensions.getExtension("olivmath.ext-luz");
      const version = ext ? packageJsonOf(ext).version : "";
      classroomViewRef.title = version ? `v${version}` : "";
      // VS Code's TreeView.description is `string | undefined` at runtime but
      // typed as `string?` — `delete` is the exactOptional-friendly clear.
      delete (classroomViewRef as { description?: string }).description;
    }
  }
  if (professorProvider) {
    await professorProvider.setActiveClass(cls);
  }
  profStatus.refresh();
}

async function joinSession(): Promise<void> {
  const input = await vscode.window.showInputBox({
    title: "ext-luz — Join a class session",
    prompt:
      "Paste a vscode:// join link from the instructor.",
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

interface ParsedJoin {
  id: string | undefined;
  repo: string | undefined;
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
      vscode.window.showErrorMessage(
        `ext-luz: join failed — ${detail}`
      );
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

interface RepoCoords {
  owner: string;
  repo: string;
}

function parseRepoCoords(input: string): RepoCoords | undefined {
  const short = input.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (short) return { owner: short[1]!, repo: short[2]! };

  const ssh = input.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (ssh) return { owner: ssh[1]!, repo: ssh[2]! };

  const https = input.match(
    /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/
  );
  if (https) return { owner: https[1]!, repo: https[2]! };

  return undefined;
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

async function leaveSession(): Promise<void> {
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
  if (heartbeat) {
    heartbeat.dispose();
    heartbeat = undefined;
  }
  await refreshSessionContext();
  vscode.window.showInformationMessage("ext-luz: session cleared.");
}

/**
 * Start the typing heartbeat for the active session if not already
 * running. Adding it to `subscriptions` ensures cleanup on deactivate.
 */
function syncHeartbeat(context: vscode.ExtensionContext): void {
  const s = session.current();
  if (!s) return;
  if (heartbeat) return;
  heartbeat = startHeartbeat(s.sessionId);
  context.subscriptions.push(heartbeat);
}

function testItemFromNode(node: TreeNode | undefined): vscode.TestItem | undefined {
  if (!node) return undefined;
  switch (node.kind) {
    case "folder":
    case "path":
    case "contract":
    case "test":
      return node.testItem;
    default:
      return undefined;
  }
}

function collectTargets(
  controller: vscode.TestController,
  request: vscode.TestRunRequest
): vscode.TestItem[] {
  const excluded = new Set<string>();
  request.exclude?.forEach((item) => excluded.add(item.id));

  const includes: vscode.TestItem[] = [];
  if (request.include && request.include.length > 0) {
    request.include.forEach((item) => {
      if (!excluded.has(item.id)) includes.push(item);
    });
  } else {
    controller.items.forEach((item) => {
      if (!excluded.has(item.id)) includes.push(item);
    });
  }

  return includes;
}
