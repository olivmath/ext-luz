import { ChildProcess, spawn } from "child_process";
import * as vscode from "vscode";
import { errorMessage, isErrnoException } from "../errors";
import * as log from "../log";
import { TestStatusTracker } from "../testStatus";
import { decodeId, filtersFromId, isFolderId } from "../tree";
import {
  configuredForgeArgs,
  configuredForgeBinary,
  fallbackForgePath,
} from "./binary";
import {
  durationMs,
  ForgeContractResults,
  ForgeRunJson,
  ForgeTestResult,
  isForgeRunJson,
} from "./json";
import { parseForgeJsonAs } from "./parser";

interface SpawnOutcome {
  stdout: string;
  stderr: string;
  code: number | null;
  spawnError?: NodeJS.ErrnoException;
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
  if (item.uri) return vscode.workspace.getWorkspaceFolder(item.uri);

  let parent: vscode.TestItem | undefined = item.parent;
  while (parent) {
    if (parent.uri) return vscode.workspace.getWorkspaceFolder(parent.uri);
    parent = parent.parent;
  }
  return (vscode.workspace.workspaceFolders ?? [])[0];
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
  result: ForgeTestResult,
  contractKey: string,
  fnName: string
): string {
  const parts: string[] = [
    `My Solidity Foundry test \`${fnName}\` in \`${contractKey}\` failed.`,
    ``,
    `**Reason:**`,
    result.reason ?? "(no reason returned by forge)",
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
  result: ForgeTestResult,
  contractKey: string,
  fnName: string
): vscode.TestMessage {
  const md = new vscode.MarkdownString();
  md.isTrusted = true;
  md.supportThemeIcons = true;

  md.appendMarkdown(`### $(error) ${fnName}\n\n`);
  md.appendMarkdown(`**Contract:** \`${contractKey}\`\n\n`);

  md.appendMarkdown(`**Reason**\n\n`);
  md.appendCodeblock(result.reason ?? "Test failed", "text");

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

  const prompt = buildAiPrompt(result, contractKey, fnName);
  const cmdArgs = encodeURIComponent(JSON.stringify([prompt]));
  md.appendMarkdown(
    `\n\n---\n\n[$(sparkle) Ask the VS Code AI to explain this failure](command:ext-luz.askAI?${cmdArgs})`
  );

  return new vscode.TestMessage(md);
}

function emitContractResults(
  controller: vscode.TestController,
  run: vscode.TestRun,
  contractKey: string,
  contractResults: ForgeContractResults,
  tracker: TestStatusTracker
): void {
  // contractKey looks like "test/Foo.t.sol:FooTest"
  const colon = contractKey.lastIndexOf(":");
  if (colon === -1) return;
  const filePath = contractKey.slice(0, colon);
  const contract = contractKey.slice(colon + 1);

  for (const signature of Object.keys(contractResults.test_results)) {
    const result = contractResults.test_results[signature];
    if (!result) continue;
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

    const status = (result.status ?? "").toLowerCase();
    const passed = result.success === true || status === "success";

    if (passed) {
      run.passed(item, ms);
      tracker.set(item.id, "passed");
    } else if (status === "skipped") {
      run.skipped(item);
      tracker.set(item.id, "skipped");
    } else {
      run.failed(item, buildTestMessage(result, contractKey, fn), ms);
      tracker.set(item.id, "failed");
    }
  }
}

function emitResults(
  controller: vscode.TestController,
  run: vscode.TestRun,
  parsed: ForgeRunJson,
  tracker: TestStatusTracker
): void {
  for (const contractKey of Object.keys(parsed)) {
    const contractResults = parsed[contractKey];
    if (!contractResults) continue;
    emitContractResults(controller, run, contractKey, contractResults, tracker);
  }
}

interface RunForgeArgs {
  binary: string;
  args: readonly string[];
  cwd: string;
  run: vscode.TestRun;
  item: vscode.TestItem;
  token: vscode.CancellationToken;
  emitHeader: boolean;
}

interface RunForgeOutcome extends SpawnOutcome {
  killedByCancel: boolean;
}

async function streamForge({
  binary,
  args,
  cwd,
  run,
  item,
  token,
  emitHeader,
}: RunForgeArgs): Promise<RunForgeOutcome> {
  if (emitHeader) {
    run.appendOutput(`\r\n$ ${binary} ${args.join(" ")}\r\n`, undefined, item);
  } else {
    run.appendOutput(`$ ${binary} ${args.join(" ")}\r\n`, undefined, item);
  }
  log.info(`run: ${binary} ${args.join(" ")} (cwd=${cwd})`);

  let proc: ChildProcess;
  try {
    proc = spawn(binary, [...args], { cwd });
  } catch (err: unknown) {
    return {
      stdout: "",
      stderr: "",
      code: null,
      spawnError: isErrnoException(err)
        ? err
        : Object.assign(new Error(errorMessage(err)), { code: "EUNKNOWN" }),
      killedByCancel: false,
    };
  }

  proc.stdout?.setEncoding("utf8");
  proc.stderr?.setEncoding("utf8");

  let stdout = "";
  let stderr = "";
  let killedByCancel = false;

  const cancelSub = token.onCancellationRequested(() => {
    killedByCancel = true;
    proc.kill("SIGTERM");
  });

  try {
    return await new Promise<RunForgeOutcome>((resolve) => {
      proc.stdout?.on("data", (chunk: string) => {
        stdout += chunk;
        run.appendOutput(chunk.replace(/\r?\n/g, "\r\n"), undefined, item);
      });
      proc.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
        run.appendOutput(chunk.replace(/\r?\n/g, "\r\n"), undefined, item);
      });
      proc.on("error", (err: NodeJS.ErrnoException) => {
        resolve({
          stdout,
          stderr,
          code: null,
          spawnError: err,
          killedByCancel,
        });
      });
      proc.on("close", (code) => {
        resolve({ stdout, stderr, code, killedByCancel });
      });
    });
  } finally {
    cancelSub.dispose();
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

  const filters = isFolderId(item.id) ? [] : filtersFromId(item.id);
  const extraArgs = configuredForgeArgs(folder.uri);
  const args: readonly string[] = ["test", ...filters, "--json", ...extraArgs];

  markStarted(run, item, tracker);

  let binary = configuredForgeBinary(folder.uri);
  let outcome = await streamForge({
    binary,
    args,
    cwd: folder.uri.fsPath,
    run,
    item,
    token,
    emitHeader: false,
  });

  // Retry once with the fallback path on ENOENT.
  if (outcome.spawnError?.code === "ENOENT") {
    const fallback = fallbackForgePath();
    log.warn(`forge "${binary}" not found, retrying with ${fallback}`);
    binary = fallback;
    outcome = await streamForge({
      binary,
      args,
      cwd: folder.uri.fsPath,
      run,
      item,
      token,
      emitHeader: true,
    });
  }

  if (outcome.spawnError) {
    const msg = `Failed to spawn forge: ${outcome.spawnError.message}`;
    log.error(msg);
    vscode.window.showErrorMessage(`ext-luz: ${msg}`);
    run.errored(item, new vscode.TestMessage(msg));
    tracker.setRecursive(item, "errored");
    return;
  }

  if (outcome.killedByCancel) {
    run.appendOutput(
      "\r\n[ext-luz] cancelled by user (SIGTERM)\r\n",
      undefined,
      item
    );
    run.skipped(item);
    item.children.forEach((c) => run.skipped(c));
    tracker.setRecursive(item, "skipped");
    return;
  }

  // forge exits with non-zero when tests fail; that's expected. Only treat
  // missing JSON as a hard error.
  let parsed: ForgeRunJson;
  try {
    parsed = parseForgeJsonAs(outcome.stdout, isForgeRunJson, "forge run");
  } catch (err: unknown) {
    const msg = `forge produced no parseable JSON (exit ${outcome.code}): ${errorMessage(err)}.`;
    log.error(`${msg}\nstderr:\n${outcome.stderr}`);
    vscode.window.showErrorMessage(
      `ext-luz: ${msg} See "ext-luz" Output channel for details.`
    );
    run.errored(
      item,
      new vscode.TestMessage(`${msg}\n\nstderr:\n${outcome.stderr}`)
    );
    tracker.setRecursive(item, "errored");
    return;
  }

  log.info(`run done (exit ${outcome.code}); parsing results`);
  emitResults(controller, run, parsed, tracker);
}
