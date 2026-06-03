# Fluxos do Aluno — ext-luz

## Visão geral

```
┌──────────────────────────────────────────────────────────────┐
│                        ALUNO                                 │
│                                                              │
│  [Tela 1 — Welcome]                                          │
│       │                                                      │
│       └── "Join with link" ──┐                              │
│                              │                              │
│  [Recebe link vscode://] ────┘                              │
│       │                                                      │
│       ├── 1. Autentica GitHub                               │
│       ├── 2. session-join no backend                        │
│       ├── 3. ensureFork (cria fork se não existe)           │
│       ├── 4. escolhe pasta → git clone                      │
│       └── 5. abre workspace clonado                         │
│                                                              │
│  [Tela 10 — Dashboard do aluno]                             │
│       │   Session #id  /  score X/Y                         │
│       │   árvore de testes Foundry                          │
│       │                                                      │
│       ├── run tests → status em tempo real                  │
│       ├── typing → heartbeat → event-typing                 │
│       ├── request attention ↔ toggle bell                   │
│       ├── submit → commit + push + event-submit             │
│       └── leave → limpa sessão, mantém clone                │
└──────────────────────────────────────────────────────────────┘
```

---

## Fluxo 1 — Join session

O aluno pode entrar de dois modos: colando o link manualmente ou clicando no link `vscode://` que abre o VS Code diretamente.

### Modo A — Input manual (`ext-luz.joinSession`)

```
ext-luz.joinSession
        │
        ▼
showInputBox — "Paste a vscode:// join link"
  validateInput: deve começar com "vscode://olivmath.ext-luz/join"
        │
        ▼
parseJoinUri(input)  → { id, repo }
        │  (id ausente → erro "ask instructor for fresh link")
        ▼
joinSessionWithId(id, repo)
```

### Modo B — URI handler (link clicado)

```
vscode://olivmath.ext-luz/join?id=<id>&repo=<owner/repo>
        │
        ▼
registerJoinUriHandler() — verifica path === "/join"
        │
        ▼
joinSessionWithId(id, repo)
```

### joinSessionWithId — fluxo principal

```
joinSessionWithId(sessionId, repoHint)
        │
        ├── 1. getCurrentSession()
        │      └── não autenticado → aviso + botão "Sign in" → abort
        │
        ├── 2. apiCall("session-join", { sessionId })
        │      └── r.baseRepo sobrescreve repoHint se disponível
        │      └── erro + baseRepo presente → aviso "backend unreachable, continuing"
        │      └── erro + sem baseRepo → erro fatal
        │
        ├── 3. parseRepoCoords(baseRepo) → { owner, repo }
        │
        ├── 4. ensureFork({ owner, repo, token, login })
        │      ├── GET /repos/<owner>/<repo>/forks → já existe fork?
        │      │     SIM → retorna existente
        │      │     NÃO → POST /repos/<owner>/<repo>/forks + poll até disponível
        │      └── retorna { cloneUrl }
        │
        └── 5. joinSessionWithRepo(sessionId, cloneUrl)
```

### joinSessionWithRepo — clone e abertura

```
joinSessionWithRepo(sessionId, cloneUrl)
        │
        ▼
showOpenDialog — "Choose where to clone"
  defaultUri: ~/ext-luz-sessions/
        │  (cancelado → abort)
        ▼
withProgress("joining session") → cloneRepo(cloneUrl, sessionId, parentDir, progress)
  └─ child_process.spawn("git", ["clone", "--progress", cloneUrl, destDir])
  └─ streaming de stderr para progress.report()
        │  (erro → showErrorMessage)
        ▼
session.set({ sessionId, repoUrl, branchName, clonePath, joinedAt })
  └─ branchName = "student/<sessionId>"
        │
        ▼
showInformationMessage — "Cloned to <path>. Open now?"
  ├── "Open in This Window" → vscode.openFolder(clonePath, false)
  ├── "Open in New Window"  → vscode.openFolder(clonePath, true)
  └── "Later"              → refreshSessionContext() apenas
```

Quando a janela abre o workspace clonado, `activate()` detecta `isActiveInWorkspace() === true` e:
- Abre o painel ext-luz automaticamente
- Chama `heartbeat.start()`

---

## Fluxo 2 — Heartbeat (typing)

O heartbeat sinaliza ao professor que o aluno está ativamente editando código.

```
startHeartbeat(sessionId)                       ← student/heartbeat.ts
        │
        ▼
vscode.workspace.onDidChangeTextDocument(e)
        │
        ├── scheme !== "file" → ignora (output channels, etc.)
        ├── contentChanges.length === 0 → ignora
        │
        └── clearTimeout(timer)
            setTimeout(flush, 3000ms)            ← debounce 3s
                    │
                    ▼
            apiCall("event-typing", { sessionId })  ← fire-and-forget
              └── falha → log.warn (nunca toast)
```

**Comportamento de decaimento no professor:** o status `typing` desaparece na tree do professor após 30s sem novo evento (lazy, no próximo render). Não há evento "parou de digitar".

O heartbeat é iniciado em `activate()` se `isActiveInWorkspace()`, e também via `HeartbeatController.start()` após o join.

---

## Fluxo 3 — Run tests

