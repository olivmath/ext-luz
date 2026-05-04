import * as vscode from "vscode";
import { apiCall } from "../api/client";
import { errorMessage, isApiError } from "../errors";
import * as log from "../log";
import { EventRow, subscribeSession } from "../realtime/client";
import {
  active as activeClass,
  makeJoinUrl,
  ProfClass,
  relativeTime,
} from "./profClass";

/**
 * Statuses surfaced in the classroom tree. The set matches what the
 * backend emits via `events.kind` once normalized: edits collapse onto
 * "typing", finished runs are "tests-done", explicit help requests are
 * "attention-requested", pushed work is "submitted".
 */
export type StudentStatusKind =
  | "joined"
  | "cloning"
  | "typing"
  | "tests-running"
  | "tests-done"
  | "attention-requested"
  | "submitted";

export interface SubmittedFile {
  path: string;
  added: number;
  removed: number;
  marker: "M" | "A" | "D";
}

export interface StudentSnapshot {
  nick: string;
  displayName: string;
  avatarUrl: string;
  status: StudentStatusKind;
  passed?: number;
  total?: number;
  lastEventAt: number;
  // Submission metadata (only populated when status === "submitted")
  branchName?: string;
  commitCount?: number;
  shortSha?: string;
  fullSha?: string;
  forkUrl?: string;
  submittedFiles?: SubmittedFile[];
}

export type ClassroomNode =
  | { kind: "header"; label: string; description: string }
  | { kind: "filter"; query: string }
  | { kind: "student"; student: StudentSnapshot }
  | {
      kind: "branch";
      nick: string;
      branchName: string;
      commits: number;
      sha: string;
    }
  | { kind: "file"; nick: string; file: SubmittedFile }
  | { kind: "recent"; cls: ProfClass }
  | { kind: "waiting" };

type Node = ClassroomNode;

interface SessionGetResponse {
  session?: { id: string; title?: string; base_repo?: string };
  students?: StudentSnapshot[];
}

const TYPING_STICKY_MS = 30_000;

