import { ChildProcess, spawn } from "child_process";
import * as vscode from "vscode";
import * as log from "../log";
import { TestStatusTracker } from "../testStatus";
import { decodeId, filtersFromId } from "../tree";
import {
  configuredForgeArgs,
  configuredForgeBinary,
  fallbackForgePath,
} from "./binary";
import { parseForgeJson } from "./parser";

interface TestResultJson {
  status: string; // "Success" | "Failure" | "Skipped" | ...
  success?: boolean;
  reason?: string | null;
  counterexample?: {
    args?: unknown[];
    calldata?: string;
  } | null;
  decoded_logs?: string[] | null;
  duration?: { secs: number; nanos: number } | number;
}

interface ContractResultsJson {
  test_results: { [signature: string]: TestResultJson };
  duration?: { secs: number; nanos: number } | number;
}

interface ForgeRunJson {
  [contractKey: string]: ContractResultsJson;
}

function durationMs(d: TestResultJson["duration"]): number {
  if (!d) return 0;
  if (typeof d === "number") return d;
  return d.secs * 1000 + d.nanos / 1_000_000;
}

function findTestItem(
  root: vscode.TestItemCollection,
  predicate: (item: vscode.TestItem) => boolean
): vscode.TestItem | undefined {
  let found: vscode.TestItem | undefined;
  root.forEach((item) => {
    if (found) return;
    if (predicate(item)) {
      found = item;
      return;
    }
    const nested = findTestItem(item.children, predicate);
    if (nested) found = nested;
  });
  return found;
}

function workspaceFolderForItem(
  item: vscode.TestItem
): vscode.WorkspaceFolder | undefined {
  if (item.uri) {
    return vscode.workspace.getWorkspaceFolder(item.uri);
  }
  // Walk up to find a uri
  let parent: vscode.TestItem | undefined = item.parent;
  while (parent) {
    if (parent.uri) {
      return vscode.workspace.getWorkspaceFolder(parent.uri);
    }
    parent = parent.parent;
  }
  return (vscode.workspace.workspaceFolders || [])[0];
}

function markStarted(
  run: vscode.TestRun,
  item: vscode.TestItem,
  tracker: TestStatusTracker
): void {
  run.started(item);
  tracker.setRecursive(item, "running");
  item.children.forEach((child) => markStarted(run, child, tracker));
}

function buildAiPrompt(
  result: TestResultJson,
  contractKey: string,
  fnName: string
): string {
  const parts = [
    `My Solidity Foundry test \`${fnName}\` in \`${contractKey}\` failed.`,
    ``,
    `**Reason:**`,
    result.reason || "(no reason returned by forge)",
  ];
  if (result.counterexample) {
    parts.push(``, `**Counterexample:**`);
    if (result.counterexample.args) {
      parts.push(`- args: \`${JSON.stringify(result.counterexample.args)}\``);
    }
    if (result.counterexample.calldata) {
      parts.push(`- calldata: \`${result.counterexample.calldata}\``);
    }
  }
  if (result.decoded_logs && result.decoded_logs.length > 0) {
    parts.push(``, `**Logs:**`, "```", ...result.decoded_logs, "```");
  }
  parts.push(
    ``,
    `Please explain why the assertion failed and suggest a minimal fix to either the test or the production code. Reference the standard \`forge-std\` cheatcodes if relevant.`
  );
  return parts.join("\n");
}

