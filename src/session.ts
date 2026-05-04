import * as vscode from "vscode";

export interface Session {
  sessionId: string;
  repoUrl: string;
  branchName: string;
  clonePath: string;
  joinedAt: number;
}

const STATE_KEY = "ext-luz.session";

let ctx: vscode.ExtensionContext | undefined;

function requireCtx(): vscode.ExtensionContext {
  if (!ctx) {
    throw new Error("session.init() must be called before any session API");
  }
  return ctx;
}

export function init(context: vscode.ExtensionContext): void {
  ctx = context;
}

export function current(): Session | undefined {
  const stored = ctx?.globalState.get<Session>(STATE_KEY);
  if (!stored) return undefined;
  // globalState is machine-wide. A session recorded in the aluno's clone
  // window must not leak into the prof's window — without this scope check
  // the prof's `sessionActive` context flips true and the welcome view
  // hides. Match by the open workspace's first folder so each window only
  // sees its own session.
  const folder = (vscode.workspace.workspaceFolders || [])[0];
  if (!folder) return undefined;
  if (folder.uri.fsPath !== stored.clonePath) return undefined;
  return stored;
}

/**
 * Like `current()` but returns the stored session even when the active
 * workspace folder doesn't match. Use only when an explicit cross-window
 * read is required (e.g. signOut cleanup).
 */
export function currentRaw(): Session | undefined {
  return ctx?.globalState.get<Session>(STATE_KEY);
}

export async function set(session: Session): Promise<void> {
  await requireCtx().globalState.update(STATE_KEY, session);
}

export async function clear(): Promise<void> {
  await requireCtx().globalState.update(STATE_KEY, undefined);
}

/**
 * Whether the active session belongs to the currently open workspace folder.
 * (v0.4.0 supports a single session at a time; matching by clonePath ensures
 * the session UI only lights up in its own window.)
 */
export function isActiveInWorkspace(): boolean {
  const session = current();
  if (!session) return false;
  const folder = (vscode.workspace.workspaceFolders || [])[0];
  if (!folder) return false;
  return folder.uri.fsPath === session.clonePath;
}

export function generateId(): string {
  // 6-char base36 — enough entropy for class-sized scopes, short to type
  return Math.random().toString(36).slice(2, 8);
}

export function defaultBranchName(sessionId: string): string {
  return `student/${sessionId}`;
}
