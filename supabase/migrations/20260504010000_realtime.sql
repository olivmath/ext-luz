-- ext-luz live-tdd: enable Realtime broadcast on public.events
-- The prof panel subscribes to postgres_changes filtered by session_id.
-- replica identity full ensures full row payload is shipped on INSERT.

alter publication supabase_realtime add table public.events;
alter table public.events replica identity full;
