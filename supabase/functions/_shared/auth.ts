export type GithubUser = {
  login: string;
  id: number;
  avatar_url: string;
};

const cache = new Map<string, { value: GithubUser; expiresAt: number }>();
const TTL_MS = 60_000;

export class AuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function bearerToken(req: Request): string {
  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer (.+)$/i.exec(auth);
  if (!m) throw new AuthError(401, "missing bearer token");
  return m[1];
}

export async function requireGithubUser(req: Request): Promise<GithubUser> {
  const token = bearerToken(req);
  const hit = cache.get(token);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const r = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "ext-luz-edge",
      Accept: "application/vnd.github+json",
    },
  });
  if (!r.ok) throw new AuthError(401, `github /user ${r.status}`);
  const u = (await r.json()) as { login: string; id: number; avatar_url: string };
  const value: GithubUser = { login: u.login, id: u.id, avatar_url: u.avatar_url };
  cache.set(token, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}

export function authErrorResponse(err: unknown): Response {
  if (err instanceof AuthError) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: err.status,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ error: "internal" }), {
    status: 500,
    headers: { "content-type": "application/json" },
  });
}
