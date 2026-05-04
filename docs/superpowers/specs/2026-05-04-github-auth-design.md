# GitHub Auth — Design Spec

> 2026-05-04 · escopo travado para implementação

## Goal

Após instalar o `.vsix`, o usuário **precisa logar com GitHub antes de
qualquer feature**. Login é gate explícito, não lazy. UX-alvo:

```
1. instala  → 2. clica "Sign in with GitHub" → 3. consente no prompt nativo → 4. usa
```

Sem device flow custom, sem OAuth App nosso, sem `auth.users` sintético,
sem schema migration. A camada de autenticação reusa a API
`vscode.authentication` que o VS Code já implementa.

## Não-objetivos

- Supabase Auth (`auth.users`, JWT custom, RLS por `auth.uid()`) — **out**
- OAuth App registrado pelo `olivmath` — **out** (VS Code provê o seu)
- Device flow code (start/poll endpoints) — **out**
- GitHub App pra branch creation no submit — **out** (Fase 5, separado)
- Refresh token logic — **out** (VS Code gerencia)
- E-mail/password ou outros providers — **out**

## Escopo

**In:**

- Comando `ext-luz.signIn` que chama `vscode.authentication.getSession('github', ['read:user'], { createIfNone: true })`
- Comando `ext-luz.signOut` que limpa cache local (não revoga GitHub side — só deslinka)
- Welcome view (gate): se sem sessão, painel mostra botão único "Sign in with GitHub"; após login, mostra UI normal (Create class / Join with link)
- Status bar item com `@login` quando autenticado
- Cliente HTTP (`src/api/client.ts`) que injeta `Authorization: Bearer <token>` em toda chamada a edge function
- Edge function helper (`_shared/auth.ts`) que valida token via `GET https://api.github.com/user`, com cache em memória de 60s
- Migração silenciosa de session storage: token nunca é persistido pela extensão; `vscode.authentication` é fonte da verdade

**Out (já listado em "não-objetivos").**

## Stack

| Camada | Escolha | Por quê |
|---|---|---|
| Auth client | `vscode.authentication.getSession('github', …)` | API nativa, OAuth App embutido, sem registro |
| Scope GitHub | `['read:user']` | Único pedaço necessário (login + id + avatar) |
| Token storage | gerenciado pelo VS Code | Não tocar `SecretStorage` manualmente |
| Backend validation | `GET api.github.com/user` | Trust mínimo, fonte da verdade GitHub |
| Cache de validação | `Map<token, { user, expiresAt }>` em memória da edge function | TTL 60s; 50 alunos × 1 evento/3s ≈ 1k req/min, mas com cache reduz pra ~50 req/min ao GitHub |
| Identidade no schema | `text` (login) — sem mudança | Edge function valida o token e confia no `user.login` recebido |

## UX flow detalhado

### Estado: deslogado

Welcome view do `ext-luz` (View Container atual) mostra **só** este painel:

```
  ext-luz

  Sign in with your GitHub account to create
  classes, join with a link, and submit work.

  [ $(github) Sign in with GitHub ]
```

Botão dispara o comando `ext-luz.signIn`. Ações antigas
(`Create class`, `Join with link`) ficam **escondidas via `when` clause**
até existir sessão (`ext-luz:authenticated == true`).

### Estado: logado

Welcome view restaura a UI normal:

- `Create class`
- `Join with link`
- (mock shortcuts em dev)

Status bar mostra `$(github) @<login>` (clicável → `ext-luz.signOut`).

### Sign-out

Comando `ext-luz.signOut`:

- Não chama GitHub revoke (overhead pra UX que ninguém pede)
- Esquece a referência local; chama `vscode.authentication.getSession('github', [], { clearSessionPreference: true })` na próxima vez
- Estado volta pro welcome view de signin

## Arquitetura

### Extension

```
src/auth/
├── session.ts        ← getCurrentSession(), signIn(), signOut(), onDidChange
├── context.ts        ← seta vscode.commands.executeCommand('setContext', 'ext-luz:authenticated', bool)
└── statusbar.ts      ← StatusBarItem reactivo a session changes

src/api/
├── client.ts         ← apiCall(path, body) — injeta Authorization header
└── endpoints.ts      ← funções tipadas: createSession(), joinSession(), postEvent(...)

src/extension.ts      ← +signIn/signOut commands; gate de ativação
```

### Edge functions (`supabase/functions/`)

