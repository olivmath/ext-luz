-- ext-luz live-tdd schema, v0.6.0 scaffold

create extension if not exists pgcrypto;

create table public.sessions (
  id text primary key,                          -- short hex like "a3f2"
  professor_login text not null,                -- GitHub login of the host
  base_repo text not null,                      -- "owner/repo"
  title text not null,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create table public.students (
  session_id text references public.sessions(id) on delete cascade,
  nick text not null,                           -- GitHub login
  display_name text not null,
  avatar_url text not null,
  fork_url text,
  joined_at timestamptz not null default now(),
  primary key (session_id, nick)
);

create type public.student_status_kind as enum (
  'joined', 'cloning', 'typing', 'tests-running',
  'tests-done', 'attention-requested', 'submitted'
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  session_id text not null references public.sessions(id) on delete cascade,
  nick text not null,
  kind public.student_status_kind not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index events_session_idx on public.events(session_id, created_at desc);
create index events_nick_idx on public.events(session_id, nick, created_at desc);

-- Latest-status view per student (used by the prof panel snapshot)
create view public.student_snapshots as
select distinct on (session_id, nick)
  session_id, nick, kind, payload, created_at
from public.events
order by session_id, nick, created_at desc;
