# GitHub Auth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adicionar gate de login GitHub na ext-luz: instala → "Sign in with GitHub" → libera Create class / Join with link. Backend (edge function `session-create`) passa a validar o token via GitHub `/user`.

**Architecture:** Cliente usa `vscode.authentication.getSession('github', ['read:user'])` (OAuth App embutido do VS Code, sem registro nosso). Estado vai pra context key `ext-luz.authenticated` que esconde/mostra welcome view. Toda chamada a edge function injeta `Authorization: Bearer <github_token>`. Edge function `_shared/auth.ts` valida token via `GET api.github.com/user` com cache em memória de 60s. Sem Supabase Auth, sem schema migration, sem RLS.

**Tech Stack:** TypeScript strict, `vscode` ≥ 1.74 API, Deno (Supabase edge runtime), Supabase CLI ≥ 2.79 (já presente: 2.90).

**Spec:** `docs/superpowers/specs/2026-05-04-github-auth-design.md`

---

### File structure

| Path | Status | Responsibility |
|---|---|---|
| `src/auth/session.ts` | Create | Wrapper de `vscode.authentication`, exporta `Session` type, `getCurrentSession`, `signIn`, `signOut`, `onDidChangeSession` |
| `src/auth/context.ts` | Create | Sincroniza context key `ext-luz.authenticated` com a sessão |
| `src/auth/statusbar.ts` | Create | StatusBarItem com `@login` quando autenticado |
| `src/api/client.ts` | Create | `apiCall(path, body)` injeta bearer token |
| `src/extension.ts` | Modify | Registra `signIn` / `signOut` / `dev.ping`; instala context + statusbar |
| `package.json` | Modify | Adiciona comandos + 2ª `viewsWelcome` entry (gate signin) |
| `supabase/functions/_shared/auth.ts` | Create | `requireGithubUser(req)` valida token GitHub, cache 60s |
| `supabase/functions/session-create/index.ts` | Modify | Substitui stub 501 por `requireGithubUser` + echo `{ login }` |

**Não inclui** (ficam pra plano de Fase 3): handlers reais de session-join, session-get, event-*; persistência em DB; Realtime.

---

### Pré-requisito (uma vez antes do Task 1)

- [ ] **Confirmar working tree limpa**

```bash
cd /Users/olivmath/Documents/dev/ext-luz && git status --short
```
Expected: vazio. Se tiver arquivos modificados (refactor de `forge/`), commitar / stashar antes de começar — **não misturar com auth**.

- [ ] **Confirmar Supabase CLI logado e linkado**

```bash
cd /Users/olivmath/Documents/dev/ext-luz && supabase projects list 2>&1 | head -5
```
Expected: lista projetos incluindo `infoyuyekawclobqcmpe`. Se "not logged in", rodar `supabase login`.

```bash
cd /Users/olivmath/Documents/dev/ext-luz && cat supabase/.temp/project-ref 2>/dev/null
```
Expected: `infoyuyekawclobqcmpe` ou arquivo não existe (nunca linkado).

Se nunca linkado:
```bash
cd /Users/olivmath/Documents/dev/ext-luz && supabase link --project-ref infoyuyekawclobqcmpe
```

---

### Task 1: Auth session module

**Files:**
- Create: `src/auth/session.ts`

- [ ] **Step 1: Criar o módulo**

Crie `src/auth/session.ts`:

```ts
import * as vscode from "vscode";

const SCOPES = ["read:user"] as const;

export type Session = {
  accessToken: string;
  login: string;
  githubId: string;
};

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

- [ ] **Step 2: Build verification**

Run: `cd /Users/olivmath/Documents/dev/ext-luz && npm run build`
Expected: exit 0, sem erros.

- [ ] **Step 3: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add src/auth/session.ts
git commit -m "feat(auth): add vscode github session wrapper"
```

---

### Task 2: Auth context key sync

**Files:**
- Create: `src/auth/context.ts`

- [ ] **Step 1: Criar o módulo**

Crie `src/auth/context.ts`:

```ts
import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

const KEY = "ext-luz.authenticated";

export function installAuthContext(ctx: vscode.ExtensionContext): () => Promise<void> {
  const sync = async (): Promise<void> => {
    const s = await getCurrentSession();
    await vscode.commands.executeCommand("setContext", KEY, !!s);
  };
  ctx.subscriptions.push(
    onDidChangeSession((e) => {
      if (e.provider.id === "github") sync();
    })
  );
  void sync();
  return sync;
}
```