```
_shared/
└── auth.ts            ← requireGithubUser(req): Promise<{ login, id, avatar_url }>
                          ← lê Authorization header
                          ← consulta cache (60s TTL)
                          ← se miss: GET api.github.com/user; popula cache
                          ← throw 401 se inválido

session-create/index.ts ← await requireGithubUser(req); trust user.login
session-join/index.ts   ← await requireGithubUser(req); upsert students(nick=user.login)
session-get/index.ts    ← await requireGithubUser(req); só metadados públicos
event-typing/index.ts   ← await requireGithubUser(req); INSERT events com nick=user.login
event-tests/index.ts    ← idem
event-attention/index.ts← idem
event-submit/index.ts   ← idem (em Fase 5 também aciona GitHub App pra criar branch)
```

`_shared/auth.ts` esboço:

```ts
const cache = new Map<string, { value: GithubUser; expiresAt: number }>();
const TTL_MS = 60_000;

export type GithubUser = {
  login: string;
  id: number;
  avatar_url: string;
};

export async function requireGithubUser(req: Request): Promise<GithubUser> {
  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer (.+)$/i.exec(auth);
  if (!m) throw httpError(401, "missing bearer token");
  const token = m[1];

  const hit = cache.get(token);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const r = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "ext-luz-edge",
      Accept: "application/vnd.github+json",
    },
  });
  if (!r.ok) throw httpError(401, `github /user ${r.status}`);
  const u = await r.json();
  const value = { login: u.login, id: u.id, avatar_url: u.avatar_url };
  cache.set(token, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}
```

### Schema

**Sem alteração.** Migration `20260504000000_init.sql` (sessions com
`professor_login text`, students com `nick text`) permanece. Edge
functions usam `service_role` direto no Postgres; `anon`/`authenticated`
roles **não recebem `GRANT`** em nenhuma tabela. Único caminho pro DB é
edge function autenticada → service role.

Decisão: **não habilitar RLS** nas tabelas. Edge function é o único
ingress, então RLS seria defesa em profundidade redundante. Quando
existir Realtime (Fase 4), revisitar — Realtime exige RLS.

## Componentes — detalhes

### `src/auth/session.ts`

```ts
import * as vscode from "vscode";

export type Session = {
  accessToken: string;
  login: string;       // session.account.label
  githubId: string;    // session.account.id
};

const SCOPES = ["read:user"] as const;

export async function getCurrentSession(): Promise<Session | undefined> {
  const s = await vscode.authentication.getSession("github", [...SCOPES], {
    createIfNone: false,
    silent: true,
  });
  return s ? toSession(s) : undefined;
}

export async function signIn(): Promise<Session> {
  const s = await vscode.authentication.getSession("github", [...SCOPES], {
    createIfNone: true,
  });
  if (!s) throw new Error("sign-in cancelled");
  return toSession(s);
}

export async function signOut(): Promise<void> {
  // VS Code não tem revoke por extensão; clearSessionPreference força
  // próxima getSession a perguntar de novo.
  await vscode.authentication.getSession("github", [...SCOPES], {
    clearSessionPreference: true,
    createIfNone: false,
  });
}

export const onDidChangeSession = vscode.authentication.onDidChangeSessions;

function toSession(s: vscode.AuthenticationSession): Session {
  return {
    accessToken: s.accessToken,
    login: s.account.label,
    githubId: s.account.id,
  };
}
```

### `src/auth/context.ts`

```ts
import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

const KEY = "ext-luz:authenticated";

export function installAuthContext(ctx: vscode.ExtensionContext): void {
  const sync = async () => {
    const s = await getCurrentSession();
    await vscode.commands.executeCommand("setContext", KEY, !!s);
  };
  ctx.subscriptions.push(onDidChangeSession(() => sync()));
  sync();
}
```

### `src/api/client.ts`

```ts
import { getCurrentSession } from "../auth/session";

const SUPABASE_URL = "https://infoyuyekawclobqcmpe.supabase.co";

export async function apiCall<T>(
  path: string,
  body: unknown,
  init: RequestInit = {}
): Promise<T> {
  const session = await getCurrentSession();
  if (!session) throw new Error("not authenticated");

  const r = await fetch(`${SUPABASE_URL}/functions/v1/${path}`, {
    method: init.method ?? "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${session.accessToken}`,
      ...(init.headers ?? {}),
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    throw new Error(`${path} ${r.status}: ${text}`);
  }
  return r.json() as Promise<T>;
}
```

Nota: header se chama `authorization` (minúsculo), padrão fetch.

### `src/auth/statusbar.ts`

```ts
import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

