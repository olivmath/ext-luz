# Backend — Supabase

## Visão geral

```
┌─────────────────────────────────────────────────────────────┐
│                      Supabase                               │
│                                                             │
│   ┌──────────────────────────────────────┐                 │
│   │  Edge Functions (Deno)               │                 │
│   │                                      │                 │
│   │  session-create  session-join        │                 │
│   │  session-get     event-typing        │                 │
│   │  event-tests     event-attention     │                 │
│   │  event-submit    _shared/            │                 │
│   └──────────────┬───────────────────────┘                 │
│                  │ SQL (service_role, bypassa RLS)          │
│   ┌──────────────▼───────────────────────┐                 │
│   │  PostgreSQL                          │                 │
│   │                                      │                 │
│   │  sessions    students    events      │                 │
│   └──────────────┬───────────────────────┘                 │
│                  │ CDC (replica identity FULL)              │
│   ┌──────────────▼───────────────────────┐                 │
│   │  Realtime                            │                 │
│   │  postgres_changes (INSERT on events) │                 │
│   │  channel: events:session:<id>        │                 │
│   └──────────────────────────────────────┘                 │
│                                                             │
│  Project ID: infoyuyekawclobqcmpe                           │
│  FUNCTIONS_URL: https://infoyuyekawclobqcmpe.supabase.co/  │
│                 functions/v1                                │
└─────────────────────────────────────────────────────────────┘
```

---

## Schema do banco de dados

### `student_status_kind` (enum)

```sql
CREATE TYPE student_status_kind AS ENUM (
  'joined',
  'cloning',
  'typing',
  'tests-running',
  'tests-done',
  'attention-requested',
  'submitted'
);
```

### `sessions`

```sql
CREATE TABLE sessions (
  id          text PRIMARY KEY,           -- classId gerado pelo cliente ou retornado pelo backend
  title       text NOT NULL,
  base_repo   text NOT NULL,              -- "owner/repo" GitHub
  created_at  timestamptz DEFAULT now()
);
```

### `students`

```sql
CREATE TABLE students (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  session_id  text REFERENCES sessions(id) ON DELETE CASCADE,
  nick        text NOT NULL,              -- login GitHub do aluno
  joined_at   timestamptz DEFAULT now(),
  UNIQUE(session_id, nick)
);
```

### `events`

```sql
CREATE TABLE events (
  id          uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  session_id  text REFERENCES sessions(id) ON DELETE CASCADE,
  nick        text NOT NULL,
  kind        text NOT NULL,              -- ver student_status_kind (mais "joined", "cloning")
  payload     jsonb,                      -- depende do kind
  created_at  timestamptz DEFAULT now()
);
```

Índices:
- `idx_events_session_id` em `events(session_id)`
- `idx_events_session_nick` em `events(session_id, nick)`

A view `student_latest_event` (materializada? — confirmar) ou query de latest por nick é usada no `session-get` para construir o snapshot inicial.

### Payload por kind

| kind | payload |
|---|---|
| `joined` | `{}` |
| `cloning` | `{}` |
| `typing` | `{}` |
| `tests-running` | `{}` |
| `tests-done` | `{ passed: number, total: number }` |
| `attention-requested` | `{ on: boolean }` |
| `submitted` | `{ sha: string, branch_name: string, fork_url: string }` |

---

## Migrações

| Arquivo | Conteúdo |
|---|---|
| `20260504000000_init.sql` | Cria enum, tables `sessions`/`students`/`events`, índices |
| `20260504010000_realtime.sql` | Adiciona `events` à publicação `supabase_realtime` com `replica identity full` |
| `20260504020000_rls.sql` | RLS deny-all em `sessions`/`students`/`events` (edge functions usam service_role) |
| `20260504030000_events_realtime_select.sql` | Abre SELECT anon na tabela `events` para que o Realtime possa enviar as linhas completas ao cliente |

**Por que a migração 030000?** O Supabase Realtime com `postgres_changes` requer que o usuário `anon` tenha `SELECT` na tabela para receber as linhas completas. Sem isso, o `payload.new` chega vazio. A política RLS deny-all é mantida — a permissão é só para o Realtime, não para queries diretas.

---

## Edge Functions

Todas as funções:
- Estão em `supabase/functions/<nome>/index.ts` (Deno)
- Requerem `Authorization: Bearer <github_access_token>`
- Verificam autenticação via `_shared/` helpers
- Usam `service_role` para escrever no banco (bypassa RLS)
- Retornam JSON

### `session-create`

**Método:** POST  
**Body:** `{ baseRepo: string, title: string }`  
**Ação:** Cria registro em `sessions`, retorna `{ id, classId, baseRepo, title, joinUrl }`  
**Auth:** obrigatória (o prof precisa ser o criador)

