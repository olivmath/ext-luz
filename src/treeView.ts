import * as vscode from "vscode";
import { decodeId } from "./tree";
import { TestStatus, TestStatusTracker } from "./testStatus";

export interface TreeNode {
  id: string;
  label: string;
  kind: "folder" | "path" | "contract" | "test";
  testItem: vscode.TestItem;
  children: () => vscode.TestItemCollection;
}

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
    const collapsibleState =
      node.kind === "test"
        ? vscode.TreeItemCollapsibleState.None
        : node.kind === "folder"
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed;

    const treeItem = new vscode.TreeItem(node.label, collapsibleState);
    treeItem.id = node.id;
    treeItem.contextValue = node.kind;

    if (node.kind === "path" && node.testItem.description) {
      treeItem.description = String(node.testItem.description);
    }

    const status =
      node.kind === "test"
        ? this.tracker.get(node.id)
        : this.tracker.aggregate(node.testItem);
    treeItem.iconPath = iconForNode(node.kind, status);

    if (node.kind === "test" && node.testItem.uri) {
      const range = node.testItem.range;
      const args: unknown[] = range
        ? [node.testItem.uri, { selection: range }]
        : [node.testItem.uri];
      treeItem.command = {
        command: "vscode.open",
        title: "Open",
        arguments: args,
      };
    } else if (node.kind === "path" && node.testItem.uri) {
      treeItem.command = {
        command: "vscode.open",
        title: "Open",
        arguments: [node.testItem.uri],
      };
    }

    return treeItem;
  }

  getChildren(node?: TreeNode): TreeNode[] {
    const collection = node ? node.children() : this.controller.items;
    return collectionToNodes(collection);
  }
}

function nodeFromItem(item: vscode.TestItem): TreeNode {
  const kind = kindForItem(item);
  return {
    id: item.id,
    label: item.label,
    kind,
    testItem: item,
    children: () => item.children,
  };
}

function kindForItem(item: vscode.TestItem): TreeNode["kind"] {
  if (item.id.startsWith("folder:")) return "folder";
  const decoded = decodeId(item.id);
  switch (decoded.kind) {
    case "path":
      return "path";
    case "contract":
      return "contract";
    case "test":
      return "test";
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
  kind: TreeNode["kind"],
  status: TestStatus
): vscode.ThemeIcon {
  // Status takes precedence whenever it isn't "idle".
  if (status !== "idle") {
    return iconForStatus(status, defaultIconId(kind));
  }
  return new vscode.ThemeIcon(defaultIconId(kind));
}

function defaultIconId(kind: TreeNode["kind"]): string {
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