export function installStatusBar(ctx: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    -100
  );
  item.command = "ext-luz.signOut";
  ctx.subscriptions.push(item);

  const sync = async () => {
    const s = await getCurrentSession();
    if (s) {
      item.text = `$(github) @${s.login}`;
      item.tooltip = "ext-luz: click to sign out";
      item.show();
    } else {
      item.hide();
    }
  };
  ctx.subscriptions.push(onDidChangeSession(() => sync()));
  sync();
}
```

### Welcome view gate (`package.json`)

Atual welcome view do ext-luz vai virar duas views via `when`:

```jsonc
"contributes": {
  "viewsWelcome": [
    {
      "view": "ext-luz.welcome",
      "contents": "Sign in with your GitHub account to create classes, join with a link, and submit work.\n\n[$(github) Sign in with GitHub](command:ext-luz.signIn)",
      "when": "!ext-luz:authenticated"
    },
    {
      "view": "ext-luz.welcome",
      "contents": "[$(add) Create class](command:ext-luz.createClass)\n[$(link) Join with link](command:ext-luz.joinWithLink)",
      "when": "ext-luz:authenticated"
    }
  ],
  "commands": [
    { "command": "ext-luz.signIn",  "title": "ext-luz: Sign in with GitHub" },
    { "command": "ext-luz.signOut", "title": "ext-luz: Sign out" }
  ]
}
```

## Erros e edge cases

| Cenário | Comportamento |
|---|---|
| Usuário cancela o prompt de signin | `signIn()` lança; UI exibe erro toast curto, gate volta pro welcome |
| Token GitHub expira / é revogado fora da IDE | Próxima `apiCall` recebe 401 → extension chama `signOut()` + abre welcome |
| Network down durante validação no edge | edge devolve 502; client mostra retry; cache salva quando disponível |
| Cache de 60s no edge serve token revogado | Aceitável: janela de 60s. Em features sensíveis (submit) a Fase 5 vai re-validar com revoke check |
| 2 sessões VS Code no mesmo machine | `vscode.authentication` é per-machine; ambas compartilham, sem conflito |

## Settings

Nenhum novo. (Ainda não há `ext-luz.api.url` configurável — endpoint
hardcoded por enquanto. Se precisar, vira setting na Fase 4.)

## Riscos

| Risco | Mitigação |
|---|---|
| GitHub muda formato de `/user` | Resposta tipada via Zod opcional; smoke test no Edge function ao deployar |
| Rate limit no `/user` (5000/h por usuário) | Cache de 60s; em pico de 50 alunos × 1 chamada/min = 50/min, sobra |
| Edge function memória zerada (cold start) | Cache reconstroi naturalmente; primeira request paga ~150ms extra, ok |
| Cache cresce sem bound | Map com TTL é suficiente pra v1; se virar problema, LRU com cap 1000 |
| `getSession` no `setContext` race com ativação | Welcome view aceita estado falso por ms; rerender quando context atualiza |

## Migração do código atual

Hoje (`src/extension.ts`) tem comandos `Create class` / `Join with link`
desbloqueados desde activate. Mudanças:

1. Adicionar `installAuthContext()` e `installStatusBar()` no início de `activate`
2. Registrar `ext-luz.signIn` e `ext-luz.signOut`
3. Reescrever a welcome view (`viewsWelcome` no `package.json`)
4. Em `Create class` / `Join with link` / `Submit` / etc, no início, chamar `getCurrentSession()` e abortar com erro se ausente (defesa em profundidade — gate visual já cobre, mas evita comandos disparados via Command Palette)
5. Substituir o mock que usa `git config user.name` como nick pelo `session.login`

## Como verificar (smoke)

| # | Ação | Esperado |
|---|---|---|
| 1 | Instalar `.vsix` em VS Code limpo | Welcome view mostra só "Sign in with GitHub" |
| 2 | Clicar "Sign in" | Prompt nativo do VS Code; consentir | 
| 3 | Após consentir | Welcome view troca pra Create/Join; status bar mostra `@login` |
| 4 | Clicar status bar | Sign out; welcome volta pra signin |
| 5 | Sign in de novo | Prompt nativo aparece de novo (clearSessionPreference) |
| 6 | Create class autenticado | Edge function `session-create` recebe token, valida, cria session |
| 7 | Revogar token em `github.com/settings/applications` | Próxima `apiCall` recebe 401 → extension volta pro signin |

## Próximo passo

Após este spec aprovado: invocar `superpowers:writing-plans` pra produzir
plano de implementação por task.
