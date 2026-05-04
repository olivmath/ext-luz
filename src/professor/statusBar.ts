import * as vscode from "vscode";
import { active as activeClass } from "./profClass";

let item: vscode.StatusBarItem | undefined;

export function init(context: vscode.ExtensionContext): void {
  item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    99
  );
  item.command = "ext-luz.classroom.focus";
  item.tooltip = "ext-luz: focar painel da turma";
  context.subscriptions.push(item);
  refresh();
}

export function refresh(): void {
  if (!item) return;
  const cls = activeClass();
  if (!cls) {
    item.hide();
    return;
  }
  item.text = `$(broadcast) Aula ao vivo · #${cls.classId}`;
  item.show();
}
