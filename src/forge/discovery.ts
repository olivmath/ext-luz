import { spawn, SpawnOptionsWithoutStdio } from "child_process";
import * as path from "path";
import * as vscode from "vscode";
import * as log from "../log";
import {
  encodeContractId,
  encodePathId,
  encodeTestId,
  labelForPath,
} from "../tree";
import { configuredForgeBinary, fallbackForgePath } from "./binary";
import { parseForgeJson } from "./parser";

interface ForgeListJson {
  [filePath: string]: {
    [contract: string]: string[];
  };
}

const FN_REGEX =
  /^\s*function\s+(test\w+|invariant\w+|setUp|fuzz\w+)\s*\(/;

async function parseTestLines(
  fileUri: vscode.Uri
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  try {
    const bytes = await vscode.workspace.fs.readFile(fileUri);
    const text = new TextDecoder("utf-8").decode(bytes);
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = FN_REGEX.exec(lines[i]);
      if (m) result.set(m[1], i);
    }
  } catch (err: any) {
    log.warn(`Could not read ${fileUri.fsPath} for line ranges: ${err.message || err}`);
  }
  return result;
}

interface SpawnResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

function runForge(
  binary: string,
  args: string[],
  options: SpawnOptionsWithoutStdio
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const proc = spawn(binary, args, options);
    let stdout = "";
    let stderr = "";

    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => (stdout += chunk));
    proc.stderr.on("data", (chunk: string) => (stderr += chunk));

    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      resolve({ stdout, stderr, code });
    });
  });
}

async function runForgeWithFallback(
  scope: vscode.ConfigurationScope | undefined,
  args: string[],
  cwd: string
): Promise<SpawnResult> {
  const primary = configuredForgeBinary(scope);
  try {
    return await runForge(primary, args, { cwd });
  } catch (err: any) {
    if (err && err.code === "ENOENT") {
      const fallback = fallbackForgePath();
      log.warn(
        `forge binary "${primary}" not found, retrying with ${fallback}`
      );
      return await runForge(fallback, args, { cwd });
    }
    throw err;
  }
}

/**
 * Discover Foundry tests for a single workspace folder and populate them into
 * the controller. Items belonging to other folders are preserved.
 */
export async function discoverWorkspace(
  controller: vscode.TestController,
  folder: vscode.WorkspaceFolder
): Promise<void> {
  log.info(`Discovering tests in ${folder.uri.fsPath}`);

  let result: SpawnResult;
  try {
    result = await runForgeWithFallback(
      folder.uri,
      ["test", "--list", "--json"],
      folder.uri.fsPath
    );
  } catch (err: any) {
    log.error(`Failed to spawn forge: ${err && err.message ? err.message : err}`);
    clearFolderItems(controller, folder);
    return;
  }

  if (result.code !== 0) {
    log.error(
      `forge test --list exited with ${result.code}: ${result.stderr.trim()}`
    );
    clearFolderItems(controller, folder);
    return;
  }

  let parsed: ForgeListJson;
  try {
    parsed = parseForgeJson(result.stdout) as ForgeListJson;
  } catch (err: any) {
    log.error(`Failed to parse forge --list output: ${err.message || err}`);
    clearFolderItems(controller, folder);
    return;
  }

  await populateController(controller, folder, parsed);
}

function clearFolderItems(
  controller: vscode.TestController,
  folder: vscode.WorkspaceFolder
): void {
  const folderId = `folder:${folder.uri.toString()}`;
  controller.items.delete(folderId);
}

async function populateController(
  controller: vscode.TestController,
  folder: vscode.WorkspaceFolder,
  parsed: ForgeListJson
): Promise<void> {
  const folderId = `folder:${folder.uri.toString()}`;
  const folderItem = controller.createTestItem(
    folderId,
    folder.name,
    folder.uri
  );

  const pathItems: vscode.TestItem[] = [];

  for (const filePath of Object.keys(parsed).sort()) {
    const fileUri = vscode.Uri.file(path.join(folder.uri.fsPath, filePath));
    const pathItem = controller.createTestItem(
      encodePathId(filePath),
      labelForPath(filePath),
      fileUri
    );
    pathItem.description = filePath;

    const lineMap = await parseTestLines(fileUri);

    const contracts = parsed[filePath];
    for (const contract of Object.keys(contracts).sort()) {
      const contractItem = controller.createTestItem(
        encodeContractId(filePath, contract),
        contract,
        fileUri
      );

      for (const fn of contracts[contract].slice().sort()) {
        const cleanFn = fn.replace(/\(.*$/, "");
        const testItem = controller.createTestItem(
          encodeTestId(filePath, contract, cleanFn),
          cleanFn,
          fileUri
        );
        const line = lineMap.get(cleanFn);
        if (line !== undefined) {
          testItem.range = new vscode.Range(line, 0, line, 0);
        }
        contractItem.children.add(testItem);
      }

      pathItem.children.add(contractItem);
    }

    pathItems.push(pathItem);
  }

  for (const item of pathItems) {
    folderItem.children.add(item);
  }

  controller.items.add(folderItem);
}
