# Arquitetura — ext-luz

## Visão geral

```
┌─────────────────────────────────────────────────────────┐
│                     VS Code Window                      │
│                                                         │
│  ┌──────────────┐   ┌──────────────────────────────┐   │
│  │  Activity    │   │  Extension Host (Node.js)    │   │
│  │  Bar         │   │                              │   │
│  │  ext-luz     │──▶│  extension.ts  activate()    │   │
│  │  container   │   │       │                      │   │
│  └──────────────┘   │   ┌───┴──────────────┐       │   │
│                     │   │  TestController  │       │   │
│  ┌──────────────┐   │   │  (native API)    │       │   │
│  │  Panel:      │   │   └───────────────── ┘       │   │
│  │  testTree    │   │   ┌──────────────────┐       │   │
│  │  (aluno)     │   │   │ FoundryTreeProv. │       │   │
│  │              │   │   └──────────────────┘       │   │
│  │  classroomT. │   │   ┌──────────────────┐       │   │
│  │  (professor) │   │   │ ProfessorTreePr. │       │   │
│  └──────────────┘   │   └──────────────────┘       │   │
│                     └──────────────┬─────────────── ┘   │
└────────────────────────────────────┼────────────────────┘
                                     │  fetch / WebSocket
                          ┌──────────▼────────────┐
                          │   Supabase             │
                          │   ┌─────────────────┐  │
                          │   │  Edge Functions │  │
                          │   │  (Deno)         │  │
                          │   └────────┬────────┘  │
                          │            │ SQL        │
                          │   ┌────────▼────────┐  │
                          │   │  Postgres       │  │
                          │   │  sessions       │  │
                          │   │  students       │  │
                          │   │  events         │  │
                          │   └────────┬────────┘  │
                          │            │ CDC        │
                          │   ┌────────▼────────┐  │
                          │   │  Realtime       │  │
                          │   │  (postgres_ch.) │  │
                          │   └─────────────────┘  │
                          └────────────────────────┘
```

---

## Módulos

### `extension.ts` — ponto de entrada

`activate()` é chamada pelo VS Code na primeira ativação (evento `workspaceContains:foundry.toml` ou qualquer comando `ext-luz.*`).

Responsabilidades:
- Inicializar estado: `initAuthSession`, `session.init`, `attention.init`, `profClass.init`, `profStatus.init`
- Limpar classe ativa do session anterior (`profClass.setActive(undefined)`) — evita que o prof caia direto no classroom ao reabrir
- Criar `TestController` com `vscode.tests.createTestController`
- Instanciar `FoundryTreeProvider` e `ProfessorTreeProvider` como `TreeDataProvider`
- Registrar todos os comandos via `registerCommands()`
- Registrar URI handler para `vscode://olivmath.ext-luz/join?id=...`
- Criar watcher de arquivos `**/*.t.sol` → re-discover
- Disparar `discoverAll()` inicial
- Retomar pending intent de `createClass` (quando a janela recarregou no meio do fluxo)

`deactivate()` apenas descarta o `HeartbeatController`.

---

### `auth/`

| Arquivo | Papel |
|---|---|
| `session.ts` | `signIn` / `signOut` / `getCurrentSession` usando `vscode.authentication` (GitHub, scope `repo`) |
| `context.ts` | `installAuthContext` — mantém `ext-luz.isAuthenticated` como context key |
| `statusbar.ts` | `installStatusBar` — item de status bar com login/avatar |
| `viewLabel.ts` | `installAuthViewLabel` — muda o título da tree view quando autenticado |

O estado "signed out explícito" é persistido em `globalState` (`ext-luz.auth.signedOut`) para diferenciar "nunca autenticou" de "fez logout". Isso evita que `getSession({ silent: true })` reautoentifique silenciosamente após logout.

---

### `commands/`

| Arquivo | Papel |
|---|---|
| `register.ts` | Agrupa todos os `vscode.commands.registerCommand` em 4 grupos: auth, testRun, session, classroom |
| `runRequest.ts` | Traduz `TestRunRequest` em invocação de `forge test` com os flags corretos |
| `sessionFlow.ts` | `joinSession`, `leaveSession`, `registerJoinUriHandler` |

---

### `forge/`

Pipeline de descoberta e execução:

```
forge binary resolution
        │
        ▼
forge test --list --json          ← discovery.ts
        │
        ▼
parseForgeJsonAs()                ← parser.ts (tolerante a banners/warnings)
        │
        ▼
populateController()              ← discovery.ts
  └─ folder → path → contract → test (com line ranges)
        │
        ▼
forge test <flags>                ← runner.ts (child_process.spawn, streaming)
        │
        ▼
parse test_results                ← parser.ts
        │
        ▼
TestStatusTracker.set()           ← testStatus.ts
        │
        ▼
FoundryTreeProvider.refresh()     ← treeView.ts
```

| Arquivo | Papel |
|---|---|
| `binary.ts` | Resolução do binário: `ext-luz.forgeBinary` setting → PATH → `~/.foundry/bin/forge` |
| `discovery.ts` | `forge test --list --json` → preenche `TestController`, ordena contratos/testes por linha |
| `runner.ts` | `child_process.spawn` sem shell, streaming de stdout, `CancellationToken` → SIGTERM |
| `parser.ts` | Parser tolerante: descarta linhas de banner/compilador antes de `JSON.parse` |
| `json.ts` | Type guards para `ForgeListJson` e `ForgeTestJson` |
| `testMessage.ts` | Constrói `TestMessage` com `reason`, `counterexample`, `decoded_logs` e link AI |

---

### `professor/`

