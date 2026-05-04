# Supabase Integration & Mock Removal — Plan

> Spec: `docs/superpowers/specs/2026-05-04-supabase-integration-design.md`
> Goal: Remover todo mock da ext-luz, ligar tudo no Supabase, instrumentar logs.

## Pré-requisitos

```bash
supabase projects list 2>&1 | head -5    # confirma login
cat supabase/.temp/project-ref            # deve ser infoyuyekawclobqcmpe
```

Se não linkado: `supabase link --project-ref infoyuyekawclobqcmpe`.

---

## Tasks (ordem topológica)

### T1 — Migrations: Realtime + RLS

**Files:**
- Create: `supabase/migrations/20260504010000_realtime.sql`
- Create: `supabase/migrations/20260504020000_rls.sql`

Realtime:
```sql
alter publication supabase_realtime add table public.events;
alter table public.events replica identity full;
```

RLS deny-all (edge functions usam service role e bypassam):
```sql
alter table public.sessions enable row level security;
alter table public.students enable row level security;
alter table public.events enable row level security;
-- sem policies = deny all pra anon/authenticated
```

Aplicar: `supabase db push`.

---

### T2 — Backend shared utilities

**Files:**
- Create: `supabase/functions/_shared/log.ts`
- Create: `supabase/functions/_shared/db.ts`

`log.ts` exporta `log({ level, fn, request_id, session_id?, nick?, msg, extra? })` que faz `console.log(JSON.stringify({ ts: new Date().toISOString(), ...args }))`. Helpers `logInfo`, `logError`.

`db.ts` exporta:
- `createServiceClient()` — `createClient(SUPABASE_URL, SERVICE_ROLE_KEY)`
- `insertEvent({ session_id, nick, kind, payload })`
- `getSession(id)` / `getSnapshots(session_id)` / `upsertStudent({ session_id, nick, ... })`
- `createSession({ id, professor_login, base_repo, title })`

---

### T3 — Backend handlers de sessão

**Files:**
- Modify: `supabase/functions/session-create/index.ts`
- Modify: `supabase/functions/session-join/index.ts`
- Modify: `supabase/functions/session-get/index.ts`

`session-create`: gera id curto hex (4 chars), `createSession`, retorna `{ id, baseRepo, title, joinUrl }` onde joinUrl = `vscode://olivmath.ext-luz/join?id=${id}&repo=${baseRepo}`.

`session-join`: valida sessão existe e não terminou; busca user via GitHub `/user`; `upsertStudent`; `insertEvent({ kind: 'joined' })`; retorna `{ baseRepo, sessionId }`.

`session-get`: retorna `{ session, students: getSnapshots(id) }`.

Toda function: `requireGithubUser`, log de entrada/saída/erro com `request_id` (`crypto.randomUUID()`).

---

### T4 — Backend handlers de evento

**Files:**
- Modify: `supabase/functions/event-typing/index.ts`
- Modify: `supabase/functions/event-tests/index.ts`
- Modify: `supabase/functions/event-attention/index.ts`
- Modify: `supabase/functions/event-submit/index.ts`

Cada um: `requireGithubUser`, parse body, valida sessão existe, `insertEvent` com `kind` apropriado e `payload` específico:

| Function | kind | payload |
|---|---|---|
| event-typing | `'typing'` | `{}` |
| event-tests | `'tests-done'` | `{ passed, total, durationMs }` |
| event-attention | `'attention-requested'` | `{ on: boolean }` |
| event-submit | `'submitted'` | `{ sha, fork_url, branch_name }` |

Deploy: `supabase functions deploy <name> --no-verify-jwt` (cada uma).

---

### T5 — Frontend log levels

**Files:**
- Modify: `src/log.ts`

Manter `getOutput` existente. Adicionar `log.debug/info/warn/error(msg, extra?)`. Cada um prefixa `[level] msg` e pode anexar JSON. `debug` só escreve se `vscode.workspace.getConfiguration('ext-luz').get('logpanel') === true`.

---

### T6 — Frontend API client

**Files:**
- Modify: `src/api/client.ts`
- Modify: `src/errors.ts`

`apiCall(path, body?)`: log `debug` `→ POST ${path}`; mede `Date.now()`; após resposta, log `debug` `← ${status} ${ms}ms`. Em 4xx/5xx, lança `ApiError(status, message, body)`. Toda chamada pelo client espera `ApiError` ou genérico.

---

### T7 — Frontend Realtime wrapper

**Files:**
- Modify: `package.json` (dep `@supabase/supabase-js`)
- Create: `src/realtime/client.ts`

`subscribeSession(sessionId, onEvent): { dispose: () => void }`. Cria channel `events:session_id=eq.${id}` no `postgres_changes` filter. `onEvent(row)` recebe a linha. Loga subscribe/unsubscribe/event/disconnect.

---

### T8 — Frontend auth scope bump

**Files:**
- Modify: `src/auth/session.ts`

`SCOPES = ['repo']`. Atualiza tooltip / mensagens.

---

### T9 — Frontend `student/fork.ts`

**Files:**
- Create: `src/student/fork.ts`

`ensureFork({ owner, repo, token, login }): Promise<{ cloneUrl, isSelf: boolean }>`:
- Se `owner === login` → retorna `{ cloneUrl: 'https://github.com/${owner}/${repo}.git', isSelf: true }`, sem chamar API.
- `POST /repos/${owner}/${repo}/forks` (Authorization: `token ${token}`).
- Sucesso (202): retorna `clone_url` da fork.
- 422: assume fork já existe → `GET /repos/${login}/${repo}` pra pegar `clone_url`.
- Outros erros: log + throw.

