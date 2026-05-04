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