Notas:
- Filtra `onDidChangeSessions` por provider `github` — outras extensões podem disparar o evento pra outros providers, sem ter relação.
- Retorna `sync` pra callers chamarem manualmente após `signIn` / `signOut` (caso o evento demore a propagar).

- [ ] **Step 2: Build verification**

Run: `cd /Users/olivmath/Documents/dev/ext-luz && npm run build`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add src/auth/context.ts
git commit -m "feat(auth): sync ext-luz.authenticated context key"
```

---

### Task 3: Status bar

**Files:**
- Create: `src/auth/statusbar.ts`

- [ ] **Step 1: Criar o módulo**

Crie `src/auth/statusbar.ts`:

```ts
import * as vscode from "vscode";
import { getCurrentSession, onDidChangeSession } from "./session";

export function installStatusBar(ctx: vscode.ExtensionContext): () => Promise<void> {
  const item = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    -100
  );
  item.command = "ext-luz.signOut";
  ctx.subscriptions.push(item);

  const sync = async (): Promise<void> => {
    const s = await getCurrentSession();
    if (s) {
      item.text = `$(github) @${s.login}`;
      item.tooltip = "ext-luz: click to sign out";
      item.show();
    } else {
      item.hide();
    }
  };

  ctx.subscriptions.push(
    onDidChangeSession((e) => {
      if (e.provider.id === "github") sync();
    })
  );
  void sync();
  return sync;
}
```

- [ ] **Step 2: Build verification**

Run: `cd /Users/olivmath/Documents/dev/ext-luz && npm run build`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add src/auth/statusbar.ts
git commit -m "feat(auth): status bar shows @login when signed in"
```

---

### Task 4: Welcome view gate + comandos no `package.json`

**Files:**
- Modify: `package.json` (sections: `commands`, `viewsWelcome`)

- [ ] **Step 1: Adicionar comandos**

Em `package.json`, dentro de `contributes.commands` (mantenha os existentes; **adicione** estes três no fim do array):

```json
{
  "command": "ext-luz.signIn",
  "title": "ext-luz: Sign in with GitHub",
  "icon": "$(github)"
},
{
  "command": "ext-luz.signOut",
  "title": "ext-luz: Sign out"
},
{
  "command": "ext-luz.dev.ping",
  "title": "ext-luz: Dev — ping session-create"
}
```

- [ ] **Step 2: Reescrever `viewsWelcome`**

Localize a entrada atual:

```json
"viewsWelcome": [
  {
    "view": "ext-luz.testTree",
    "contents": "[$(add) Create class](command:ext-luz.createClass)\n\n[$(link) Join with link](command:ext-luz.joinSession)",
    "when": "!ext-luz.sessionActive"
  }
],
```

Substitua pelo bloco com gate:

```json
"viewsWelcome": [
  {
    "view": "ext-luz.testTree",
    "contents": "Sign in with your GitHub account to create classes, join with a link, and submit work.\n\n[$(github) Sign in with GitHub](command:ext-luz.signIn)",
    "when": "!ext-luz.authenticated"
  },
  {
    "view": "ext-luz.testTree",
    "contents": "[$(add) Create class](command:ext-luz.createClass)\n\n[$(link) Join with link](command:ext-luz.joinSession)",
    "when": "ext-luz.authenticated && !ext-luz.sessionActive"
  }
],
```

Mudanças: primeira entrada nova (gate), segunda ganha cláusula `ext-luz.authenticated &&`. Sem login, só o gate aparece; com login + sem session ativa, aparecem Create / Join.

- [ ] **Step 3: Build verification**

Run: `cd /Users/olivmath/Documents/dev/ext-luz && npm run build`
Expected: exit 0 (TypeScript não lê o package.json — esta verificação só garante que a build não regrediu).