export class ProfessorTreeProvider
  implements vscode.TreeDataProvider<Node>, vscode.Disposable
{
  private students = new Map<string, StudentSnapshot>();
  private filterQuery: string = "";
  private subscription: { dispose: () => void } | undefined;
  private activeSessionId: string | undefined;

  private readonly _onDidChange = new vscode.EventEmitter<
    Node | undefined | void
  >();
  readonly onDidChangeTreeData: vscode.Event<Node | undefined | void> =
    this._onDidChange.event;

  /**
   * Wire the panel to a class. Cancels any prior subscription, fetches
   * the snapshot, then subscribes to the realtime stream of events.
   */
  async setActiveClass(cls: ProfClass | undefined): Promise<void> {
    this.disposeSubscription();
    this.students.clear();
    this.activeSessionId = cls?.classId;
    this._onDidChange.fire();

    if (!cls) return;

    const sessionId = cls.classId;
    try {
      const snapshot = await apiCall<SessionGetResponse>(
        "session-get",
        { sessionId },
        { method: "POST" }
      );
      for (const s of snapshot.students ?? []) {
        this.students.set(s.nick, normalizeSnapshot(s));
      }
      log.info(
        `panel: snapshot loaded for ${sessionId} (${this.students.size} students)`
      );
      this._onDidChange.fire();
    } catch (err: unknown) {
      const detail = isApiError(err)
        ? `${err.status} ${err.message}`
        : errorMessage(err);
      log.error(`panel: session-get failed: ${detail}`);
      vscode.window.showWarningMessage(
        `ext-luz: classroom snapshot failed — ${detail}`
      );
    }

    this.subscription = subscribeSession(sessionId, (row) => {
      this.applyEvent(row);
    });
  }

  /**
   * Manual trigger from the toolbar — re-fetch snapshot. Realtime
   * usually keeps us current, but this is a safety net for misses.
   */
  refresh(): void {
    const cls = activeClass();
    if (cls && cls.classId !== this.activeSessionId) {
      void this.setActiveClass(cls);
      return;
    }
    this._onDidChange.fire();
  }

  setFilter(q: string): void {
    this.filterQuery = q.toLowerCase();
    this._onDidChange.fire();
  }

  removeStudent(nick: string): void {
    this.students.delete(nick);
    this._onDidChange.fire();
  }

  dispose(): void {
    this.disposeSubscription();
    this._onDidChange.dispose();
  }

  private disposeSubscription(): void {
    if (this.subscription) {
      this.subscription.dispose();
      this.subscription = undefined;
    }
  }

  private applyEvent(row: EventRow): void {
    const existing = this.students.get(row.nick);
    const ts = Date.parse(row.created_at);
    const lastEventAt = Number.isFinite(ts) ? ts : Date.now();

    const base: StudentSnapshot = existing ?? {
      nick: row.nick,
      displayName: row.nick,
      avatarUrl: `https://github.com/${row.nick}.png?size=44`,
      status: "joined",
      lastEventAt,
    };

    const next: StudentSnapshot = { ...base, lastEventAt };
    const payload = (row.payload ?? {}) as Record<string, unknown>;

    switch (row.kind) {
      case "joined":
        next.status = "joined";
        break;
      case "cloning":
        next.status = "cloning";
        break;
      case "typing":
        next.status = "typing";
        break;
      case "tests-running":
        next.status = "tests-running";
        break;
      case "tests-done": {
        next.status = "tests-done";
        const passed = numberOrUndefined(payload.passed);
        const total = numberOrUndefined(payload.total);
        if (passed !== undefined) next.passed = passed;
        if (total !== undefined) next.total = total;
        break;
      }
      case "attention-requested": {
        const on = payload.on === true;
        next.status = on ? "attention-requested" : "tests-done";
        break;
      }
      case "submitted": {
        next.status = "submitted";
        const sha = stringOrUndefined(payload.sha);
        const branch = stringOrUndefined(payload.branch_name);
        const fork = stringOrUndefined(payload.fork_url);
        if (sha) {
          next.fullSha = sha;
          next.shortSha = sha.slice(0, 7);
        }
        if (branch) next.branchName = branch;
        if (fork) next.forkUrl = fork;
        break;
      }
      default:
        log.debug(`panel: unknown event kind=${row.kind}`);
    }

    this.students.set(row.nick, next);
    this._onDidChange.fire();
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
      return [];
    }

    const total = this.students.size;
    if (total === 0) {
      const header: Node = {
        kind: "header",
        label: cls.title,
        description: `#${cls.classId} · waiting for students · live`,
      };
      return [header, { kind: "waiting" }];
    }

    const nowSticky = Date.now() - TYPING_STICKY_MS;
    const sorted = Array.from(this.students.values())
      .map((s) => decayTyping(s, nowSticky))
      .filter((s) => this.matchesFilter(s));
    const active = sorted.filter((s) => s.status !== "joined").length;
    const header: Node = {
      kind: "header",
      label: cls.title,
      description: `#${cls.classId} · ${active}/${total} active · live`,
    };

    sorted.sort(byUrgency);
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
    item.tooltip = `${cls.title}\nrepo: ${cls.baseRepo}\nlink: ${makeJoinUrl(cls.classId, cls.baseRepo)}`;
    item.contextValue = "recent";
    item.command = {
      command: "ext-luz.openClass",
      title: "Abrir aula",
      arguments: [cls.classId],
    };
    return item;
  }

  private studentChildren(student: StudentSnapshot): Node[] {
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

  private matchesFilter(s: StudentSnapshot): boolean {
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

  private studentItem(student: StudentSnapshot): vscode.TreeItem {
    // Only submitted students are collapsible — non-submitted rows
    // showed a spurious chevron in v0.8.3. The trade-off is the
    // alignment jump when one student submits; that needs the webview
    // migration to fix properly (TreeView API has no way to reserve a
    // chevron column without making the row expandable).
    const collapsibleState =
      student.status === "submitted"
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

  /**
   * Lookup helper — used by the diff command to resolve fork/branch
   * metadata for a clicked file.
   */
  studentByNick(nick: string): StudentSnapshot | undefined {
    return this.students.get(nick);
  }
}

function statusLabel(s: StudentStatusKind): string {
  switch (s) {
    case "joined":
      return "joined";
    case "cloning":
      return "cloning…";
    case "typing":
      return "typing";
    case "tests-running":
      return "running tests…";
    case "tests-done":
      return "tests done";
    case "attention-requested":
      return "needs help";
    case "submitted":
      return "submitted";
  }
}

function decayTyping(
  s: StudentSnapshot,
  threshold: number
): StudentSnapshot {
  // A `typing` status that's older than 30s is stale — the student
  // probably stopped editing and we never got an opposite event.
  // Drop back to an idle "tests-done"/"joined" depending on whether
  // we have any score data.
  if (s.status !== "typing") return s;
  if (s.lastEventAt >= threshold) return s;
  const fallback: StudentStatusKind =
    s.passed !== undefined ? "tests-done" : "joined";
  return { ...s, status: fallback };
}

function describeStudent(s: StudentSnapshot): string {
  // TreeView descriptions are single-line greyed text in a proportional
  // font — true tabular alignment is a webview job (tracked for v0.8+).
  // For now we pad to a soft target so adjacent rows mostly line up.
  const status = padRight(statusLabel(s.status), 16);
  const tests =
    s.passed !== undefined && s.total !== undefined
      ? `${s.passed}/${s.total}`
      : "—";
  return `${status}${tests}`;
}

function padRight(text: string, target: number): string {
  if (text.length >= target) return text + " ";
  return text + " ".repeat(target - text.length);
}

function buildStudentTooltip(s: StudentSnapshot): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.isTrusted = true;
  md.supportHtml = true;
  md.appendMarkdown(`**@${s.nick}**\n\n`);
  md.appendMarkdown(`Status: ${statusLabel(s.status)}\n\n`);
  if (s.passed !== undefined && s.total !== undefined) {
    md.appendMarkdown(`Tests: ${s.passed}/${s.total}\n\n`);
  }
  if (s.branchName && s.shortSha) {
    md.appendMarkdown(`Branch: \`${s.branchName}\`\n\n`);
    md.appendMarkdown(`Last commit: \`${s.shortSha}\`\n\n`);
  }
  const ago = Math.max(0, Math.floor((Date.now() - s.lastEventAt) / 1000));
  md.appendMarkdown(`Last activity: ${ago}s ago\n`);
  return md;
}

function byUrgency(a: StudentSnapshot, b: StudentSnapshot): number {
  const rank = (s: StudentSnapshot): number => {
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

function normalizeSnapshot(raw: StudentSnapshot): StudentSnapshot {
  // Fill in display defaults the backend may not have populated yet.
  return {
    ...raw,
    displayName: raw.displayName || raw.nick,
    avatarUrl: raw.avatarUrl || `https://github.com/${raw.nick}.png?size=44`,
    lastEventAt: raw.lastEventAt || Date.now(),
  };
}

function numberOrUndefined(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function stringOrUndefined(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
