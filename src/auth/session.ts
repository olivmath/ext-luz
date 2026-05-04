import * as vscode from "vscode";

const SCOPES = ["read:user"] as const;

export type Session = {
  accessToken: string;
  login: string;
  githubId: string;
};

export async function getCurrentSession(): Promise<Session | undefined> {
  const s = await vscode.authentication.getSession("github", [...SCOPES], {
    createIfNone: false,
    silent: true,
  });
  return s ? toSession(s) : undefined;
}

export async function signIn(): Promise<Session> {
  const s = await vscode.authentication.getSession("github", [...SCOPES], {
    createIfNone: true,
  });
  if (!s) throw new Error("sign-in cancelled");
  return toSession(s);
}

export async function signOut(): Promise<void> {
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