| Arquivo | Papel |
|---|---|
| `createClass.ts` | Fluxo multi-step de criação de aula (detecta workspace, pede título, chama backend) |
| `panel.ts` | `ProfessorTreeProvider` — classroom tree em tempo real via Realtime |
| `diff.ts` | Comando `openStudentDiff` — abre `vscode.diff` usando `extluz-gh:` content provider |
| `foundryDetect.ts` | Detecta se o workspace atual é um repo Foundry+GitHub (`foundry.toml` + `git remote`) |
| `intent.ts` | Pending intent com TTL 5min em `globalState` — usado quando `createClass` precisa recarregar a janela |
| `openOrClone.ts` | QuickPick para abrir pasta existente ou clonar novo repo quando não há workspace Foundry |
| `profClass.ts` | Estado da classe ativa + recentes (max 8) em `globalState`, helpers `makeJoinUrl`, `generateClassId` |
| `statusBar.ts` | Status bar do professor com `$(broadcast) <título> · #<id>` |

---

### `student/`

| Arquivo | Papel |
|---|---|
| `clone.ts` | `git clone --progress` do fork do aluno para o diretório escolhido |
| `fork.ts` | `ensureFork` — cria fork via GitHub API se não existir (`POST /repos/{owner}/{repo}/forks`) |
| `submit.ts` | Commit + push para o fork usando token inline na URL (bypassa keychain do OS) |
| `attention.ts` | Toggle do pedido de atenção: estado local + `event-attention` no backend |
| `heartbeat.ts` | `onDidChangeTextDocument` debounced 3s → `event-typing` no backend |
| `testsEvent.ts` | Emite `event-tests` com `passed`/`total` após cada run |

---

### `api/` e `realtime/`

**`api/client.ts`** — único ponto de saída para as Edge Functions:
- Sempre POST JSON com `Authorization: Bearer <token>` + `apikey: <anon_key>`
- Lança `ApiError` (status + body) em 4xx/5xx
- Loga URL, latência e status (sem bearer) quando `ext-luz.logpanel` está on

**`realtime/client.ts`** — `subscribeSession(sessionId, onEvent)`:
- Cria `SupabaseClient` singleton (sem persistência de sessão — extension host)
- Assina `postgres_changes` INSERT na tabela `events` filtrado por `session_id`
- Retorna `{ dispose }` que cancela o canal
- Reconexão automática pelo SDK

---

### `context/`

| Arquivo | Papel |
|---|---|
| `heartbeat.ts` | `HeartbeatController` — wrapper que inicia/para o heartbeat do aluno |
| `sync.ts` | `ClassroomContextSync` — atualiza o título da classroom view + chama `setActiveClass`; `refreshSessionContext` — atualiza `ext-luz.sessionActive` context key |

---

### `session.ts`

Estado da sessão do **aluno** em `globalState`:

```typescript
interface Session {
  sessionId: string;
  repoUrl: string;
  branchName: string;   // "student/<sessionId>"
  clonePath: string;    // caminho absoluto do clone local
  joinedAt: number;
}
```

`isActiveInWorkspace()` — verifica se o `clonePath` da sessão coincide com a primeira pasta do workspace atual. Impede que a janela do professor "entre como aluno" porque `globalState` é compartilhado entre janelas.

---

## Contrato de IDs dos TestItems

Os IDs dos `TestItem` codificam informação suficiente para reconstruir os flags `forge test`:

| Prefixo | Formato | Flags gerados |
|---|---|---|
| `folder:` | `folder:<uri-encoded-folder-uri>` | nenhum (nó de workspace) |
| `path:` | `path:<relpath>` | `--match-path <relpath>` |
| `contract:` | `contract:<relpath>:<ContractName>` | `--match-path … --match-contract <name>` |
| `test:` | `test:<relpath>:<ContractName>:<testFn>` | `--match-path … --match-contract … --match-test <fn>` |

**Invariante crítica:** qualquer mudança no formato deve ser feita simultaneamente em `tree.ts` (encoding), `forge/discovery.ts` (emissor) e `commands/runRequest.ts` (parser). Quebrar a paridade faz os runs silenciosamente não executarem nenhum teste.

---

## Fluxo de ativação

```
VS Code abre workspace com foundry.toml
          │
          ▼
activate() chamada
  │
  ├─ initAuthSession / session.init / attention.init / profClass.init
  ├─ profClass.setActive(undefined)   ← limpa classe anterior
  ├─ installAuthContext / installStatusBar / installAuthViewLabel
  ├─ createTestController("ext-luz", "Foundry")
  ├─ new FoundryTreeProvider + new ProfessorTreeProvider
  ├─ registerCommands() + registerJoinUriHandler()
  ├─ watcher **/*.t.sol → discoverAll
  ├─ refreshSessionContext()
  │
  ├─ if isActiveInWorkspace()
  │     └─ abre painel ext-luz + heartbeat.start()
  │
  ├─ discoverAll()
  │     └─ if NOT isActiveInWorkspace() → items.replace([]) (welcome view)
  │     └─ if isActiveInWorkspace() → discoverWorkspace() por folder
  │
  └─ if pendingIntent && !expired && isAuthenticated
        └─ executeCommand("ext-luz.createClass")   ← retoma fluxo interrompido
```

---

## Context keys VS Code

| Chave | Tipo | Quando `true` |
|---|---|---|
| `ext-luz.isAuthenticated` | boolean | sessão GitHub ativa |
| `ext-luz.sessionActive` | boolean | aluno tem sessão em `globalState` (qualquer janela) |
| `ext-luz.classroomActive` | boolean | professor tem classe ativa |

Essas chaves controlam quais views e botões aparecem no `package.json` via `when` clauses.
