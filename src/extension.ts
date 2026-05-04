import * as vscode from "vscode";
import { installAuthContext } from "./auth/context";
import { getCurrentSession, initAuthSession } from "./auth/session";
import { installStatusBar } from "./auth/statusbar";
import { installAuthViewLabel } from "./auth/viewLabel";
import { registerCommands } from "./commands/register";
import { registerJoinUriHandler } from "./commands/sessionFlow";
import { handleRunRequest } from "./commands/runRequest";
import { HeartbeatController } from "./context/heartbeat";
import {
  ClassroomContextSync,
  refreshSessionContext,
} from "./context/sync";
import { discoverWorkspace } from "./forge/discovery";
import * as log from "./log";
import { registerDiffSupport } from "./professor/diff";
import {
  clearPendingIntent,
  isExpired,
  readPendingIntent,
} from "./professor/intent";
import { ProfessorTreeProvider } from "./professor/panel";
import * as profClass from "./professor/profClass";
import * as profStatus from "./professor/statusBar";
import * as session from "./session";
import * as attention from "./student/attention";
import { TestStatusTracker } from "./testStatus";
import { FoundryTreeProvider } from "./treeView";

interface ExtensionPackageJSON {
  version: string;
  [key: string]: unknown;
}

function packageJsonOf(
  extension: vscode.Extension<unknown>
): ExtensionPackageJSON {
  return extension.packageJSON as ExtensionPackageJSON;
}

let controller: vscode.TestController | undefined;
let treeProvider: FoundryTreeProvider | undefined;
let heartbeat: HeartbeatController | undefined;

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

  const statusTracker = new TestStatusTracker();
  context.subscriptions.push({ dispose: () => statusTracker.dispose() });

  heartbeat = new HeartbeatController();

  // Tell the package.json `when` clauses whether the current window is
  // hosting a session, so the views and toolbars swap accordingly.
  await refreshSessionContext();

  // If this workspace was opened as a session clone, drop the user
  // straight onto the ext-luz panel so the tests/dashboard are visible
  // without a manual click on the activity bar.
  if (session.isActiveInWorkspace()) {
    await vscode.commands.executeCommand("workbench.view.extension.ext-luz");
    heartbeat.start(context);
  }

  treeProvider = new FoundryTreeProvider(controller, statusTracker);
  const treeView = vscode.window.createTreeView("ext-luz.testTree", {
    treeDataProvider: treeProvider,
  });
  context.subscriptions.push(treeView);

  const professorProvider = new ProfessorTreeProvider();
  context.subscriptions.push(professorProvider);
  const classroomView = vscode.window.createTreeView("ext-luz.classroomTree", {
    treeDataProvider: professorProvider,
  });
  context.subscriptions.push(classroomView);

  // Dynamic view titles: surface the running build version. The activity
  // bar container already says "ext-luz" — VS Code joins them with " : "
  // so we keep the per-view title short to avoid `ext-luz: ext-luz vX`.
  const version = packageJsonOf(context.extension).version;
  const baseTitle = `v${version}`;
  treeView.title = baseTitle;
  const syncAuthLabel = installAuthViewLabel(context, treeView, baseTitle);
  classroomView.title = baseTitle;
  registerDiffSupport(context, professorProvider);

  const classroomSync = new ClassroomContextSync(
    classroomView,
    professorProvider,
    baseTitle
  );
  await classroomSync.refresh();

  controller.resolveHandler = async (item) => {
    if (item) return; // we discover everything up-front per workspace folder
    await discoverAll();
  };

  controller.createRunProfile(
    "Run",
    vscode.TestRunProfileKind.Run,
    async (request, token) => {
      if (!controller) return;
      await handleRunRequest(controller, statusTracker, request, token);
    },
    true
  );

  context.subscriptions.push(
    ...registerCommands({
      context,
      controller,
      statusTracker,
      professorProvider,
      heartbeat,
      classroomSync,
      syncAuthContext,
      syncStatusBar,
      syncAuthLabel,
      discoverAll,
    }),
    registerJoinUriHandler()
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

  // The Open/Clone branch of `createClass` reloads the window — pick
  // up where the prof left off if the intent is still fresh and they
  // are still authenticated.
  const intent = readPendingIntent(context);
  if (intent && !isExpired(intent)) {
    await clearPendingIntent(context);
    const auth = await getCurrentSession();
    if (auth) {
      await vscode.commands.executeCommand("ext-luz.createClass");
    }
  } else if (intent) {
    // Expired or malformed — clear so we don't keep checking.
    await clearPendingIntent(context);
  }
}

export function deactivate(): void {
  heartbeat?.dispose();
  heartbeat = undefined;
  log.dispose();
}

async function discoverAll(): Promise<void> {
  if (!controller) return;
  // Tests only appear once a student session is active in THIS workspace.
  // Finding a foundry.toml is not consent to enter student mode — the user
  // must explicitly Join (which clones into a target folder marked as the
  // session clonePath). Outside of that, keep the welcome view visible.
  if (!session.isActiveInWorkspace()) {
    log.debug(
      "discoverAll: skipping — no active session in this workspace"
    );
    controller.items.replace([]);
    treeProvider?.refresh();
    return;
  }
  const folders = vscode.workspace.workspaceFolders || [];
  await Promise.all(
    folders.map((folder) => discoverWorkspace(controller!, folder))
  );
  treeProvider?.refresh();
}
