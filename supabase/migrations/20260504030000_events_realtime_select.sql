-- ext-luz live-tdd: open SELECT on `events` to the anon role so Supabase
-- Realtime can deliver INSERT notifications to the prof's classroom panel.
-- Realtime respects RLS — without this policy, anon clients (which is what
-- supabase-js uses inside the extension host) never receive `postgres_changes`
-- payloads, even with the table in `supabase_realtime`.
--
-- Trade-off: any holder of the public anon key + a known sessionId can read
-- a class's events. The current sessionId is 4 hex chars (~16 bits), which
-- is weak. Hardening lives in a follow-up: mint a Supabase JWT in the edge
-- function after GitHub auth and gate this policy on `auth.jwt()` claims.
create policy "anon select events"
  on public.events
  for select
  to anon
  using (true);
