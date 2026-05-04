// POST /session-join
// Body: { sessionId: string }
// Auth: Bearer GitHub token (we use the /user identity to upsert the student row)
// Effect: validates session, upserts student, inserts event { kind: 'joined' },
//         returns { sessionId, baseRepo, title }.

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  AuthError,
  authErrorResponse,
  requireGithubUser,
} from "../_shared/auth.ts";
import { getSession, insertEvent, upsertStudent } from "../_shared/db.ts";
import { logError, logInfo } from "../_shared/log.ts";

const FN = "session-join";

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
      | { sessionId?: string }
      | null;
    if (!body || typeof body.sessionId !== "string") {
      return json(400, { error: "expected { sessionId: string }" }, request_id);
    }
    const sessionId = body.sessionId;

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
    if (session.ended_at) {
      logError({
        fn: FN,
        request_id,
        session_id: sessionId,
        nick: user.login,
        msg: "session already ended",
      });
      return json(410, { error: "session ended" }, request_id);
    }

    await upsertStudent({
      session_id: session.id,
      nick: user.login,
      display_name: user.login,
      avatar_url: user.avatar_url,
    });

    await insertEvent({
      session_id: session.id,
      nick: user.login,
      kind: "joined",
      payload: {},
    });

    const out = {
      sessionId: session.id,
      baseRepo: session.base_repo,
      title: session.title,
    };
    logInfo({
      fn: FN,
      request_id,
      session_id: session.id,
      nick: user.login,
      msg: "joined",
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
