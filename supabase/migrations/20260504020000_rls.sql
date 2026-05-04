-- ext-luz live-tdd: defense-in-depth RLS.
-- All real reads/writes go through edge functions using the service role,
-- which bypasses RLS. With RLS enabled and *no* policies declared,
-- anon and authenticated keys cannot select/insert/update/delete these tables.

alter table public.sessions enable row level security;
alter table public.students enable row level security;
alter table public.events   enable row level security;
