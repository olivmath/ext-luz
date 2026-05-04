# Supabase Integration & Mock Removal — Design

> Date: 2026-05-04
> Goal: Remover todo o código mock da ext-luz, integrar prof e aluno com Supabase real (Realtime + edge functions), e instrumentar logs verbosos pra debug.

## Decisões (fechadas no brainstorm)

| # | Decisão | Escolha |
|---|---|---|
| 1 | Mocks | **Nuke total** — atalhos `admin/test` (prof) e `test` (aluno) morrem; `mockData.ts`, `MockDiffProvider`, `joinMockSession` deletados |
| 2 | Submit | **Aluno empurra direto pra própria fork** com seu token GitHub (scope `repo`); etapa de `ensureFork` antes do clone |
| 3 | Realtime | **Supabase Realtime** via `postgres_changes` na tabela `events` filtrando por `session_id` |
| 4 | Typing | **Single event** `event-typing`, debounced 3s no client |
| 5 | Logs | **Client:** Output channel `ext-luz` com níveis `debug/info/warn/error`; debug só com `ext-luz.logpanel: true`. **Backend:** `console.log` JSON estruturado com `request_id`, `session_id`, `nick` |

## Arquitetura

```
┌─────────────────────────────────┐         ┌────────────────────────────┐
│  extensão (TS)                  │         │  Supabase (cloud)          │
│  ┌────────────────────────┐     │         │                            │
│  │ Modo prof              │     │         │  ┌──────────────────────┐  │
│  │  panel.ts (TreeView)   │◄────┼─Realtime┼──│ Postgres             │  │
│  │  + subscribe events    │     │ WS      │  │  sessions / students │  │
│  └────────────────────────┘     │         │  │  events + view       │  │
│                                 │         │  └──────────────────────┘  │
│  ┌────────────────────────┐     │         │                            │
│  │ Modo aluno             │     │         │  ┌──────────────────────┐  │
│  │  fork → clone → tests  │─────┼─POST───►│  │ Edge functions       │  │
│  │  heartbeat (3s deb.)   │     │         │  │  session-create      │  │
│  │  attention / submit    │     │         │  │  session-join        │  │
│  └────────────────────────┘     │         │  │  session-get         │  │
│                                 │         │  │  event-tests/typing/ │  │
│  ┌────────────────────────┐     │         │  │  attention/submit    │  │
│  │ auth (já existe)       │     │         │  └──────────────────────┘  │
│  │  scope: repo           │     │         │       │ INSERT events       │
│  └────────────────────────┘     │         │       ▼                     │
│                                 │         │  ┌──────────────────────┐  │
│  ┌────────────────────────┐     │         │  │ Functions Logs (JSON)│  │
│  │ log.ts (Output panel)  │     │         │  └──────────────────────┘  │
│  └────────────────────────┘     │         └────────────────────────────┘
└─────────────────────────────────┘
                  ▲
                  │ git push (token OAuth do aluno)
                  ▼
            ┌──────────────────────┐
            │ GitHub                │
            │  fork do aluno        │
            │  branch student/<id>  │
            └──────────────────────┘
```

**Princípios:**
- Sem servidor próprio. Tudo Supabase + GitHub APIs diretos do client.
- Eventos sempre via edge function (auth + validação) → INSERT em `events` → Realtime broadcast.
- Snapshot inicial via `session-get` (view `student_snapshots`); deltas via Realtime.
- Sem retry/reconnect próprio: SDK do Supabase trata reconexão Realtime; falhas de edge function bubblan como toast + log.

## Componentes

### Cliente (extensão)

