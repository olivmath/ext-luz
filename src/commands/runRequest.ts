import * as vscode from "vscode";
import { errorMessage } from "../errors";
import { runItem } from "../forge/runner";
import * as log from "../log";
import * as session from "../session";
import { emitTestsEvent } from "../student/testsEvent";
import { TestStatusTracker } from "../testStatus";
import { TreeNode } from "../treeView";

export async function handleRunRequest(
  controller: vscode.TestController,
  statusTracker: TestStatusTracker,
  request: vscode.TestRunRequest,
  token: vscode.CancellationToken
): Promise<void> {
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
    if (active) {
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

export function testItemFromNode(
  node: TreeNode | undefined
): vscode.TestItem | undefined {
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

export function collectTargets(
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
