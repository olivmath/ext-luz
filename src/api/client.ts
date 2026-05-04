import { getCurrentSession } from "../auth/session";

const SUPABASE_URL = "https://infoyuyekawclobqcmpe.supabase.co";

export type ApiError = {
  status: number;
  message: string;
};

export async function apiCall<T>(
  path: string,
  body?: unknown,
  init: { method?: string; headers?: Record<string, string> } = {}
): Promise<T> {
  const session = await getCurrentSession();
  if (!session) {
    throw asError(401, "not authenticated");
  }

  const requestInit: RequestInit = {
    method: init.method ?? "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${session.accessToken}`,
      ...(init.headers ?? {}),
    },
  };
  if (body != null) requestInit.body = JSON.stringify(body);
  const r = await fetch(`${SUPABASE_URL}/functions/v1/${path}`, requestInit);
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    throw asError(r.status, text || r.statusText);
  }
  return (await r.json()) as T;
}

function asError(status: number, message: string): Error & ApiError {
  const e = new Error(`api ${status}: ${message}`) as Error & ApiError;
  e.status = status;
  e.message = message;
  return e;
}
