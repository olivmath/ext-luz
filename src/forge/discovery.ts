import { spawn, SpawnOptionsWithoutStdio } from "child_process";
import * as path from "path";
import * as vscode from "vscode";
import { errorMessage, isErrnoException } from "../errors";
import * as log from "../log";
import {
  encodeContractId,
  encodeFolderId,
  encodePathId,
  encodeTestId,
  labelForPath,
} from "../tree";
import { configuredForgeBinary, fallbackForgePath } from "./binary";
import { ForgeListJson, isForgeListJson } from "./json";
import { parseForgeJsonAs } from "./parser";

const FN_REGEX =
  /^\s*function\s+(test\w+|invariant\w+|setUp|fuzz\w+)\s*\(/;
const CONTRACT_REGEX = /^\s*(?:abstract\s+)?contract\s+(\w+)/;

interface ParsedSource {
  contracts: Map<string, number>; // contract name → line
  tests: Map<string, number>; // test fn name → line
}

async function parseTestSource(fileUri: vscode.Uri): Promise<ParsedSource> {
  const result: ParsedSource = {
    contracts: new Map(),
    tests: new Map(),
  };
  try {
    const bytes = await vscode.workspace.fs.readFile(fileUri);
    const text = new TextDecoder("utf-8").decode(bytes);
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line === undefined) continue;
      const cm = CONTRACT_REGEX.exec(line);
      if (cm && cm[1]) {
        result.contracts.set(cm[1], i);
        continue;
      }
      const fm = FN_REGEX.exec(line);
      if (fm && fm[1]) {
        result.tests.set(fm[1], i);
      }
    }
  } catch (err: unknown) {
    log.warn(
      `Could not read ${fileUri.fsPath} for line ranges: ${errorMessage(err)}`
    );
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
  } catch (err: unknown) {
    if (isErrnoException(err) && err.code === "ENOENT") {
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
  } catch (err: unknown) {
    log.error(`Failed to spawn forge: ${errorMessage(err)}`);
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
    parsed = parseForgeJsonAs(result.stdout, isForgeListJson, "forge --list");
  } catch (err: unknown) {
    log.error(`Failed to parse forge --list output: ${errorMessage(err)}`);
    clearFolderItems(controller, folder);
    return;
  }

  await populateController(controller, folder, parsed);
}

function clearFolderItems(
  controller: vscode.TestController,
  folder: vscode.WorkspaceFolder
): void {
  controller.items.delete(encodeFolderId(folder.uri.toString()));
}

async function populateController(
  controller: vscode.TestController,
  folder: vscode.WorkspaceFolder,
  parsed: ForgeListJson
): Promise<void> {
  const folderItem = controller.createTestItem(
    encodeFolderId(folder.uri.toString()),
    folder.name,
    folder.uri
  );

  const pathItems: vscode.TestItem[] = [];

  // File paths stay alphabetical (matches `ls`); contracts and tests
  // inside a file follow source order via parsed line numbers.
  for (const filePath of Object.keys(parsed).sort()) {
    const fileUri = vscode.Uri.file(path.join(folder.uri.fsPath, filePath));
    const pathItem = controller.createTestItem(
      encodePathId(filePath),
      labelForPath(filePath),
      fileUri
    );
    pathItem.description = filePath;

    const source = await parseTestSource(fileUri);

    const contracts = parsed[filePath];
    if (!contracts) continue;
    const contractNames = Object.keys(contracts).sort((a, b) => {
      const la = source.contracts.get(a) ?? Number.MAX_SAFE_INTEGER;
      const lb = source.contracts.get(b) ?? Number.MAX_SAFE_INTEGER;
      return la - lb;
    });

    for (const contract of contractNames) {
      const contractItem = controller.createTestItem(
        encodeContractId(filePath, contract),
        contract,
        fileUri
      );

      const fns = contracts[contract];
      if (!fns) continue;
      const sortedFns = fns.slice().sort((a, b) => {
        const cleanA = a.replace(/\(.*$/, "");
        const cleanB = b.replace(/\(.*$/, "");
        const la = source.tests.get(cleanA) ?? Number.MAX_SAFE_INTEGER;
        const lb = source.tests.get(cleanB) ?? Number.MAX_SAFE_INTEGER;
        return la - lb;
      });

      for (const fn of sortedFns) {
        const cleanFn = fn.replace(/\(.*$/, "");
        const testItem = controller.createTestItem(
          encodeTestId(filePath, contract, cleanFn),
          cleanFn,
          fileUri
        );
        const line = source.tests.get(cleanFn);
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
