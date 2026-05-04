# supabase/ — ext-luz live-tdd backend

Backend scaffold for the **live-tdd** mode of the `ext-luz` VS Code
extension. This folder hosts the Supabase project (Postgres schema +
edge functions) that the extension will talk to from v0.7+.

> Status (v0.6.0): **scaffold only.** All edge functions are stubs that
> return HTTP 501. No real handlers, no auth, no RLS yet.

## Project info

| Field | Value |
|---|---|
| Supabase project ID | `infoyuyekawclobqcmpe` |
| Region | (set in Supabase dashboard) |
| CLI version used to scaffold | `supabase 2.90.0` |
| Edge runtime | Deno 2 |

The project on Supabase already exists — this folder is the local
mirror used by the CLI to manage migrations and functions.

## Layout

```
supabase/
├── config.toml                 # local CLI config (project_id = "ext-luz")
├── seed.sql                    # local seed (empty in v0.6.0)
├── README.md                   # this file
├── .gitignore                  # supabase-managed dotfiles
├── migrations/
│   └── 20260504000000_init.sql # sessions / students / events / view
└── functions/
    ├── session-create/index.ts # stub
    ├── session-join/index.ts   # stub
    ├── session-get/index.ts    # stub
    ├── event-typing/index.ts   # stub
    ├── event-tests/index.ts    # stub
    ├── event-attention/index.ts # stub
    └── event-submit/index.ts   # stub
```

## Schema overview

Three tables + one view, defined in
`migrations/20260504000000_init.sql`.

| Object | Purpose |
|---|---|
| `public.sessions` | One row per live class. Holds prof login, base repo, title, lifecycle timestamps. |
| `public.students` | Roster — one row per `(session_id, github_login)`. Tracks fork URL and join time. |
| `public.student_status_kind` | Enum mirroring `StudentStatus.kind` from `shared/protocol.ts`. |
| `public.events` | Append-only log of student activity. `kind` + free-form `payload` jsonb. |
| `public.student_snapshots` | View — latest event per `(session_id, nick)`. Powers the prof panel snapshot. |

Indexes on `events(session_id, created_at desc)` and
`events(session_id, nick, created_at desc)` for the two main read
patterns.

## Edge functions

All seven functions follow the same stub shape — they accept any
method, return JSON, and respond with HTTP 501 plus a payload that
identifies the stub.

| Function | Mapped REST intent | Status |
|---|---|---|
| `session-create` | `POST /sessions` (prof opens a session) | stub — v0.6.0 |
| `session-join` | `POST /sessions/:id/join` (student joins, gets fork URL) | stub — v0.6.0 |
| `session-get` | `GET /sessions/:id` (public metadata before join) | stub — v0.6.0 |
| `event-typing` | `POST /sessions/:id/events/typing` | stub — v0.6.0 |
| `event-tests` | `POST /sessions/:id/events/tests` | stub — v0.6.0 |
| `event-attention` | `POST /sessions/:id/events/attention` | stub — v0.6.0 |
| `event-submit` | `POST /sessions/:id/submit` (push notification → branch creation) | stub — v0.6.0 |

## Local development

Requires the Supabase CLI and Docker (for `supabase start`).

```bash
# install (macOS)
brew install supabase/tap/supabase

# from repo root
cd supabase

# one-time: start the local stack (Postgres, GoTrue, Studio, edge runtime)
supabase start

# serve all edge functions locally with hot reload
supabase functions serve

# reset local DB (drops + re-runs migrations + seed)
supabase db reset
```

Studio is exposed at <http://localhost:54323> and the local edge
runtime listens on the port shown by `supabase functions serve`.

## Deploying to the hosted project

> Do not run these blindly during v0.6.0 scaffold review — handlers are
> still stubs. These commands are documented for v0.7+.

```bash
# one-time: link this folder to the hosted project
supabase link --project-ref infoyuyekawclobqcmpe

# push the schema
supabase db push

# deploy a single function
supabase functions deploy session-create

# or deploy them all (loop — Supabase CLI does not yet support `--all`)
for fn in session-create session-join session-get \
          event-typing event-tests event-attention event-submit; do
  supabase functions deploy "$fn"
done
```

## Roadmap (v0.7+)

- **Auth**: GitHub device flow → Supabase JWT mapping
  (`auth/github/start`, `auth/github/poll`).
- **Real handlers** for all seven edge functions.
- **RLS policies**:
  - `sessions` readable by anyone with the session ID; writable only by
    the professor row's `auth.uid()`.
  - `students` insertable by the joining user only; readable by the
    professor + the student themselves.
  - `events` insertable by the owning student; readable by the prof.
- **Realtime**: subscribe the prof panel to `events` filtered by
  `session_id` (replaces the polling stub planned for v0.7).
- **GitHub side effects**: `event-submit` opens a branch on the
  professor's base repo using the prof's GitHub token.
