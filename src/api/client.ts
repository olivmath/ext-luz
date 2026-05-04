import { getCurrentSession } from "../auth/session";
import { ApiError, errorMessage } from "../errors";
import * as log from "../log";
import { FUNCTIONS_URL, SUPABASE_ANON_KEY } from "./config";

export interface ApiCallOptions {
  method?: string;
  headers?: Record<string, string>;
}

/**
 * POST a JSON body to a Supabase edge function and decode the JSON
 * response. Throws `ApiError` on 4xx/5xx, with `body` set to the parsed
 * JSON when available (otherwise the raw text).
 *
 * Logs every request with method, path, latency, and status when the
 * `ext-luz.logpanel` setting is on. The Authorization header value is
 * never logged.
 */
export async function apiCall<T>(
  path: string,
  body?: unknown,
  init: ApiCallOptions = {}
): Promise<T> {
  const session = await getCurrentSession();
  if (!session) {
    throw new ApiError(401, "not authenticated", undefined);
  }

  const method = init.method ?? "POST";
  const url = `${FUNCTIONS_URL}/${path}`;
  const requestInit: RequestInit = {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${session.accessToken}`,
      apikey: SUPABASE_ANON_KEY,
      ...(init.headers ?? {}),
    },
  };
  if (body != null) requestInit.body = JSON.stringify(body);

  log.debug(`api → ${method} ${path}`, {
    bodyBytes: requestInit.body
      ? (requestInit.body as string).length
      : 0,
  });

  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(url, requestInit);
  } catch (err: unknown) {
    const ms = Date.now() - startedAt;
    const msg = errorMessage(err);
    log.error(`api ✗ ${method} ${path} (${ms}ms): ${msg}`);
    throw new ApiError(0, msg, undefined);
  }

  const ms = Date.now() - startedAt;
  const text = await response.text().catch(() => "");
  const parsed = parseJson(text);

  log.debug(`api ← ${response.status} ${method} ${path} (${ms}ms)`, {
    bodyBytes: text.length,
  });

  if (!response.ok) {
    const message =
      extractErrorMessage(parsed) ?? (text || response.statusText);
    log.error(
      `api ✗ ${response.status} ${method} ${path}: ${message}`
    );
    throw new ApiError(response.status, message, parsed ?? text);
  }

  return (parsed ?? {}) as T;
}

function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function extractErrorMessage(body: unknown): string | undefined {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const obj = body as Record<string, unknown>;
    if (typeof obj.error === "string") return obj.error;
    if (typeof obj.message === "string") return obj.message;
  }
  return undefined;
}
