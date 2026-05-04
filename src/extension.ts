import * as vscode from "vscode";
import { discoverWorkspace } from "./forge/discovery";
import { runItem } from "./forge/runner";
import * as log from "./log";
import { FoundryTreeProvider, TreeNode } from "./treeView";

let controller: vscode.TestController | undefined;
let treeProvider: FoundryTreeProvider | undefined;

export async function activate(
  context: vscode.ExtensionContext
): Promise<void> {
  log.info("Activating ext-luz");

  controller = vscode.tests.createTestController("ext-luz", "Foundry");
  context.subscriptions.push(controller);

  treeProvider = new FoundryTreeProvider(controller);
  const treeView = vscode.window.createTreeView("ext-luz.testTree", {
    treeDataProvider: treeProvider,
  });
  context.subscriptions.push(treeView);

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
    vscode.commands.registerCommand("ext-luz.refresh", async () => {
      log.info("Manual refresh triggered");
      await discoverAll();
    }),
    vscode.commands.registerCommand(
      "ext-luz.runTest",
      async (node?: TreeNode) => {
        if (!controller) return;
        const target = node?.testItem;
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
    )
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
  if (!controller) return;
  const run = controller.createTestRun(request);

  const targets = collectTargets(controller, request);

  try {
    for (const item of targets) {
      if (token.isCancellationRequested) {
        run.skipped(item);
        continue;
      }
      try {
        await runItem(controller, item, run, token);
      } catch (err: any) {
        log.error(`runItem threw for ${item.id}: ${err.message || err}`);
        run.errored(
          item,
          new vscode.TestMessage(
            `Internal error: ${err.message || String(err)}`
          )
        );
      }
    }
  } finally {
    run.end();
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
