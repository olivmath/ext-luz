import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

const KEY = "ext-luz.authenticated";

export function installAuthContext(ctx: vscode.ExtensionContext): () => Promise<void> {
  const sync = async (): Promise<void> => {
    const s = await getCurrentSession();
    await vscode.commands.executeCommand("setContext", KEY, !!s);
  };
  ctx.subscriptions.push(
    onDidChangeSession((e) => {
      if (e.provider.id === "github") sync();
    })
  );
  void sync();
  return sync;
}