```
POST /session-create
{ "baseRepo": "olivmath/cpf-validator", "title": "CPF · TDD" }

→ { "id": "a1b2", "classId": "a1b2", "baseRepo": "olivmath/cpf-validator",
    "title": "CPF · TDD", "joinUrl": "vscode://...?id=a1b2&repo=..." }
```

### `session-join`

**Método:** POST  
**Body:** `{ sessionId: string }`  
**Ação:** Valida que a sessão existe, cria registro em `students`, insere evento `joined` em `events`  
**Retorna:** `{ baseRepo: string, sessionId: string }`  
**Auth:** obrigatória (nick = login do token GitHub)

```
POST /session-join
{ "sessionId": "a1b2" }

→ { "baseRepo": "olivmath/cpf-validator", "sessionId": "a1b2" }
```

### `session-get`

**Método:** POST  
**Body:** `{ sessionId: string }`  
**Ação:** Retorna snapshot da sessão com alunos e último status de cada um  
**Retorna:** `{ session: {...}, students: StudentSnapshot[] }`  
**Auth:** obrigatória (só o prof deve chamar, mas qualquer autenticado funciona)

```
POST /session-get
{ "sessionId": "a1b2" }

→ {
    "session": { "id": "a1b2", "title": "CPF · TDD", "base_repo": "..." },
    "students": [
      {
        "nick": "alice",
        "displayName": "Alice",
        "avatarUrl": "https://github.com/alice.png?size=44",
        "status": "tests-done",
        "passed": 7,
        "total": 10,
        "lastEventAt": 1746400000000
      }
    ]
  }
```

### `event-typing`

**Método:** POST  
**Body:** `{ sessionId: string }`  
**Ação:** Insere evento `typing` na tabela `events`  
**Auth:** obrigatória (nick = login do token)

### `event-tests`

**Método:** POST  
**Body:** `{ sessionId: string, passed: number, total: number }`  
**Ação:** Insere evento `tests-done` com payload `{ passed, total }`  
**Auth:** obrigatória

### `event-attention`

**Método:** POST  
**Body:** `{ sessionId: string, on: boolean }`  
**Ação:** Insere evento `attention-requested` com payload `{ on }`  
**Auth:** obrigatória

### `event-submit`

**Método:** POST  
**Body:** `{ sessionId: string, sha: string, branch_name: string, fork_url: string }`  
**Ação:** Insere evento `submitted` com payload completo  
**Auth:** obrigatória

### `_shared/`

Helpers compartilhados entre as funções (ex: verificação do token GitHub, construção de resposta de erro, conexão com Postgres via `service_role`).

---

## Realtime

O cliente da extensão usa `@supabase/supabase-js` com configuração mínima:

```typescript
createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,    // sem localStorage no extension host
    autoRefreshToken: false,
  }
})
```

**Canal:** `events:session:<sessionId>`  
**Filtro:** `session_id=eq.<sessionId>`  
**Evento:** apenas `INSERT`

O SDK gerencia reconexão automaticamente. A extensão só loga mudanças de estado do canal.

O singleton do cliente (`cachedClient`) é criado uma vez e reutilizado. Não há autenticação Supabase — a auth é via GitHub Bearer nas Edge Functions. O Realtime usa a `anon_key` para se conectar.

---

## Autenticação (do ponto de vista do backend)

O backend **não tem autenticação própria** — depende inteiramente do token GitHub:

1. Cliente inclui `Authorization: Bearer <github_access_token>`
2. Edge Function faz `GET https://api.github.com/user` com o token
3. Se retornar `200`, extrai `login` como identificador do usuário
4. Se falhar (`401`, erro de rede), rejeita com `401`

O nick/login do GitHub é a chave de identidade em toda a camada de dados (`students.nick`, `events.nick`).

---

## Configuração da extensão (lado cliente)

Definida em `src/api/config.ts`:

```typescript
export const SUPABASE_URL = "https://infoyuyekawclobqcmpe.supabase.co";
export const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;
export const SUPABASE_ANON_KEY = "eyJ...";  // chave pública anon
```

Não há variável de ambiente em runtime — as constantes são compiladas no bundle.

---

## Observabilidade

Quando `ext-luz.logpanel: true` (setting do usuário), o Output channel `ext-luz` exibe:

```
[INFO]  rt subscribe events:session:a1b2
[DEBUG] api → POST session-join (bodyBytes=24)
[DEBUG] api ← 200 POST session-join (47ms) (bodyBytes=112)
[DEBUG] rt event session=a1b2 kind=typing nick=alice
[WARN]  heartbeat: event-typing failed: 401 not authenticated
```

O bearer token **nunca** aparece nos logs.