| Arquivo | Status | Responsabilidade |
|---|---|---|
| `src/auth/session.ts` | Modify | Bumpa scope `read:user` → `repo` |
| `src/api/client.ts` | Modify | Logs (latency, status, body sem token); lança `ApiError` tipado |
| `src/realtime/client.ts` | Create | Wrapper `@supabase/supabase-js` Realtime: `subscribeSession(id, onEvent)`, cleanup |
| `src/student/fork.ts` | Create | `ensureFork(owner, repo, token)` idempotente; trata 422 self-fork |
| `src/student/clone.ts` | Modify | Usa URL da fork; loga cada fase |
| `src/student/submit.ts` | Modify | `git push origin student/<sessionId>` real, depois `POST /event-submit` |
| `src/student/heartbeat.ts` | Create | `onDidChangeTextDocument` debounce 3s → `POST /event-typing` |
| `src/student/testsEvent.ts` | Create | `emitTestsEvent({ passed, total, durationMs })` chamado no callback do `createRunProfile` em `extension.ts` quando o run completa |
| `src/extension.ts` | Modify | No `createRunProfile`, após `runFoundryTests`, chama `emitTestsEvent` com stats de `TestStatusTracker` |
| `src/student/attention.ts` | Modify | Toggle vira `POST /event-attention { on }` |
| `src/professor/panel.ts` | Modify | Remove mockData, snapshot via `session-get`, deltas via Realtime |
| `src/professor/diff.ts` | Modify | Remove `MockDiffProvider`; diff via `GET /repos/{fork}/compare/main...student/<id>` |
| `src/professor/createClass.ts` | Modify | Remove atalho `admin/test` |
| `src/extension.ts` | Modify | Remove `joinMockSession`, `registerMockDiff` |
| `src/log.ts` | Modify | Adiciona `debug/info/warn/error`; debug condicional ao setting |
| `src/professor/mockData.ts` | Delete | — |

### Backend (edge functions)

| Function | Status | Faz |
|---|---|---|
| `_shared/auth.ts` | Modify | Já valida bearer GitHub. Adicionar log estruturado |
| `_shared/log.ts` | Create | `log({ level, fn, request_id, session_id, nick, msg, extra })` → `console.log(JSON.stringify(...))` |
| `_shared/db.ts` | Create | Service-role client + helpers `insertEvent`, `getSession`, `getSnapshots`, `upsertStudent` |
| `session-create` | Modify | Já real. Adiciona INSERT em `sessions` |
| `session-join` | Modify | Valida sessão; UPSERT em `students`; INSERT event `joined`; retorna `{ baseRepo }` (cloneTarget é computado no client após `ensureFork`) |
| `session-get` | Modify | Retorna `{ session, students: [snapshot] }` da view |
| `event-typing` | Modify | INSERT `events { kind: 'typing' }` (sem payload) |
| `event-tests` | Modify | INSERT `events { kind: 'tests-done', payload: { passed, total, durationMs } }` |
| `event-attention` | Modify | INSERT `events { kind: 'attention-requested', payload: { on } }` |
| `event-submit` | Modify | INSERT `events { kind: 'submitted', payload: { sha, fork_url, branch_name } }` |

### Schema (migrations)

| Migration | Faz |
|---|---|
| `20260504000000_init.sql` | Já existe. Mantém. |
| `20260504010000_realtime.sql` | `alter publication supabase_realtime add table public.events;` + `alter table public.events replica identity full;` |
| `20260504020000_rls.sql` | Habilita RLS em `sessions`/`students`/`events` com policies "deny all" pra `anon` e `authenticated`. Edge functions usam service role (bypassa RLS) — onde toda lógica de autorização vive. RLS aqui é defesa em profundidade pra que ninguém com a anon key consiga ler/escrever direto. |

## Data flow

### Create class (prof)
1. Prof: Create class → input `owner/repo` + título
2. `POST /session-create` (auth: bearer GitHub) → INSERT em `sessions`, retorna `{ id, joinUrl }`
3. Client copia `joinUrl` pro clipboard, abre painel
4. Client chama `GET /session-get?id={id}` pra snapshot inicial (vazio)
5. Client subscribe Realtime: `events:session_id=eq.{id}`