- [ ] **Step 4: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add package.json
git commit -m "feat(auth): welcome view gate + signIn/signOut commands"
```

---

### Task 5: Wire signIn/signOut/context/statusbar em `extension.ts`

**Files:**
- Modify: `src/extension.ts`

- [ ] **Step 1: Adicionar imports**

No topo de `src/extension.ts`, **adicione** estas linhas após os imports existentes:

```ts
import { installAuthContext } from "./auth/context";
import { installStatusBar } from "./auth/statusbar";
import { signIn, signOut, getCurrentSession } from "./auth/session";
```

- [ ] **Step 2: Instalar context + statusbar no `activate`**

Localize o início da função `activate(...)`. Logo no topo do corpo (depois das primeiras linhas de boilerplate, antes dos `registerCommand`s), **adicione**:

```ts
  const syncAuthContext = installAuthContext(context);
  const syncStatusBar = installStatusBar(context);
```

- [ ] **Step 3: Registrar comando `ext-luz.signIn`**

Junto com os outros `registerCommand` existentes em `activate`, **adicione**:

```ts
  context.subscriptions.push(
    vscode.commands.registerCommand("ext-luz.signIn", async () => {
      try {
        const s = await signIn();
        await syncAuthContext();
        await syncStatusBar();
        vscode.window.showInformationMessage(`ext-luz: signed in as @${s.login}`);
      } catch (err) {
        vscode.window.showErrorMessage(`ext-luz sign-in failed: ${err}`);
      }
    })
  );
```

- [ ] **Step 4: Registrar comando `ext-luz.signOut`**

Logo em seguida, **adicione**:

```ts
  context.subscriptions.push(
    vscode.commands.registerCommand("ext-luz.signOut", async () => {
      await signOut();
      await syncAuthContext();
      await syncStatusBar();
      vscode.window.showInformationMessage("ext-luz: signed out");
    })
  );
```

- [ ] **Step 5: Build verification**

Run: `cd /Users/olivmath/Documents/dev/ext-luz && npm run build`
Expected: exit 0.

- [ ] **Step 6: Smoke test (primeiro!) — gate funciona**

Abra o repo no VS Code. `F5` lança Extension Development Host.

Janela DevHost:
1. Abrir a sidebar do ext-luz (ícone na activity bar).
2. Esperado: welcome view mostra apenas o botão `$(github) Sign in with GitHub`.
3. Clicar nele.
4. Esperado: prompt nativo do VS Code "ext-luz wants to sign in with GitHub". Consentir.
5. Esperado: welcome view troca pra `Create class` / `Join with link`. Status bar (canto direito) mostra `$(github) @<seu-login>`.
6. Clicar no item da status bar.
7. Esperado: signed-out toast; welcome view volta pro botão de signin.

Se algo falha:
- `Ctrl+Shift+I` no DevHost → Console — checar erros.
- Verifique `ext-luz.authenticated` via `Developer: Inspect Context Keys` (Command Palette).

- [ ] **Step 7: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add src/extension.ts
git commit -m "feat(auth): wire signIn/signOut commands + context + status bar"
```

---

### Task 6: API client

**Files:**
- Create: `src/api/client.ts`

- [ ] **Step 1: Criar o módulo**

Crie `src/api/client.ts`:

```ts
import { getCurrentSession } from "../auth/session";

const SUPABASE_URL = "https://infoyuyekawclobqcmpe.supabase.co";

export type ApiError = {
  status: number;
  message: string;
};

export async function apiCall<T>(
  path: string,
  body?: unknown,
  init: { method?: string; headers?: Record<string, string> } = {}
): Promise<T> {
  const session = await getCurrentSession();
  if (!session) {
    throw asError(401, "not authenticated");
  }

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
    throw asError(r.status, text || r.statusText);
  }
  return (await r.json()) as T;
}

function asError(status: number, message: string): Error & ApiError {
  const e = new Error(`api ${status}: ${message}`) as Error & ApiError;
  e.status = status;
  e.message = message;
  return e;
}
```

Nota: header em minúsculo segue padrão do `fetch` Web API.

- [ ] **Step 2: Build verification**

Run: `cd /Users/olivmath/Documents/dev/ext-luz && npm run build`
Expected: exit 0.

- [ ] **Step 3: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add src/api/client.ts
git commit -m "feat(api): add bearer-injecting api client"
```

---

### Task 7: Edge function auth helper (`_shared/auth.ts`)

**Files:**
- Create: `supabase/functions/_shared/auth.ts`

- [ ] **Step 1: Criar diretório e módulo**

Run:
```bash
mkdir -p /Users/olivmath/Documents/dev/ext-luz/supabase/functions/_shared
```

Crie `supabase/functions/_shared/auth.ts`:

```ts
export type GithubUser = {
  login: string;
  id: number;
  avatar_url: string;
};