```
ext-luz.runTest (ou botão ▶ nativo da Test API)
        │
        ▼
handleRunRequest(controller, statusTracker, request, token)
        │
        ▼
decodifica TestItem IDs → flags forge:
  folder:   (sem filtro específico)
  path:     --match-path <relpath>
  contract: --match-path <p> --match-contract <c>
  test:     --match-path <p> --match-contract <c> --match-test <t>
        │
        ▼
forge test <flags> --json (+ ext-luz.forgeArgs extras)
  runner.ts: child_process.spawn sem shell, streaming stdout
        │
        ▼
parseForgeJsonAs(stdout, isForgeTestJson)
  └─ descarta linhas de banner até encontrar JSON válido
        │
        ▼
por cada test_result:
  ├── passou:   testRun.passed(item, duration)
  ├── falhou:   testRun.failed(item, TestMessage com reason/counterexample/logs + link AI)
  ├── skipped:  testRun.skipped(item)
  └── errored:  testRun.errored(item, message)
        │
        ▼
statusTracker.set(id, status)
        │
        ▼
FoundryTreeProvider.refresh()  (via onDidChange do tracker)
        │
        ▼
studentTestsEvent.emit(sessionId, passed, total)
  └─ apiCall("event-tests", { sessionId, passed, total })
```

**Cancelamento:** `CancellationToken` → `process.kill('SIGTERM')` → escreve `[ext-luz] cancelled by user (SIGTERM)` no Test Results output.

**Link AI em falhas:** `TestMessage` inclui link `command:ext-luz.askAI?...` que abre VS Code Chat pré-preenchido. Se chat não disponível, copia prompt para clipboard.

---

## Fluxo 4 — Submit

```
ext-luz.submit
        │
        ▼
session.current()  ── undefined ──▶ "no active session"
        │
        ▼
withProgress("submitting")
  │
  ├── 1. git rev-parse HEAD → verifica que é repo git
  │
  ├── 2. se HEAD !== branchName:
  │       git checkout -B student/<sessionId>
  │
  ├── 3. git add -A
  │
  ├── 4. git commit -m "ext-luz submission @ <ISO timestamp>"
  │       └── se "nothing to commit": continua (push do HEAD existente)
  │
  ├── 5. getCurrentSession() → auth.accessToken
  │
  ├── 6. git remote get-url origin → originUrl
  │
  ├── 7. withGithubToken(originUrl, token)
  │       → "https://x-access-token:<token>@github.com/<owner>/<repo>.git"
  │       └── suporta: https://, git@, ssh://git@
  │
  ├── 8. git push <authedUrl> refs/heads/<branch>:refs/heads/<branch>
  │       └── bypassa keychain do OS — usa token inline
  │
  ├── 9. git branch --set-upstream-to origin/<branch> <branch>
  │       └── para que `git push` manual no terminal ainda funcione
  │
  ├── 10. git rev-parse HEAD → sha
  │
  └── 11. apiCall("event-submit", { sessionId, sha, branch_name, fork_url })
            └── falha → push OK mas aviso "classroom not notified"
```

**Quirk do token:** o OS keychain pode ter o token do professor (conta diferente). Por isso o submit constrói uma URL com o token do aluno inline, ao invés de depender do credential helper. O token tem scope `repo` (definido em `auth/session.ts`).

---

## Fluxo 5 — Request attention

```
ext-luz.requestAttention
        │
        ▼
attention.toggle()                              ← student/attention.ts
        │
        ▼
estado local: on/off (invertido)
        │
        ├── on:  statusbar item → $(bell-dot) warning background
        │         apiCall("event-attention", { sessionId, on: true })
        │
        └── off: statusbar item → $(bell) normal
                  apiCall("event-attention", { sessionId, on: false })
```

No professor: `attention-requested` bota o aluno no topo da lista.  
No aluno: puramente visual na status bar — sem webview.

---

## Fluxo 6 — Leave session

```
ext-luz.leaveSession
        │
        ▼
session.current()  ── undefined ──▶ "no active session"
        │
        ▼
showWarningMessage — "Leave session <id>? Clone at <path> will be kept."
        │  ("Leave" → prossegue)
        ▼
session.clear()
        │
        ▼
heartbeat.dispose()
        │
        ▼
refreshSessionContext()
  └─ ext-luz.sessionActive = false
        │
        ▼
controller.items.replace([])
  └─ limpa test items → welcome view reaparece
        │
        ▼
showInformationMessage "session cleared."
```

O clone local é **preservado**. Não há chamada ao backend no leave — é apenas local.

---

## Estado da sessão do aluno

Persistido em `globalState` (compartilhado entre janelas, mas `isActiveInWorkspace()` faz escopo por `clonePath`):

```typescript
{
  sessionId: string,        // id retornado pelo backend
  repoUrl: string,          // clone URL do fork
  branchName: string,       // "student/<sessionId>"
  clonePath: string,        // "/Users/alice/ext-luz-sessions/repo-abc123"
  joinedAt: number,         // epoch ms
}
```

---

## Comandos disponíveis (aluno)

| Comando | Título | Contexto |
|---|---|---|
| `ext-luz.joinSession` | Join with link | `!ext-luz.sessionActive` |
| `ext-luz.submit` | Submit | `ext-luz.sessionActive` |
| `ext-luz.requestAttention` | Request attention | `ext-luz.sessionActive` |
| `ext-luz.leaveSession` | Leave session | `ext-luz.sessionActive` |
| `ext-luz.runTest` | Run test | `ext-luz.sessionActive` |
| `ext-luz.refresh` | Refresh tests | `ext-luz.sessionActive` |
| `ext-luz.askAI` | Ask AI (falha) | interno (TestMessage) |