### Join class (aluno)
1. Aluno cola URL → parse `session-id`
2. `POST /session-join { sessionId }` → valida sessão, UPSERT student, INSERT event `joined`, retorna `{ baseRepo }`
3. `ensureFork(owner, repo, token)` — `POST /repos/{owner}/{repo}/forks` (GitHub API, idempotente)
   - Sucesso: `cloneUrl = fork.clone_url`
   - Caso especial 422 self-fork (aluno é dono): pula fork, `cloneUrl = repo do prof`
4. Clone `cloneUrl` local em `~/Code/aulas/<repo>-<sessionId>`. `origin` aponta pra fork (ou repo do prof no caso 422)
5. Abre workspace; activation handler abre o painel

### Typing (aluno)
1. `onDidChangeTextDocument` dispara
2. Debounce 3s no client
3. `POST /event-typing { sessionId }` → INSERT events
4. Realtime broadcasts → prof painel marca "digitando..."
5. Painel server-side timeout: 30s sem novo `typing` → status volta pro último não-typing

### Tests (aluno)
1. `forge test` executa
2. Pós-resultado, `POST /event-tests { passed, total, durationMs }` → INSERT events
3. Realtime broadcasts → prof painel atualiza score

### Attention (aluno)
1. Toggle no botão da statusbar
2. `POST /event-attention { on }` → INSERT events
3. Realtime broadcasts → prof painel realça vermelho

### Submit (aluno)
1. Aluno: Submit
2. `git add -A && git commit -m "submission" && git push origin student/<sessionId>` (token OAuth)
3. `POST /event-submit { sha }` → INSERT events com `fork_url` + `branch_name`
4. Realtime broadcasts → prof painel expande aluno
5. Prof clica arquivo → diff via `GET /repos/{fork}/compare/main...student/<id>` (GitHub API)

## Error handling

| Caso | Tratamento |
|---|---|
| Edge function 401 | Toast "Re-autentique"; dispara `signOut` + `signIn` |
| Edge function 5xx | Toast "Backend indisponível, tente em 30s"; `log.error` payload + status |
| Realtime disconnect | SDK reconnecta sozinho; `log.warn` cada reconexão |
| GitHub API 4xx | Toast com `error.message` da GitHub; `log.error` URL + status |
| `ensureFork` 422 self-fork | Detecta, pula fork, segue com repo do prof |
| `git push` falha | Toast com stderr; mantém commit local pra retry manual |
| `forge` ausente | Mensagem existente do `forge.ts` mantida |

## Logging

### Cliente
- `src/log.ts`: API `log.debug/info/warn/error`. Cada chamada formata `[ext-luz][module] msg`
- Debug só sai se `ext-luz.logpanel === true` (setting já existe)
- Cada API call: `log.debug` com URL, status, latency, tamanho do body
- Cada Realtime event: `log.debug "rt event session=<id> kind=<k> nick=<n>"`
- Cada erro: `log.error msg + stack`
- Estados de sessão: `log.info "session.transition joined → cloning"`

### Backend
- `_shared/log.ts` com formato JSON: `{ ts, level, fn, request_id, session_id, nick, msg, extra }`
- Toda edge function loga: entrada (method, path), validação auth, query/insert, saída (status, latency)
- Logs vão pro Supabase Functions Logs nativo (sem pipeline extra)

## Testing
- vitest existente continua
- Adicionar units pra `fork.ts` (mock `fetch`), `heartbeat.ts` (debounce timing com fake timers), `api/client.ts` (mapeamento de erro)
- Sem E2E — smoke manual via Extension Development Host

## Out of scope
- GitHub App (PAT/App fica pra v1.x; aluno empurra direto via OAuth)
- Submissão de logs do client pro backend
- Comentário inline no diff (V2 do SPEC.md)
- Edição colaborativa
- Webview migration do classroom panel (mantém TreeView por enquanto)
- Idle timeout server-side automatizado (UI computa o timeout localmente)
