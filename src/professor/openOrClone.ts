import { spawn } from "child_process";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { errorMessage } from "../errors";
import * as log from "../log";
import { writePendingIntent } from "./intent";

// Branch executed when `createClassFlow` discovers the active workspace
// is not a Foundry repo (or no workspace at all). Lets the prof either
// open an existing folder or clone one from GitHub, then persists a
// pending intent so the command re-fires automatically after the
// resulting `vscode.openFolder` reload.

interface QuickPickAction extends vscode.QuickPickItem {
  run: (context: vscode.ExtensionContext) => Promise<void>;
}

export async function runOpenOrCloneFlow(
  context: vscode.ExtensionContext
): Promise<void> {
  const items: QuickPickAction[] = [
    {
      label: "$(folder-opened) Open existing folder",
      description: "Pick a Foundry repo already on disk",
      run: runOpenFolder,
    },
    {
      label: "$(repo-clone) Clone GitHub repo",
      description: "Clone owner/repo and open it",
      run: runCloneRepo,
    },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    title: "Create class — workspace not ready",
    placeHolder: "Pick how to bring the class repo into the workspace",
    ignoreFocusOut: true,
  });
  if (!picked) return;

  await picked.run(context);
}

async function runOpenFolder(context: vscode.ExtensionContext): Promise<void> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Open folder",
    title: "ext-luz — open class folder",
  });
  const folder = picked?.[0];
  if (!folder) return;

  await writePendingIntent(context, "createClass");
  await vscode.commands.executeCommand("vscode.openFolder", folder, false);
}

async function runCloneRepo(context: vscode.ExtensionContext): Promise<void> {
  const input = await vscode.window.showInputBox({
    title: "Create class — clone repo",
    prompt: "owner/repo or full git URL",
    placeHolder: "huntly/cpf-validator",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) return "Repository is required";
      const isShort = /^[\w.-]+\/[\w.-]+$/.test(trimmed);
      const isUrl = /^(https?:\/\/|git@|ssh:\/\/|git:\/\/)/.test(trimmed);
      if (!isShort && !isUrl)
        return "Use 'owner/repo' or a full git URL";
      return null;
    },
  });
  if (!input) return;

  const trimmed = input.trim();
  const cloneUrl = /^[\w.-]+\/[\w.-]+$/.test(trimmed)
    ? `https://github.com/${trimmed}.git`
    : trimmed;
  const repoName = repoNameFromUrl(cloneUrl);

  const defaultDir = vscode.Uri.file(classesDir());
  await vscode.workspace.fs.createDirectory(defaultDir).then(
    () => undefined,
    () => undefined
  );
  const pickedParent = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    defaultUri: defaultDir,
    openLabel: "Clone here",
    title: "ext-luz — choose where to clone the class repo",
  });
  const parent = pickedParent?.[0];
  if (!parent) return;
  const targetPath = path.join(parent.fsPath, repoName);

  let clonedPath: string;
  try {
    clonedPath = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "ext-luz — cloning class repo",
        cancellable: false,
      },
      (progress) => cloneInto(cloneUrl, targetPath, progress)
    );
  } catch (err: unknown) {
    const msg = errorMessage(err);
    log.error(`createClass clone failed: ${msg}`);
    vscode.window.showErrorMessage(`ext-luz: clone failed — ${msg}`);
    return;
  }

  await writePendingIntent(context, "createClass");
  await vscode.commands.executeCommand(
    "vscode.openFolder",
    vscode.Uri.file(clonedPath),
    false
  );
}

function classesDir(): string {
  return path.join(os.homedir(), "ext-luz-classes");
}

function repoNameFromUrl(url: string): string {
  const m = url.match(/\/([^\/]+?)(?:\.git)?\/?$/);
  return m?.[1] ?? "repo";
}

async function cloneInto(
  cloneUrl: string,
  targetPath: string,
  progress: vscode.Progress<{ message?: string; increment?: number }>
): Promise<string> {
  // Bail early if the target already exists — git would fail with a
  // less obvious message and we'd risk overwriting an unrelated repo.
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(targetPath));
    throw new Error(`target already exists: ${targetPath}`);
  } catch (err: unknown) {
    if (err instanceof Error && err.message.startsWith("target already exists")) {
      throw err;
    }
    // stat threw because the folder is absent — that's the happy path.
  }

  progress.report({ message: `Cloning ${cloneUrl}` });
  log.info(`createClass clone start: ${cloneUrl} → ${targetPath}`);

  return new Promise<string>((resolve, reject) => {
    const proc = spawn("git", ["clone", "--progress", cloneUrl, targetPath]);
    let stderr = "";
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => {
      stderr += chunk;
      const lastLine = chunk.trim().split(/\r|\n/).filter(Boolean).pop();
      if (lastLine) {
        progress.report({ message: lastLine });
        log.debug(`clone: ${lastLine}`);
      }
    });
    proc.on("error", (err: NodeJS.ErrnoException) => {
      log.error(`createClass clone spawn error: ${err.message}`);
      reject(err);
    });
    proc.on("close", (code: number | null) => {
      log.info(`createClass clone done: exit=${code} ${cloneUrl}`);
      if (code !== 0) {
        reject(new Error(`git clone exited ${code}\n${stderr}`));
        return;
      }
      resolve(targetPath);
    });
  });
}
