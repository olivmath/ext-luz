import * as vscode from "vscode";
import { ClassroomNode, ProfessorTreeProvider } from "../professor/panel";
import * as profClass from "../professor/profClass";
import * as profStatus from "../professor/statusBar";
import * as session from "../session";

export async function refreshSessionContext(): Promise<void> {
  const active = session.current() !== undefined;
  await vscode.commands.executeCommand(
    "setContext",
    "ext-luz.sessionActive",
    active
  );
}

export class ClassroomContextSync {
  constructor(
    private readonly view: vscode.TreeView<ClassroomNode>,
    private readonly provider: ProfessorTreeProvider,
    private readonly baseTitle: string
  ) {}

  async refresh(): Promise<void> {
    const cls = profClass.active();
    const active = cls !== undefined;
    await vscode.commands.executeCommand(
      "setContext",
      "ext-luz.classroomActive",
      active
    );
    if (cls) {
      this.view.title = cls.title;
      this.view.description = `#${cls.classId}`;
    } else {
      this.view.title = this.baseTitle;
      // VS Code's TreeView.description is `string | undefined` at runtime but
      // typed as `string?` — `delete` is the exactOptional-friendly clear.
      delete (this.view as { description?: string }).description;
    }
    await this.provider.setActiveClass(cls);
    profStatus.refresh();
  }
}
