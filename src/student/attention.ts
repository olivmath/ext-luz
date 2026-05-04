import * as vscode from "vscode";

let item: vscode.StatusBarItem | undefined;
let on = false;

export function init(context: vscode.ExtensionContext): void {
  item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100
  );
  item.command = "ext-luz.requestAttention";
  item.tooltip = "ext-luz: toggle attention request to the instructor";
  context.subscriptions.push(item);
  render();
  item.show();
}

function render(): void {
  if (!item) return;
  if (on) {
    item.text = "$(bell-dot) ext-luz: attention requested";
    item.backgroundColor = new vscode.ThemeColor(
      "statusBarItem.warningBackground"
    );
  } else {
    item.text = "$(bell) ext-luz";
    item.backgroundColor = undefined;
  }
}

export function toggle(): void {
  on = !on;
  render();
  vscode.window.showInformationMessage(
    on
      ? "ext-luz: attention requested. (Real broadcast in v0.7+.)"
      : "ext-luz: attention cleared."
  );
}

export function isOn(): boolean {
  return on;
}
