// POST /session-create
// Body: { baseRepo: "owner/repo", title: string }
// Auth: Bearer GitHub token (validated via /user)
// Effect: INSERT into public.sessions, returns { id, baseRepo, title, joinUrl }.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  AuthError,
  authErrorResponse,
  requireGithubUser,
} from "../_shared/auth.ts";
import { createSession } from "../_shared/db.ts";
import { logError, logInfo } from "../_shared/log.ts";

const FN = "session-create";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  const request_id = crypto.randomUUID();
  const t0 = Date.now();
  logInfo({
    fn: FN,
    request_id,
    msg: "enter",
    extra: { method: req.method, url: req.url },
  });

  try {
    if (req.method !== "POST") {
      return json(405, { error: "method not allowed" }, request_id);
    }

    const user = await requireGithubUser(req);

    const body = (await req.json().catch(() => null)) as
      | { baseRepo?: string; title?: string }
      | null;
    if (!body || typeof body.baseRepo !== "string" || typeof body.title !== "string") {
      logError({
        fn: FN,
        request_id,
        msg: "invalid body",
        extra: { body },
      });
      return json(
        400,
        { error: "expected { baseRepo: string, title: string }" },
        request_id
      );
    }

    const id = shortHexId(4);
    const session = await createSession({
      id,
      professor_login: user.login,
      base_repo: body.baseRepo,
      title: body.title,
    });

    const joinUrl = `vscode://olivmath.ext-luz/join?id=${encodeURIComponent(
      id
    )}&repo=${encodeURIComponent(body.baseRepo)}`;

    const out = {
      id: session.id,
      baseRepo: session.base_repo,
      title: session.title,
      joinUrl,
    };

    logInfo({
      fn: FN,
      request_id,
      session_id: session.id,
      nick: user.login,
      msg: "session created",
      extra: { latency_ms: Date.now() - t0 },
    });
    return json(200, out, request_id);
  } catch (err) {
    if (err instanceof AuthError) {
      logError({
        fn: FN,
        request_id,
        msg: "auth error",
        extra: { status: err.status, message: err.message },
      });
      return authErrorResponse(err);
    }
    logError({
      fn: FN,
      request_id,
      msg: "unhandled error",
      extra: { error: String(err) },
    });
    return json(500, { error: "internal" }, request_id);
  }
});

function shortHexId(len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(Math.ceil(len / 2)));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, len);
}

function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
  };
}

function json(status: number, body: unknown, request_id: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "x-request-id": request_id,
      ...corsHeaders(),
    },
  });
}
