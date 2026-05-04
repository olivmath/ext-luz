import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

export function installStatusBar(ctx: vscode.ExtensionContext): () => Promise<void> {
  const item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    -100
  );
  item.command = "ext-luz.signOut";
  ctx.subscriptions.push(item);

  const sync = async (): Promise<void> => {
    const s = await getCurrentSession();
    if (s) {
      item.text = `$(github) @${s.login}`;
      item.tooltip = "ext-luz: click to sign out";
      item.show();
    } else {
      item.hide();
    }
  };

  ctx.subscriptions.push(
    onDidChangeSession((e) => {
      if (e.provider.id === "github") sync();
    })
  );
  void sync();
  return sync;
}
