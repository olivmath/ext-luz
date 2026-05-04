import * as vscode from "vscode";
import { apiCall } from "./api/client";
import { installAuthContext } from "./auth/context";
import { initAuthSession, signIn, signOut } from "./auth/session";
import { installStatusBar } from "./auth/statusbar";
import { installAuthViewLabel } from "./auth/viewLabel";
import { errorMessage } from "./errors";
import { discoverWorkspace } from "./forge/discovery";
import { runItem } from "./forge/runner";
import * as log from "./log";
import {
  copyJoinUrl,
  createClassFlow,
  endClass,
} from "./professor/createClass";
import { openStudentDiff, registerMockDiff } from "./professor/diff";
import { ClassroomNode, ProfessorTreeProvider } from "./professor/panel";
import * as profClass from "./professor/profClass";
import * as profStatus from "./professor/statusBar";
import * as session from "./session";
import * as attention from "./student/attention";
import { cloneRepo, sessionsDir } from "./student/clone";
import { submit as submitSession } from "./student/submit";
import { TestStatusTracker } from "./testStatus";
import { FoundryTreeProvider, TreeNode } from "./treeView";

interface ExtensionPackageJSON {
  version: string;
  [key: string]: unknown;
}

function packageJsonOf(extension: vscode.Extension<unknown>): ExtensionPackageJSON {
  return extension.packageJSON as ExtensionPackageJSON;
}

let controller: vscode.TestController | undefined;
let treeProvider: FoundryTreeProvider | undefined;
let statusTracker: TestStatusTracker | undefined;
let professorProvider: ProfessorTreeProvider | undefined;
let classroomViewRef: vscode.TreeView<ClassroomNode> | undefined;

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
  }

  treeProvider = new FoundryTreeProvider(controller, statusTracker);
  const treeView = vscode.window.createTreeView("ext-luz.testTree", {
    treeDataProvider: treeProvider,
  });
  context.subscriptions.push(treeView);

  professorProvider = new ProfessorTreeProvider();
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
  registerMockDiff(context);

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
        const repo = new URLSearchParams(uri.query).get("repo");
        if (!repo) {
          vscode.window.showErrorMessage(
            "ext-luz: join link missing 'repo' parameter."
          );
          return;
        }
        await joinSessionWithRepo(repo);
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
  }
}

async function refreshSessionContext(): Promise<void> {
  // sessionActive == there is *any* active session in globalState. The
  // earlier `isActiveInWorkspace()` check (only true if the open
  // workspace folder matched session.clonePath) was too strict and
  // silently dropped the title-bar icons whenever the path comparison
  // tripped (e.g., normalized vs raw fsPath, mock session opened in a
  // window without a workspace folder, etc.).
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
  professorProvider?.refresh();
  profStatus.refresh();
}

async function joinSession(): Promise<void> {
  const input = await vscode.window.showInputBox({
    title: "ext-luz — Join a class session",
    prompt:
      "Paste a vscode:// join link from the instructor — or a git repo URL — or type 'test' for a mock session.",
    placeHolder: "vscode://olivmath.ext-luz/join?id=...",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "URL is required";
      if (trimmed === "test") return null;
      if (trimmed.startsWith("vscode://olivmath.ext-luz/join")) return null;
      if (!/^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(trimmed))
        return "Must be a vscode:// join link or a git URL";
      return null;
    },
  });
  if (!input) return;

  const trimmed = input.trim();

  // Mock shortcut — skip the folder picker and the actual clone; drop a
  // fake session in globalState so the title-bar swap (Submit / Leave)
  // and the rest of the wiring exercise as if a real session were active.
  if (trimmed === "test") {
    await joinMockSession();
    return;
  }

  let cloneUrl: string;
  if (trimmed.startsWith("vscode://olivmath.ext-luz/join")) {
    const extracted = repoFromJoinUri(trimmed);
    if (!extracted) {
      vscode.window.showErrorMessage(
        "ext-luz: join link missing 'repo' — ask the instructor for a fresh link."
      );
      return;
    }
    cloneUrl = extracted;
  } else {
    cloneUrl = trimmed;
  }

  await joinSessionWithRepo(cloneUrl);
}

async function joinMockSession(): Promise<void> {
  const currentFolder = vscode.workspace.workspaceFolders?.[0];
  await session.set({
    sessionId: "mock",
    repoUrl: "test://mock",
    branchName: "student/mock",
    clonePath: currentFolder?.uri.fsPath ?? "/tmp/ext-luz-mock-session",
    joinedAt: Date.now(),
  });
  await refreshSessionContext();
  await vscode.commands.executeCommand("workbench.view.extension.ext-luz");
  await new Promise((resolve) => setTimeout(resolve, 150));
  try {
    await vscode.commands.executeCommand("ext-luz.testTree.focus");
  } catch (err: unknown) {
    log.warn(`could not focus testTree: ${errorMessage(err)}`);
  }
  vscode.window.showInformationMessage(
    "ext-luz: mock student session active."
  );
}

function repoFromJoinUri(joinUri: string): string | undefined {
  try {
    const uri = vscode.Uri.parse(joinUri);
    const params = new URLSearchParams(uri.query);
    return params.get("repo") ?? undefined;
  } catch {
    return undefined;
  }
}

async function joinSessionWithRepo(cloneUrl: string): Promise<void> {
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

  const sessionId = session.generateId();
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
  await refreshSessionContext();
  vscode.window.showInformationMessage("ext-luz: session cleared.");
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
