import * as vscode from "vscode";

// `repo` is required so students can push to their own GitHub fork
// during submission. VS Code surfaces this in the OAuth consent screen.
const SCOPES = ["repo"] as const;
const SIGNED_OUT_KEY = "ext-luz.auth.signedOut";

let ctx: vscode.ExtensionContext | undefined;

export type Session = {
  accessToken: string;
  login: string;
  githubId: string;
};

export function initAuthSession(c: vscode.ExtensionContext): void {
  ctx = c;
}

function isSignedOut(): boolean {
  return ctx?.globalState.get<boolean>(SIGNED_OUT_KEY, false) ?? false;
}

async function setSignedOut(value: boolean): Promise<void> {
  await ctx?.globalState.update(SIGNED_OUT_KEY, value);
}

export async function getCurrentSession(): Promise<Session | undefined> {
  if (isSignedOut()) return undefined;
  const s = await vscode.authentication.getSession("github", [...SCOPES], {
    createIfNone: false,
    silent: true,
  });
  return s ? toSession(s) : undefined;
}

export async function signIn(): Promise<Session> {
  await setSignedOut(false);
  const s = await vscode.authentication.getSession("github", [...SCOPES], {
    createIfNone: true,
  });
  if (!s) {
    await setSignedOut(true);
    throw new Error("sign-in cancelled");
  }
  return toSession(s);
}

export async function signOut(): Promise<void> {
  await setSignedOut(true);
  // Drop any in-flight createClass pending intent so a sign-in by a
  // different user doesn't inherit the previous one. Key string mirrors
  // `PENDING_INTENT_KEY` in `professor/intent.ts` — kept literal to
  // avoid an import cycle through the professor module.
  if (ctx) await ctx.globalState.update("ext-luz.pendingIntent", undefined);
  await vscode.authentication.getSession("github", [...SCOPES], {
    clearSessionPreference: true,
    createIfNone: false,
  });
}

export const onDidChangeSession = vscode.authentication.onDidChangeSessions;

function toSession(s: vscode.AuthenticationSession): Session {
  return {
    accessToken: s.accessToken,
    login: s.account.label,
    githubId: s.account.id,
  };
}
