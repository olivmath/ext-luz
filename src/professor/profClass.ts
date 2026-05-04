import * as vscode from "vscode";

/**
 * Professor-side "class session" state — the live class an instructor
 * is hosting. Distinct from the student-side `Session` (in `src/session.ts`)
 * which represents a student joining a class.
 *
 * v0.6.0 — purely local state stored in `globalState`. v0.7+ syncs with
 * the Supabase backend.
 */

export interface ProfClass {
  classId: string;            // short id like "a3f2"
  title: string;
  baseRepo: string;           // e.g. "owner/repo" or full URL
  joinUrl: string;            // vscode://olivmath.ext-luz/join?id=<classId>
  createdAt: number;
  endedAt?: number;
}

const ACTIVE_KEY = "ext-luz.profClass.active";
const RECENT_KEY = "ext-luz.profClass.recents";
const RECENTS_MAX = 8;

let ctx: vscode.ExtensionContext | undefined;

function requireCtx(): vscode.ExtensionContext {
  if (!ctx) {
    throw new Error("profClass.init() must be called before any profClass API");
  }
  return ctx;
}

export function init(context: vscode.ExtensionContext): void {
  ctx = context;
}

export function active(): ProfClass | undefined {
  return ctx?.globalState.get<ProfClass>(ACTIVE_KEY);
}

export async function setActive(cls: ProfClass | undefined): Promise<void> {
  await requireCtx().globalState.update(ACTIVE_KEY, cls);
  if (cls) {
    await pushRecent(cls);
  }
}

export function recents(): ProfClass[] {
  const stored = ctx?.globalState.get<ProfClass[]>(RECENT_KEY, []) ?? [];
  return Array.isArray(stored) ? stored : [];
}

async function pushRecent(cls: ProfClass): Promise<void> {
  const list = recents();
  const filtered = list.filter((c) => c.classId !== cls.classId);
  filtered.unshift(cls);
  await requireCtx().globalState.update(
    RECENT_KEY,
    filtered.slice(0, RECENTS_MAX)
  );
}

export async function clearRecents(): Promise<void> {
  await requireCtx().globalState.update(RECENT_KEY, []);
}

export function generateClassId(): string {
  // 4-char hex — short to type, mention in chat ("entrem na sala #a3f2")
  return Math.random().toString(16).slice(2, 6).padStart(4, "0");
}

export function makeJoinUrl(classId: string, baseRepo: string): string {
  const params = new URLSearchParams({
    id: classId,
    repo: normalizeRepoUrl(baseRepo),
  });
  return `vscode://olivmath.ext-luz/join?${params.toString()}`;
}

function normalizeRepoUrl(input: string): string {
  // "owner/repo" → full https git URL; otherwise pass through (already a URL).
  if (/^[\w.-]+\/[\w.-]+$/.test(input)) {
    return `https://github.com/${input}.git`;
  }
  return input;
}

export function relativeTime(ts: number): string {
  const diff = Math.floor((Date.now() - ts) / 1000);
  if (diff < 60) return `${diff}s atrás`;
  if (diff < 3600) return `${Math.floor(diff / 60)}min atrás`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h atrás`;
  return `${Math.floor(diff / 86400)}d atrás`;
}
