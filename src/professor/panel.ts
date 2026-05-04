import * as vscode from "vscode";
import {
  generateMockClassroom,
  MockClassroom,
  MockStudent,
  statusLabel,
} from "./mockData";

type Node =
  | { kind: "student"; student: MockStudent }
  | { kind: "file"; nick: string; filePath: string };

export class ProfessorTreeProvider
  implements vscode.TreeDataProvider<Node>
{
  private classroom: MockClassroom = generateMockClassroom();
  private readonly _onDidChange = new vscode.EventEmitter<
    Node | undefined | void
  >();
  readonly onDidChangeTreeData: vscode.Event<Node | undefined | void> =
    this._onDidChange.event;

  refresh(): void {
    this.classroom = generateMockClassroom();
    this._onDidChange.fire();
  }

  current(): MockClassroom {
    return this.classroom;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === "student") {
      return this.studentItem(node.student);
    }
    return this.fileItem(node.nick, node.filePath);
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      // Sort: attention-requested first, submitted next, then by lastEventAt desc
      const sorted = this.classroom.students.slice().sort((a, b) => {
        const rank = (s: MockStudent): number => {
          if (s.status === "attention-requested") return 0;
          if (s.status === "submitted") return 1;
          if (s.status === "tests-running") return 2;
          if (s.status === "typing") return 3;
          return 4;
        };
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return b.lastEventAt - a.lastEventAt;
      });
      return sorted.map((student) => ({ kind: "student", student }));
    }
    if (node.kind === "student") {
      const files = node.student.submittedFiles ?? [];
      return files.map((filePath) => ({
        kind: "file",
        nick: node.student.nick,
        filePath,
      }));
    }
    return [];
  }

  private studentItem(student: MockStudent): vscode.TreeItem {
    const collapsibleState =
      student.status === "submitted" && student.submittedFiles?.length
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None;

    const item = new vscode.TreeItem(
      `@${student.nick}`,
      collapsibleState
    );
    item.id = `student:${student.nick}`;
    item.contextValue =
      student.status === "attention-requested"
        ? "student-attention"
        : student.status === "submitted"
          ? "student-submitted"
          : "student";
    item.iconPath = vscode.Uri.parse(student.avatarUrl);
    item.description = describeStudent(student);
    item.tooltip = buildTooltip(student);
    return item;
  }

  private fileItem(nick: string, filePath: string): vscode.TreeItem {
    const item = new vscode.TreeItem(
      filePath,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = `file:${nick}:${filePath}`;
    item.iconPath = new vscode.ThemeIcon("git-compare");
    item.contextValue = "submittedFile";
    item.command = {
      command: "ext-luz.openStudentDiff",
      title: "Open diff",
      arguments: [nick, filePath],
    };
    return item;
  }
}

function describeStudent(s: MockStudent): string {
  const parts: string[] = [statusLabel(s.status)];
  if (s.passed !== undefined && s.total !== undefined) {
    parts.push(`${s.passed}/${s.total}`);
  }
  if (s.score !== undefined) {
    parts.push(`${s.score}/10`);
  }
  return parts.join("  ·  ");
}

function buildTooltip(s: MockStudent): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.isTrusted = true;
  md.supportHtml = true;
  md.appendMarkdown(`**@${s.nick}**\n\n`);
  md.appendMarkdown(`Status: ${statusLabel(s.status)}\n\n`);
  if (s.passed !== undefined && s.total !== undefined) {
    md.appendMarkdown(`Tests: ${s.passed}/${s.total}\n\n`);
  }
  if (s.score !== undefined) {
    md.appendMarkdown(`Score: ${s.score}/10\n\n`);
  }
  const ago = Math.max(0, Math.floor((Date.now() - s.lastEventAt) / 1000));
  md.appendMarkdown(`Last activity: ${ago}s ago\n`);
  return md;
}