Logar cada passo.

---

### T10 — Frontend `student/clone.ts`

**Files:**
- Modify: `src/student/clone.ts`

Recebe `cloneUrl` (não mais URL crua do prof). Logar fase inicial, progress lines (debug), exit code. Sem mudança de assinatura.

---

### T11 — Frontend `student/submit.ts`

**Files:**
- Modify: `src/student/submit.ts`

Após commit: `git push origin student/${sessionId}` (capture stderr); em erro, `log.error` + toast. Em sucesso, `apiCall('event-submit', { sessionId, sha, branch_name, fork_url })`.

---

### T12 — Frontend `student/heartbeat.ts`

**Files:**
- Create: `src/student/heartbeat.ts`

`startHeartbeat(sessionId): vscode.Disposable`. Listener `onDidChangeTextDocument`. Debounce 3s (timer). Ao disparar, `apiCall('event-typing', { sessionId })` (fire-and-forget, log error sem toast). Para no `dispose()`.

---

### T13 — Frontend tests event

**Files:**
- Create: `src/student/testsEvent.ts`
- Modify: `src/extension.ts`

`emitTestsEvent({ sessionId, passed, total, durationMs })` — `apiCall('event-tests', ...)`, fire-and-forget log error.

Em `extension.ts`, dentro do `createRunProfile` callback, após `runFoundryTests`, ler `statusTracker.snapshot()` e chamar `emitTestsEvent` se houver sessão ativa.

---

### T14 — Frontend `student/attention.ts`

**Files:**
- Modify: `src/student/attention.ts`

Toggle: `apiCall('event-attention', { sessionId, on })`. Loga.

---

### T15 — Frontend `professor/panel.ts` (delete mockData)

**Files:**
- Modify: `src/professor/panel.ts`
- Delete: `src/professor/mockData.ts`

Remove imports de `mockData`. Estado interno: `Map<nick, StudentSnapshot>`. Em `setActiveClass`, chama `session-get` para snapshot inicial e `subscribeSession` pra deltas. Em `onEvent(row)`: aplica row no Map e `_onDidChangeTreeData.fire()`. Cleanup: `dispose()` cancela channel.

Tooltip / item rendering reusa formato existente, com `students` reais em vez de mock.

---

### T16 — Frontend `professor/diff.ts`

**Files:**
- Modify: `src/professor/diff.ts`

Remove `MockDiffProvider` e `registerMockDiff` (deletar do `extension.ts` na T18). `openStudentDiff(student, file)` agora:
- Pega `fork_url` + `branch_name` do StudentSnapshot.
- Chama `GET /repos/${forkOwner}/${repo}/compare/main...${branch_name}` pra pegar lista de arquivos + patch.
- Pra cada arquivo, `vscode.diff(uriLeft, uriRight)` onde uriLeft é `https://raw.githubusercontent.com/${prof_repo}/main/${path}` (ou via API contents) e uriRight é `https://raw.githubusercontent.com/${forkOwner}/${repo}/${branch_name}/${path}`. Usar `vscode.workspace.registerTextDocumentContentProvider` com scheme custom `extluz-gh:` que faz fetch e devolve.

Logar cada fetch.

---

### T17 — Frontend `professor/createClass.ts`

**Files:**
- Modify: `src/professor/createClass.ts`

Remove `MOCK_REPO = "admin/test"` e o atalho. Remove menção no prompt placeholder.

---

### T18 — Frontend `extension.ts` cleanup

**Files:**
- Modify: `src/extension.ts`

Remove `import { ..., registerMockDiff }` e a chamada. Remove `joinMockSession` function inteira. Remove a branch `if (input === "test")` no Join with link. Mantém o handler do URI `vscode://`.

Wire heartbeat no activate quando há sessão de aluno: chama `startHeartbeat(session.sessionId)` e adiciona ao `subscriptions`.

---

### T19 — Testes (vitest)

**Files:**
- Create: `tests/fork.test.ts` — mock global `fetch`, testa cobertura: sucesso, 422 self, 422 já-existe, 401, owner-é-self bypass.
- Create: `tests/heartbeat.test.ts` — fake timers, valida debounce 3s, valida que só chama `apiCall` 1x mesmo com 5 keystrokes em <3s.
- Create: `tests/log.test.ts` — valida que `debug` só sai com setting; níveis prefixam corretamente.
- Create: `tests/api-client.test.ts` — mock fetch, valida ApiError em 4xx/5xx, valida que body inclui Authorization.

---

## Verification

Após T1-T18 (Agente 1) e T19 (Agente 2) completos:

```bash
npm run build       # tsc strict, deve passar limpo
npm run test        # vitest, todos verdes
```

Smoke manual:
1. `F5` na pasta — abre Extension Development Host
2. Sign in (scope `repo`)
3. Create class com repo real → confere link copiado
4. Em outra janela / outro user, Join → confere fork criada + clone
5. Editar arquivo → ver typing no painel do prof
6. Rodar test → ver score no painel
7. Submit → ver branch no GitHub + diff side-by-side abrindo

---

## Dispatch

- **Agente 1** (prod): T1–T18, escreve em `src/`, `supabase/`, `package.json`.
- **Agente 2** (tests): T19, escreve em `tests/`.

Deploy de edge functions é manual após T2-T4 (`supabase functions deploy`).

`supabase db push` aplicado pelo Agente 1 após T1.