function buildTestMessage(
  result: TestResultJson,
  contractKey: string,
  fnName: string
): vscode.TestMessage {
  const md = new vscode.MarkdownString();
  md.isTrusted = true;
  md.supportThemeIcons = true;

  md.appendMarkdown(`### $(error) ${fnName}\n\n`);
  md.appendMarkdown(`**Contract:** \`${contractKey}\`\n\n`);

  md.appendMarkdown(`**Reason**\n\n`);
  md.appendCodeblock(result.reason || "Test failed", "text");

  if (result.counterexample) {
    md.appendMarkdown(`\n**Counterexample**\n\n`);
    if (result.counterexample.args) {
      md.appendMarkdown(
        `- args: \`${JSON.stringify(result.counterexample.args)}\`\n`
      );
    }
    if (result.counterexample.calldata) {
      md.appendMarkdown(`- calldata: \`${result.counterexample.calldata}\`\n`);
    }
  }

  if (result.decoded_logs && result.decoded_logs.length > 0) {
    md.appendMarkdown(`\n**Logs**\n\n`);
    md.appendCodeblock(result.decoded_logs.join("\n"), "text");
  }

  // AI link — uses our `ext-luz.askAI` command which falls back to
  // copying the prompt to the clipboard if no chat extension is wired up.
  const prompt = buildAiPrompt(result, contractKey, fnName);
  const cmdArgs = encodeURIComponent(JSON.stringify([prompt]));
  md.appendMarkdown(
    `\n\n---\n\n[$(sparkle) Ask the VS Code AI to explain this failure](command:ext-luz.askAI?${cmdArgs})`
  );

  return new vscode.TestMessage(md);
}

