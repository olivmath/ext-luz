// Deno Edge Function (Supabase)
// v0.6.0 stub — replaces with real handler in v0.7+

import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

serve(async (req) => {
  const { method } = req;
  // TODO(v0.7+): wire real session/event logic
  return new Response(
    JSON.stringify({
      ok: true,
      stub: "event-attention",
      method,
      note: "v0.6.0 scaffold — no real handler yet",
    }),
    {
      headers: { "content-type": "application/json" },
      status: 501,
    }
  );
});
