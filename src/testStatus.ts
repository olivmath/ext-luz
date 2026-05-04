import * as vscode from "vscode";

export type TestStatus =
  | "idle"
  | "running"
  | "passed"
  | "failed"
  | "skipped"
  | "errored";

/**
 * Per-TestItem status tracker. The native vscode.tests API drives the
 * Testing view, but our custom TreeView in the ext-luz panel needs its
 * own state because TreeView icons don't auto-update from a TestRun.
 */
export class TestStatusTracker {
  private readonly statuses = new Map<string, TestStatus>();
  private readonly _onDidChange = new vscode.EventEmitter<
    string | undefined
  >();
  readonly onDidChange: vscode.Event<string | undefined> =
    this._onDidChange.event;

  get(id: string): TestStatus {
    return this.statuses.get(id) ?? "idle";
  }

  set(id: string, status: TestStatus): void {
    this.statuses.set(id, status);
    this._onDidChange.fire(id);
  }

  setRecursive(item: vscode.TestItem, status: TestStatus): void {
    this.statuses.set(item.id, status);
    item.children.forEach((child) => this.setRecursive(child, status));
    this._onDidChange.fire(undefined);
  }

  resetForItem(item: vscode.TestItem): void {
    this.statuses.delete(item.id);
    item.children.forEach((child) => this.resetForItem(child));
    this._onDidChange.fire(undefined);
  }

  reset(): void {
    this.statuses.clear();
    this._onDidChange.fire(undefined);
  }

  /** Aggregate status for a node based on its descendants. */
  aggregate(item: vscode.TestItem): TestStatus {
    if (item.children.size === 0) {
      return this.get(item.id);
    }
    let hasRunning = false;
    let hasFailed = false;
    let hasErrored = false;
    let hasSkipped = false;
    let allPassed = true;
    let allIdle = true;

    item.children.forEach((child) => {
      const s = this.aggregate(child);
      if (s !== "idle") allIdle = false;
      if (s !== "passed") allPassed = false;
      if (s === "running") hasRunning = true;
      if (s === "failed") hasFailed = true;
      if (s === "errored") hasErrored = true;
      if (s === "skipped") hasSkipped = true;
    });

    if (hasRunning) return "running";
    if (hasErrored) return "errored";
    if (hasFailed) return "failed";
    if (allIdle) return "idle";
    if (allPassed) return "passed";
    if (hasSkipped) return "skipped";
    return "idle";
  }

  /**
   * Count leaf-level statuses across the given test items (recursing
   * into children). Used to summarize a run for the classroom event.
   */
  countLeaves(items: Iterable<vscode.TestItem>): {
    passed: number;
    total: number;
  } {
    let passed = 0;
    let total = 0;
    const visit = (item: vscode.TestItem): void => {
      if (item.children.size === 0) {
        total += 1;
        if (this.get(item.id) === "passed") passed += 1;
      } else {
        item.children.forEach((c) => visit(c));
      }
    };
    for (const it of items) visit(it);
    return { passed, total };
  }

  dispose(): void {
    this._onDidChange.dispose();
  }
}
