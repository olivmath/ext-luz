// POST /event-submit
// Body: { sessionId: string, sha: string, fork_url: string, branch_name: string }
// Auth: Bearer GitHub token
// Effect: INSERT events { kind: 'submitted', payload: { sha, fork_url, branch_name } }

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  AuthError,
  authErrorResponse,
  requireGithubUser,
} from "../_shared/auth.ts";
import { getSession, insertEvent } from "../_shared/db.ts";
import { logError, logInfo } from "../_shared/log.ts";

const FN = "event-submit";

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
    extra: { method: req.method },
  });

  try {
    if (req.method !== "POST") {
      return json(405, { error: "method not allowed" }, request_id);
    }

    const user = await requireGithubUser(req);

    const body = (await req.json().catch(() => null)) as
      | {
          sessionId?: string;
          sha?: string;
          fork_url?: string;
          branch_name?: string;
        }
      | null;
    if (
      !body ||
      typeof body.sessionId !== "string" ||
      typeof body.sha !== "string" ||
      typeof body.fork_url !== "string" ||
      typeof body.branch_name !== "string"
    ) {
      return json(
        400,
        {
          error:
            "expected { sessionId, sha, fork_url, branch_name }: all strings",
        },
        request_id
      );
    }

    const session = await getSession(body.sessionId);
    if (!session) {
      return json(404, { error: "session not found" }, request_id);
    }

    await insertEvent({
      session_id: session.id,
      nick: user.login,
      kind: "submitted",
      payload: {
        sha: body.sha,
        fork_url: body.fork_url,
        branch_name: body.branch_name,
      },
    });

    logInfo({
      fn: FN,
      request_id,
      session_id: session.id,
      nick: user.login,
      msg: "submitted",
      extra: {
        sha: body.sha,
        branch_name: body.branch_name,
        latency_ms: Date.now() - t0,
      },
    });
    return json(200, { ok: true }, request_id);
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
