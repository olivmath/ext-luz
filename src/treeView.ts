import * as vscode from "vscode";
import { current as currentSession, Session } from "./session";
import { TestStatus, TestStatusTracker } from "./testStatus";
import { decodeId } from "./tree";

export type TestKind = "folder" | "path" | "contract" | "test";

export interface TestNode {
  id: string;
  label: string;
  kind: TestKind;
  testItem: vscode.TestItem;
  children: () => vscode.TestItemCollection;
}

interface SessionHeaderNode {
  kind: "session-header";
  session: Session;
}

interface ScoreNode {
  kind: "score";
  passed: number;
  total: number;
}

interface EmptyTestsNode {
  kind: "empty-tests";
}

export type TreeNode =
  | TestNode
  | SessionHeaderNode
  | ScoreNode
  | EmptyTestsNode;

export class FoundryTreeProvider
  implements vscode.TreeDataProvider<TreeNode>
{
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<
    TreeNode | undefined | void
  >();
  readonly onDidChangeTreeData: vscode.Event<TreeNode | undefined | void> =
    this._onDidChangeTreeData.event;

  constructor(
    private readonly controller: vscode.TestController,
    private readonly tracker: TestStatusTracker
  ) {
    // Refresh the whole tree whenever any test status changes.
    // Targeted refreshes via fire(node) would be slightly faster but
    // require us to find the TreeNode for a given id; whole-tree
    // refresh is fine for the typical foundry workspace size.
    this.tracker.onDidChange(() => this._onDidChangeTreeData.fire());
  }

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    if (node.kind === "session-header") {
      return this.sessionHeaderItem(node.session);
    }
    if (node.kind === "score") {
      return this.scoreItem(node.passed, node.total);
    }
    if (node.kind === "empty-tests") {
      return this.emptyTestsItem();
    }

    const testNode = node;
    const collapsibleState =
      testNode.kind === "test"
        ? vscode.TreeItemCollapsibleState.None
        : testNode.kind === "folder"
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed;

    const treeItem = new vscode.TreeItem(testNode.label, collapsibleState);
    treeItem.id = testNode.id;
    treeItem.contextValue = testNode.kind;

    if (testNode.kind === "path" && testNode.testItem.description) {
      treeItem.description = String(testNode.testItem.description);
    }

    const status =
      testNode.kind === "test"
        ? this.tracker.get(testNode.id)
        : this.tracker.aggregate(testNode.testItem);
    treeItem.iconPath = iconForNode(testNode.kind, status);

    if (testNode.kind === "test" && testNode.testItem.uri) {
      const range = testNode.testItem.range;
      const args: unknown[] = range
        ? [testNode.testItem.uri, { selection: range }]
        : [testNode.testItem.uri];
      treeItem.command = {
        command: "vscode.open",
        title: "Open",
        arguments: args,
      };
    } else if (testNode.kind === "path" && testNode.testItem.uri) {
      treeItem.command = {
        command: "vscode.open",
        title: "Open",
        arguments: [testNode.testItem.uri],
      };
    }

    return treeItem;
  }

  getChildren(node?: TreeNode): TreeNode[] {
    if (node) {
      // Only TestNodes have children; session header / score / empty are leaves.
      if (
        node.kind === "session-header" ||
        node.kind === "score" ||
        node.kind === "empty-tests"
      ) {
        return [];
      }
      return collectionToNodes(node.children());
    }

    // Root level — inject student-session nodes when a session is active.
    const session = currentSession();
    const testNodes = collectionToNodes(this.controller.items);

    if (!session) return testNodes;

    const counts = countLeafTests(this.controller.items, this.tracker);
    const headerNodes: TreeNode[] = [
      { kind: "session-header", session },
      { kind: "score", passed: counts.passed, total: counts.total },
    ];

    if (testNodes.length === 0) {
      headerNodes.push({ kind: "empty-tests" });
      return headerNodes;
    }

    return [...headerNodes, ...testNodes];
  }

  private sessionHeaderItem(s: Session): vscode.TreeItem {
    const item = new vscode.TreeItem(
      s.repoUrl === "test://mock"
        ? "Mock session"
        : `Session #${s.sessionId}`,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = `session-header:${s.sessionId}`;
    item.description =
      s.repoUrl === "test://mock"
        ? "demo · no real repo"
        : s.repoUrl;
    item.iconPath = new vscode.ThemeIcon(
      "broadcast",
      new vscode.ThemeColor("charts.green")
    );
    item.tooltip = `Session: ${s.sessionId}\nRepo: ${s.repoUrl}\nBranch: ${s.branchName}\nClone: ${s.clonePath}`;
    item.contextValue = "session-header";
    return item;
  }

  private scoreItem(passed: number, total: number): vscode.TreeItem {
    const label =
      total === 0
        ? "No tests run yet"
        : `${passed}/${total} passing`;
    const item = new vscode.TreeItem(
      label,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = "score";
    item.contextValue = "score";
    item.iconPath = scoreIcon(passed, total);
    if (total > 0) {
      const pct = Math.round((passed / total) * 100);
      item.description = `${pct}%`;
    }
    return item;
  }

  private emptyTestsItem(): vscode.TreeItem {
    const item = new vscode.TreeItem(
      "No tests in this workspace",
      vscode.TreeItemCollapsibleState.None
    );
    item.id = "empty-tests";
    item.iconPath = new vscode.ThemeIcon("info");
    item.description = "open a foundry.toml folder";
    item.contextValue = "empty";
    return item;
  }
}

function countLeafTests(
  collection: vscode.TestItemCollection,
  tracker: TestStatusTracker
): { passed: number; total: number } {
  let passed = 0;
  let total = 0;
  collection.forEach((item) => {
    const decoded = decodeId(item.id);
    if (
      decoded.kind === "folder" ||
      decoded.kind === "path" ||
      decoded.kind === "contract"
    ) {
      const sub = countLeafTests(item.children, tracker);
      passed += sub.passed;
      total += sub.total;
    } else if (decoded.kind === "test") {
      total++;
      if (tracker.get(item.id) === "passed") passed++;
    }
  });
  return { passed, total };
}

function scoreIcon(passed: number, total: number): vscode.ThemeIcon {
  if (total === 0) return new vscode.ThemeIcon("circle-large-outline");
  if (passed === total)
    return new vscode.ThemeIcon(
      "pass-filled",
      new vscode.ThemeColor("testing.iconPassed")
    );
  if (passed === 0)
    return new vscode.ThemeIcon(
      "error",
      new vscode.ThemeColor("testing.iconFailed")
    );
  return new vscode.ThemeIcon(
    "circle-large-filled",
    new vscode.ThemeColor("testing.iconErrored")
  );
}

function nodeFromItem(item: vscode.TestItem): TestNode {
  const kind = kindForItem(item);
  return {
    id: item.id,
    label: item.label,
    kind,
    testItem: item,
    children: () => item.children,
  };
}

function kindForItem(item: vscode.TestItem): TestKind {
  const decoded = decodeId(item.id);
  switch (decoded.kind) {
    case "path":
      return "path";
    case "contract":
      return "contract";
    case "test":
      return "test";
    case "folder":
    case "root":
    default:
      return "folder";
  }
}

function collectionToNodes(
  collection: vscode.TestItemCollection
): TreeNode[] {
  const nodes: TreeNode[] = [];
  // Preserve insertion order from the controller — discovery sorts contracts
  // and tests by their line number so the tree matches the source file.
  collection.forEach((item) => nodes.push(nodeFromItem(item)));
  return nodes;
}

function iconForNode(
  kind: TestKind,
  status: TestStatus
): vscode.ThemeIcon {
  // Status takes precedence whenever it isn't "idle".
  if (status !== "idle") {
    return iconForStatus(status, defaultIconId(kind));
  }
  return new vscode.ThemeIcon(defaultIconId(kind));
}

function defaultIconId(kind: TestKind): string {
  switch (kind) {
    case "folder":
      return "folder";
    case "path":
      return "file-code";
    case "contract":
      return "symbol-class";
    case "test":
      return "beaker";
  }
}

function iconForStatus(
  status: TestStatus,
  fallback: string
): vscode.ThemeIcon {
  switch (status) {
    case "running":
      // No themeColor → renders in the default sidebar foreground (white in dark themes).
      return new vscode.ThemeIcon("loading~spin");
    case "passed":
      return new vscode.ThemeIcon(
        "pass-filled",
        new vscode.ThemeColor("testing.iconPassed")
      );
    case "failed":
      return new vscode.ThemeIcon(
        "error",
        new vscode.ThemeColor("testing.iconFailed")
      );
    case "errored":
      return new vscode.ThemeIcon(
        "warning",
        new vscode.ThemeColor("testing.iconErrored")
      );
    case "skipped":
      return new vscode.ThemeIcon(
        "circle-slash",
        new vscode.ThemeColor("testing.iconSkipped")
      );
    case "idle":
    default:
      return new vscode.ThemeIcon(fallback);
  }
}
