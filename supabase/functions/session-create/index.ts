import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  AuthError,
  authErrorResponse,
  requireGithubUser,
} from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(),
    });
  }

  try {
    const user = await requireGithubUser(req);
    return new Response(
      JSON.stringify({
        ok: true,
        login: user.login,
        avatar_url: user.avatar_url,
        github_id: user.id,
        note: "auth-only smoke; real session creation lands in Fase 3",
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
          ...corsHeaders(),
        },
      }
    );
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { "content-type": "application/json", ...corsHeaders() },
    });
  }
});

function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
  };
}