function emitResults(
  controller: vscode.TestController,
  run: vscode.TestRun,
  parsed: ForgeRunJson,
  tracker: TestStatusTracker
): void {
  for (const contractKey of Object.keys(parsed)) {
    // contractKey looks like "test/Foo.t.sol:FooTest"
    const colon = contractKey.lastIndexOf(":");
    if (colon === -1) continue;
    const filePath = contractKey.slice(0, colon);
    const contract = contractKey.slice(colon + 1);

    const contractResults = parsed[contractKey];
    for (const signature of Object.keys(contractResults.test_results)) {
      const result = contractResults.test_results[signature];
      const fn = signature.replace(/\(.*$/, "");
      const ms = durationMs(result.duration);

      const item = findTestItem(controller.items, (candidate) => {
        const decoded = decodeId(candidate.id);
        return (
          decoded.kind === "test" &&
          decoded.filePath === filePath &&
          decoded.contract === contract &&
          decoded.fn === fn
        );
      });

      if (!item) {
        log.warn(`No TestItem found for ${contractKey}::${fn}`);
        continue;
      }

      const passed =
        result.success === true ||
        (result.status && result.status.toLowerCase() === "success");

      if (passed) {
        run.passed(item, ms);
        tracker.set(item.id, "passed");
      } else if (
        result.status &&
        result.status.toLowerCase() === "skipped"
      ) {
        run.skipped(item);
        tracker.set(item.id, "skipped");
      } else {
        run.failed(item, buildTestMessage(result, contractKey, fn), ms);
        tracker.set(item.id, "failed");
      }
    }
  }
}

export async function runItem(
  controller: vscode.TestController,
  item: vscode.TestItem,
  run: vscode.TestRun,
  token: vscode.CancellationToken,
  tracker: TestStatusTracker
): Promise<void> {
  const folder = workspaceFolderForItem(item);
  if (!folder) {
    run.errored(
      item,
      new vscode.TestMessage(`No workspace folder for ${item.id}`)
    );
    tracker.setRecursive(item, "errored");
    return;
  }

  // For folder roots, run with no filter; otherwise derive filters from the id.
  const isFolderRoot = item.id.startsWith("folder:");
  const filters = isFolderRoot ? [] : filtersFromId(item.id);
  const extraArgs = configuredForgeArgs(folder.uri);
  const args = ["test", ...filters, "--json", ...extraArgs];

  markStarted(run, item, tracker);

  let proc: ChildProcess;
  let binary = configuredForgeBinary(folder.uri);
  try {
    proc = spawn(binary, args, { cwd: folder.uri.fsPath });
  } catch (err: any) {
    const msg = `Failed to spawn forge: ${err.message || err}`;
    run.errored(item, new vscode.TestMessage(msg));
    tracker.setRecursive(item, "errored");
    return;
  }

  let stdout = "";
  let stderr = "";

  let killedByCancel = false;

  const cancelSub = token.onCancellationRequested(() => {
    killedByCancel = true;
    proc.kill("SIGTERM");
  });

  // Header so the user sees what we're invoking
  const header = `$ ${binary} ${args.join(" ")}\r\n`;
  run.appendOutput(header, undefined, item);
  log.info(`run: ${binary} ${args.join(" ")} (cwd=${folder.uri.fsPath})`);

  proc.stdout?.setEncoding("utf8");
  proc.stderr?.setEncoding("utf8");

  const result: {
    stdout: string;
    stderr: string;
    code: number | null;
    spawnError?: NodeJS.ErrnoException;
  } = await new Promise((resolve) => {
    proc.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
      run.appendOutput(chunk.replace(/\r?\n/g, "\r\n"), undefined, item);
    });
    proc.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
      run.appendOutput(chunk.replace(/\r?\n/g, "\r\n"), undefined, item);
    });
    proc.on("error", (err: NodeJS.ErrnoException) => {
      resolve({ stdout, stderr, code: null, spawnError: err });
    });
    proc.on("close", (code) => {
      resolve({ stdout, stderr, code });
    });
  });

  cancelSub.dispose();

  // Retry once with fallback path on ENOENT
  if (result.spawnError && result.spawnError.code === "ENOENT") {
    const fallback = fallbackForgePath();
    log.warn(`forge "${binary}" not found, retrying with ${fallback}`);
    binary = fallback;
    try {
      const retryProc = spawn(binary, args, { cwd: folder.uri.fsPath });
      let retryStdout = "";
      let retryStderr = "";
      retryProc.stdout?.setEncoding("utf8");
      retryProc.stderr?.setEncoding("utf8");
      const retryCancelSub = token.onCancellationRequested(() => {
        killedByCancel = true;
        retryProc.kill("SIGTERM");
      });
      run.appendOutput(`\r\n$ ${binary} ${args.join(" ")}\r\n`, undefined, item);
      const retryResult: {
        stdout: string;
        stderr: string;
        code: number | null;
      } = await new Promise((resolve, reject) => {
        retryProc.stdout?.on("data", (chunk: string) => {
          retryStdout += chunk;
          run.appendOutput(chunk.replace(/\r?\n/g, "\r\n"), undefined, item);
        });
        retryProc.stderr?.on("data", (chunk: string) => {
          retryStderr += chunk;
          run.appendOutput(chunk.replace(/\r?\n/g, "\r\n"), undefined, item);
        });
        retryProc.on("error", reject);
        retryProc.on("close", (code) =>
          resolve({ stdout: retryStdout, stderr: retryStderr, code })
        );
      });
      retryCancelSub.dispose();
      result.stdout = retryResult.stdout;
      result.stderr = retryResult.stderr;
      result.code = retryResult.code;
      result.spawnError = undefined;
    } catch (err: any) {
      const msg = `Failed to spawn forge: ${err.message || err}`;
      run.errored(item, new vscode.TestMessage(msg));
      tracker.setRecursive(item, "errored");
      return;
    }
  }

  if (result.spawnError) {
    const msg = `Failed to spawn forge: ${result.spawnError.message}`;
    log.error(msg);
    vscode.window.showErrorMessage(`ext-luz: ${msg}`);
    run.errored(item, new vscode.TestMessage(msg));
    tracker.setRecursive(item, "errored");
    return;
  }

  if (killedByCancel) {
    run.appendOutput("\r\n[ext-luz] cancelled by user (SIGTERM)\r\n", undefined, item);
    run.skipped(item);
    item.children.forEach((c) => run.skipped(c));
    tracker.setRecursive(item, "skipped");
    return;
  }

  // forge exits with non-zero when tests fail; that's expected. Only treat
  // missing JSON as a hard error.
  let parsed: ForgeRunJson;
  try {
    parsed = parseForgeJson(result.stdout) as ForgeRunJson;
  } catch (err: any) {
    const msg = `forge produced no parseable JSON (exit ${result.code}).`;
    log.error(`${msg}\nstderr:\n${result.stderr}`);
    vscode.window.showErrorMessage(
      `ext-luz: ${msg} See "ext-luz" Output channel for details.`
    );
    run.errored(
      item,
      new vscode.TestMessage(`${msg}\n\nstderr:\n${result.stderr}`)
    );
    tracker.setRecursive(item, "errored");
    return;
  }

  log.info(`run done (exit ${result.code}); parsing results`);
  emitResults(controller, run, parsed, tracker);
}
