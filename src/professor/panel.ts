import * as vscode from "vscode";
import { MOCK_REPO } from "./createClass";
import {
  generateMockClassroom,
  MockClassroom,
  MockStudent,
  statusLabel,
  SubmittedFile,
} from "./mockData";
import {
  active as activeClass,
  ProfClass,
  relativeTime,
} from "./profClass";

export type ClassroomNode =
  | { kind: "header"; label: string; description: string }
  | { kind: "filter"; query: string }
  | { kind: "student"; student: MockStudent }
  | { kind: "branch"; nick: string; branchName: string; commits: number; sha: string }
  | { kind: "file"; nick: string; file: SubmittedFile }
  | { kind: "recent"; cls: ProfClass }
  | { kind: "waiting" };

type Node = ClassroomNode;

function isMockClass(cls: ProfClass): boolean {
  return cls.classId === "mock" || cls.baseRepo === MOCK_REPO;
}

export class ProfessorTreeProvider
  implements vscode.TreeDataProvider<Node>
{
  // The mock classroom is only consulted when the active class is the
  // demo `admin/test` shortcut. Generated lazily on first read.
  private classroom: MockClassroom = generateMockClassroom();
  private filterQuery: string = "";
  private readonly _onDidChange = new vscode.EventEmitter<
    Node | undefined | void
  >();
  readonly onDidChangeTreeData: vscode.Event<Node | undefined | void> =
    this._onDidChange.event;

  refresh(): void {
    this.classroom = generateMockClassroom();
    this._onDidChange.fire();
  }

  setFilter(q: string): void {
    this.filterQuery = q.toLowerCase();
    this._onDidChange.fire();
  }

  removeStudent(nick: string): void {
    this.classroom = {
      ...this.classroom,
      students: this.classroom.students.filter((s) => s.nick !== nick),
    };
    this._onDidChange.fire();
  }

  current(): MockClassroom {
    return this.classroom;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.kind) {
      case "header":
        return this.headerItem(node.label, node.description);
      case "filter":
        return this.filterItem(node.query);
      case "student":
        return this.studentItem(node.student);
      case "branch":
        return this.branchItem(node);
      case "file":
        return this.fileItem(node.nick, node.file);
      case "recent":
        return this.recentItem(node.cls);
      case "waiting":
        return this.waitingItem();
    }
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      return this.rootNodes();
    }
    if (node.kind === "student") {
      return this.studentChildren(node.student);
    }
    return [];
  }

  private rootNodes(): Node[] {
    const cls = activeClass();
    if (!cls) {
      // No active class — the classroomTree view is hidden via the
      // `when` clause, so the user sees the testTree welcome instead.
      return [];
    }

    // Real classes start empty — the 10 mock students only appear for
    // the `admin/test` demo shortcut. Real student data flows in from
    // the backend in v0.9+ once the Supabase wiring lands.
    if (!isMockClass(cls)) {
      const header: Node = {
        kind: "header",
        label: cls.title,
        description: `#${cls.classId} · waiting for students · live`,
      };
      return [header, { kind: "waiting" }];
    }

    const active = this.classroom.students.filter(
      (s) => s.status !== "joined"
    ).length;
    const total = this.classroom.students.length;
    const header: Node = {
      kind: "header",
      label: cls.title,
      description: `#${cls.classId} · ${active}/${total} active · live`,
    };

    const sorted = this.classroom.students
      .slice()
      .filter((s) => this.matchesFilter(s))
      .sort(byUrgency);

    const studentNodes: Node[] = sorted.map((student) => ({
      kind: "student",
      student,
    }));

    return [header, ...studentNodes];
  }

  private waitingItem(): vscode.TreeItem {
    const item = new vscode.TreeItem(
      "Waiting for students to join…",
      vscode.TreeItemCollapsibleState.None
    );
    item.id = "waiting";
    item.iconPath = new vscode.ThemeIcon("loading~spin");
    item.description = "share the join link with your class";
    item.contextValue = "waiting";
    return item;
  }

  private recentItem(cls: ProfClass): vscode.TreeItem {
    const item = new vscode.TreeItem(
      cls.title,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = `recent:${cls.classId}`;
    item.description = `#${cls.classId} · ${relativeTime(cls.createdAt)}`;
    item.iconPath = new vscode.ThemeIcon("history");
    item.tooltip = `${cls.title}\nrepo: ${cls.baseRepo}\nlink: ${cls.joinUrl}`;
    item.contextValue = "recent";
    item.command = {
      command: "ext-luz.openClass",
      title: "Abrir aula",
      arguments: [cls.classId],
    };
    return item;
  }

  private studentChildren(student: MockStudent): Node[] {
    if (student.status !== "submitted") return [];
    const out: Node[] = [];
    if (student.branchName && student.shortSha && student.commitCount) {
      out.push({
        kind: "branch",
        nick: student.nick,
        branchName: student.branchName,
        commits: student.commitCount,
        sha: student.shortSha,
      });
    }
    for (const file of student.submittedFiles ?? []) {
      out.push({ kind: "file", nick: student.nick, file });
    }
    return out;
  }

  private matchesFilter(s: MockStudent): boolean {
    if (!this.filterQuery) return true;
    const q = this.filterQuery;
    return (
      s.nick.toLowerCase().includes(q) ||
      s.displayName.toLowerCase().includes(q) ||
      statusLabel(s.status).toLowerCase().includes(q)
    );
  }

  private headerItem(label: string, description: string): vscode.TreeItem {
    const item = new vscode.TreeItem(
      label,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = `header:${label}`;
    item.description = description;
    item.iconPath = new vscode.ThemeIcon(
      "broadcast",
      new vscode.ThemeColor("charts.red")
    );
    item.contextValue = "header";
    return item;
  }

  private filterItem(query: string): vscode.TreeItem {
    const label = query ? `Filter: "${query}"` : "Filter students…";
    const item = new vscode.TreeItem(
      label,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = "filter";
    item.iconPath = new vscode.ThemeIcon(query ? "filter-filled" : "filter");
    item.contextValue = "filter";
    item.command = {
      command: "ext-luz.classroom.setFilter",
      title: "Filter",
    };
    if (query) {
      item.description = "(click to change)";
    }
    return item;
  }

  private studentItem(student: MockStudent): vscode.TreeItem {
    // Only submitted students are collapsible — non-submitted rows
    // showed a spurious chevron in v0.8.3. The trade-off is the
    // alignment jump when one student submits; that needs the webview
    // migration to fix properly (TreeView API has no way to reserve a
    // chevron column without making the row expandable).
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
    item.tooltip = buildStudentTooltip(student);
    return item;
  }

  private branchItem(node: Extract<Node, { kind: "branch" }>): vscode.TreeItem {
    const item = new vscode.TreeItem(
      node.branchName,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = `branch:${node.nick}`;
    item.iconPath = new vscode.ThemeIcon("git-branch");
    item.description = `${node.commits} commit${node.commits === 1 ? "" : "s"} · ${node.sha}`;
    item.tooltip = `branch: ${node.branchName}\ncommits: ${node.commits}\nlast sha: ${node.sha}`;
    item.contextValue = "branch";
    return item;
  }

  private fileItem(nick: string, file: SubmittedFile): vscode.TreeItem {
    const item = new vscode.TreeItem(
      file.path,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = `file:${nick}:${file.path}`;
    item.iconPath = new vscode.ThemeIcon(iconForMarker(file.marker));
    item.description = `+${file.added} −${file.removed}  ${file.marker}`;
    item.contextValue = "submittedFile";
    item.command = {
      command: "ext-luz.openStudentDiff",
      title: "Open diff",
      arguments: [nick, file.path],
    };
    return item;
  }
}

function describeStudent(s: MockStudent): string {
  // TreeView descriptions are single-line greyed text in a proportional
  // font — true tabular alignment is a webview job (tracked for v0.8+).
  // For now we pad to a soft target so adjacent rows mostly line up.
  const status = padRight(statusLabel(s.status), 16);
  const tests =
    s.passed !== undefined && s.total !== undefined
      ? padRight(`${s.passed}/${s.total}`, 6)
      : padRight("—", 6);
  const score = s.score !== undefined ? `${s.score}/10` : "";
  return `${status}${tests}${score}`;
}

function padRight(text: string, target: number): string {
  if (text.length >= target) return text + " ";
  return text + " ".repeat(target - text.length);
}

function buildStudentTooltip(s: MockStudent): vscode.MarkdownString {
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
  if (s.branchName && s.shortSha) {
    md.appendMarkdown(`Branch: \`${s.branchName}\`\n\n`);
    md.appendMarkdown(`Last commit: \`${s.shortSha}\`\n\n`);
  }
  const ago = Math.max(0, Math.floor((Date.now() - s.lastEventAt) / 1000));
  md.appendMarkdown(`Last activity: ${ago}s ago\n`);
  return md;
}

function byUrgency(a: MockStudent, b: MockStudent): number {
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
}

function iconForMarker(marker: SubmittedFile["marker"]): string {
  switch (marker) {
    case "A":
      return "diff-added";
    case "D":
      return "diff-removed";
    case "M":
    default:
      return "diff-modified";
  }
}
