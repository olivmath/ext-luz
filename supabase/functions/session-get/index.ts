// GET  /session-get?id=<sessionId>
// POST /session-get  body: { sessionId }
// Auth: Bearer GitHub token
// Returns: { session, students: SnapshotRow[] }

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  AuthError,
  authErrorResponse,
  requireGithubUser,
} from "../_shared/auth.ts";
import { getSession, getSnapshots } from "../_shared/db.ts";
import { logError, logInfo } from "../_shared/log.ts";

const FN = "session-get";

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
    const user = await requireGithubUser(req);

    let sessionId: string | null = null;
    if (req.method === "GET") {
      sessionId = new URL(req.url).searchParams.get("id");
    } else if (req.method === "POST") {
      const body = (await req.json().catch(() => null)) as
        | { sessionId?: string }
        | null;
      sessionId = body?.sessionId ?? null;
    } else {
      return json(405, { error: "method not allowed" }, request_id);
    }

    if (!sessionId) {
      return json(400, { error: "missing sessionId" }, request_id);
    }

    const session = await getSession(sessionId);
    if (!session) {
      logError({
        fn: FN,
        request_id,
        session_id: sessionId,
        nick: user.login,
        msg: "session not found",
      });
      return json(404, { error: "session not found" }, request_id);
    }

    const students = await getSnapshots(session.id);

    logInfo({
      fn: FN,
      request_id,
      session_id: session.id,
      nick: user.login,
      msg: "ok",
      extra: { snapshots: students.length, latency_ms: Date.now() - t0 },
    });
    return json(200, { session, students }, request_id);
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

function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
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
