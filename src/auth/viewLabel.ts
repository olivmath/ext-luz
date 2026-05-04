import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

type WithDescription = { description?: string };

export function installAuthViewLabel(
  ctx: vscode.ExtensionContext,
  view: WithDescription
): () => Promise<void> {
  const sync = async (): Promise<void> => {
    const s = await getCurrentSession();
    if (s) {
      view.description = `@${s.login}`;
    } else {
      delete view.description;
    }
  };
  ctx.subscriptions.push(
    onDidChangeSession((e) => {
      if (e.provider.id === "github") void sync();
    })
  );
  void sync();
  return sync;
}