const cache = new Map<string, { value: GithubUser; expiresAt: number }>();
const TTL_MS = 60_000;

export class AuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function bearerToken(req: Request): string {
  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer (.+)$/i.exec(auth);
  if (!m) throw new AuthError(401, "missing bearer token");
  return m[1];
}

export async function requireGithubUser(req: Request): Promise<GithubUser> {
  const token = bearerToken(req);
  const hit = cache.get(token);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const r = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${token}`,
      "User-Agent": "ext-luz-edge",
      Accept: "application/vnd.github+json",
    },
  });
  if (!r.ok) throw new AuthError(401, `github /user ${r.status}`);
  const u = (await r.json()) as { login: string; id: number; avatar_url: string };
  const value: GithubUser = { login: u.login, id: u.id, avatar_url: u.avatar_url };
  cache.set(token, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}

export function authErrorResponse(err: unknown): Response {
  if (err instanceof AuthError) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: err.status,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ error: "internal" }), {
    status: 500,
    headers: { "content-type": "application/json" },
  });
}
```

- [ ] **Step 2: Sanity check sintático**

Edge functions rodam Deno; não há build local sem `supabase functions serve`. Confirmação rápida via Deno CLI se disponível:

```bash
deno check /Users/olivmath/Documents/dev/ext-luz/supabase/functions/_shared/auth.ts 2>&1 | head -5
```
Expected: sem erros (ou "deno: command not found", aceitável — vamos validar via deploy no Task 8).

- [ ] **Step 3: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add supabase/functions/_shared/auth.ts
git commit -m "feat(edge): _shared/auth.ts validates github bearer token"
```

---

### Task 8: Wire `session-create` com auth (smoke proof end-to-end)

**Files:**
- Modify: `supabase/functions/session-create/index.ts`

- [ ] **Step 1: Substituir o stub**

Substitua `supabase/functions/session-create/index.ts` por:

```ts
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import {
  AuthError,
  authErrorResponse,
  requireGithubUser,
} from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(),
    });
  }

  try {
    const user = await requireGithubUser(req);
    return new Response(
      JSON.stringify({
        ok: true,
        login: user.login,
        avatar_url: user.avatar_url,
        github_id: user.id,
        note: "auth-only smoke; real session creation lands in Fase 3",
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
          ...corsHeaders(),
        },
      }
    );
  } catch (err) {
    if (err instanceof AuthError) return authErrorResponse(err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { "content-type": "application/json", ...corsHeaders() },
    });
  }
});

function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
  };
}
```

Notas:
- Resposta intencionalmente magra (echo do login) — DB write entra na Fase 3.
- CORS aberto porque a extensão chama de "any" origin (no VS Code não há origin formal).

- [ ] **Step 2: Deploy da function**

Run:
```bash
cd /Users/olivmath/Documents/dev/ext-luz && supabase functions deploy session-create --project-ref infoyuyekawclobqcmpe
```
Expected: `Deployed Function session-create on project infoyuyekawclobqcmpe`. Sem erros de tipo Deno.

- [ ] **Step 3: Smoke test via curl (sem token → 401)**

Run:
```bash
curl -s -o /dev/null -w "%{http_code}\n" \
  -X POST \
  https://infoyuyekawclobqcmpe.supabase.co/functions/v1/session-create
```
Expected: `401`.

- [ ] **Step 4: Smoke test via curl (com token GitHub → 200)**

Pegar um token GitHub temporário (PAT ou token de qualquer dev token vault). Substituir `<TOKEN>` abaixo:

```bash
curl -s -X POST \
  -H "authorization: Bearer <TOKEN>" \
  https://infoyuyekawclobqcmpe.supabase.co/functions/v1/session-create
```
Expected: `{"ok":true,"login":"<seu-login>",...}`.

- [ ] **Step 5: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add supabase/functions/session-create/index.ts
git commit -m "feat(edge): session-create validates github token and echoes login"
```

---

### Task 9: Comando dev `ext-luz.dev.ping` para teste end-to-end

**Files:**
- Modify: `src/extension.ts`

- [ ] **Step 1: Importar apiCall**

No topo de `src/extension.ts`, **adicione** após os imports de auth:

```ts
import { apiCall } from "./api/client";
```

- [ ] **Step 2: Registrar comando**

