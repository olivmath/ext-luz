import * as vscode from "vscode";
import { decodeId } from "./tree";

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

  constructor(private readonly controller: vscode.TestController) {}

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
    treeItem.resourceUri = node.testItem.uri;

    if (node.kind === "path" && node.testItem.description) {
      treeItem.description = String(node.testItem.description);
    }

    treeItem.iconPath = iconForKind(node.kind);

    if (node.kind === "test" && node.testItem.uri) {
      // Clicking a test opens the source file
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
  collection.forEach((item) => nodes.push(nodeFromItem(item)));
  nodes.sort((a, b) => a.label.localeCompare(b.label));
  return nodes;
}

function iconForKind(kind: TreeNode["kind"]): vscode.ThemeIcon {
  switch (kind) {
    case "folder":
      return new vscode.ThemeIcon("folder");
    case "path":
      return new vscode.ThemeIcon("file-code");
    case "contract":
      return new vscode.ThemeIcon("symbol-class");
    case "test":
      return new vscode.ThemeIcon("beaker");
  }
}
