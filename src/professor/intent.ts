import * as vscode from "vscode";

// Persisted "the prof was in the middle of createClass" hint that
// survives the VS Code reload triggered by Open Folder / Clone in the
// onboarding QuickPick. `activate()` reads this on next launch and
// re-fires the command silently if it's still fresh.

export const PENDING_INTENT_KEY = "ext-luz.pendingIntent";
const TTL_MS = 5 * 60 * 1000;

export interface PendingIntent {
  kind: "createClass";
  createdAt: number;
}

export function readPendingIntent(
  context: vscode.ExtensionContext
): PendingIntent | undefined {
  const raw = context.globalState.get<unknown>(PENDING_INTENT_KEY);
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as { kind?: unknown; createdAt?: unknown };
  if (obj.kind !== "createClass") return undefined;
  if (typeof obj.createdAt !== "number") return undefined;
  return { kind: "createClass", createdAt: obj.createdAt };
}

export async function writePendingIntent(
  context: vscode.ExtensionContext,
  kind: "createClass"
): Promise<void> {
  const intent: PendingIntent = { kind, createdAt: Date.now() };
  await context.globalState.update(PENDING_INTENT_KEY, intent);
}

export async function clearPendingIntent(
  context: vscode.ExtensionContext
): Promise<void> {
  await context.globalState.update(PENDING_INTENT_KEY, undefined);
}

export function isExpired(intent: PendingIntent, now: number = Date.now()): boolean {
  return now - intent.createdAt > TTL_MS;
}