Junto com os outros `registerCommand` (depois do `signOut`), **adicione**:

```ts
  context.subscriptions.push(
    vscode.commands.registerCommand("ext-luz.dev.ping", async () => {
      try {
        const r = await apiCall<{ ok: boolean; login: string }>(
          "session-create",
          {}
        );
        vscode.window.showInformationMessage(
          `ext-luz: api echo OK — login=${r.login}`
        );
      } catch (err) {
        vscode.window.showErrorMessage(`ext-luz api ping failed: ${err}`);
      }
    })
  );
```

- [ ] **Step 3: Build verification**

Run: `cd /Users/olivmath/Documents/dev/ext-luz && npm run build`
Expected: exit 0.

- [ ] **Step 4: Smoke test end-to-end**

`F5` na janela do repo. DevHost:

1. Sign in (já testado em Task 5).
2. Command Palette (`Cmd+Shift+P`) → `ext-luz: Dev — ping session-create`.
3. Esperado: toast `ext-luz: api echo OK — login=<seu-login>`.
4. Sign out.
5. Rodar o mesmo comando.
6. Esperado: toast vermelho `ext-luz api ping failed: api 401: not authenticated` (ou similar).

- [ ] **Step 5: Commit**

```bash
cd /Users/olivmath/Documents/dev/ext-luz
git add src/extension.ts
git commit -m "feat(dev): add ext-luz.dev.ping for api smoke test"
```

---

### Task 10: Smoke test final (manual checklist)

**Files:** (none — verificação)

- [ ] **Step 1: Build limpa**

Run:
```bash
cd /Users/olivmath/Documents/dev/ext-luz && npm run rebuild
```
Expected: clean + `tsc` exit 0.

- [ ] **Step 2: Checklist UX**

`F5` → DevHost. Executar na ordem:

| # | Ação | Esperado |
|---|---|---|
| 1 | Abrir sidebar ext-luz, deslogado | Welcome view mostra apenas botão "Sign in with GitHub" |
| 2 | Clicar "Sign in with GitHub" | Prompt nativo do VS Code; consentir |
| 3 | Após consentir | Welcome troca pra `Create class` / `Join with link`; status bar mostra `@login` |
| 4 | Run command `ext-luz: Dev — ping session-create` | Toast `api echo OK — login=<você>` |
| 5 | Clicar status bar item | Sign out toast; welcome view volta pro signin |
| 6 | Rodar `ext-luz.dev.ping` deslogado | Toast erro 401 |
| 7 | Sign in de novo (mesmo provider, mesma conta) | Funciona instantâneo (VS Code já tem token) |
| 8 | Em Settings → Accounts (ícone person no canto inferior esquerdo) → encontrar a sessão GitHub do ext-luz e remover | Welcome view volta pro signin (após reload window se necessário) |

- [ ] **Step 3: Verificar `.vsix` se for empacotar**

Opcional — só se for distribuir agora:
```bash
cd /Users/olivmath/Documents/dev/ext-luz && npm run package
```
Expected: gera `ext-luz-X.Y.Z.vsix` sem warnings críticos.

- [ ] **Step 4: Decisão de versão / tag**

Esta é uma feature `feat:` — sugere bump minor. Atual: `0.9.x`. Sugestão: `v0.10.0` (auth landed). **Não tagar automaticamente** — usuário decide.

Reportar ao usuário ao final:
- Plano completo, todos os commits no `main`
- Edge function `session-create` re-deployada em `infoyuyekawclobqcmpe`
- Sem mudanças de schema; sem segredos novos no Supabase
- Próximo bloco lógico de trabalho: **Fase 3** (handlers reais das outras 6 edge functions + DB writes)

---

## Recap dos arquivos finais

| Caminho | Tipo |
|---|---|
| `src/auth/session.ts` | new |
| `src/auth/context.ts` | new |
| `src/auth/statusbar.ts` | new |
| `src/api/client.ts` | new |
| `src/extension.ts` | modified (imports + 3 commands + 2 installs) |
| `package.json` | modified (3 commands + 2-entry viewsWelcome) |
| `supabase/functions/_shared/auth.ts` | new |
| `supabase/functions/session-create/index.ts` | rewritten (stub → real auth) |
| `docs/superpowers/specs/2026-05-04-github-auth-design.md` | already committed |
| `docs/superpowers/plans/2026-05-04-github-auth.md` | this file |
