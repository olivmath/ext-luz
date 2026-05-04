import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

type ViewWithTitle = { title?: string };

export function installAuthViewLabel(
  ctx: vscode.ExtensionContext,
  view: ViewWithTitle,
  baseTitle: string
): () => Promise<void> {
  const sync = async (): Promise<void> => {
    const s = await getCurrentSession();
    view.title = s ? `${baseTitle} · @${s.login}` : baseTitle;
  };
  ctx.subscriptions.push(
    onDidChangeSession((e) => {
      if (e.provider.id === "github") void sync();
    })
  );
  void sync();
  return sync;
}
