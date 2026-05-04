# Spec — extensão VS Code para aulas ao vivo de TDD (V1)

> Working title — `live-tdd` ou similar (confirmar com produto)
> v0.2 · maio 2026 · escopo travado para implementação

## Goal

Extensão VS Code onde o professor dá aulas práticas de TDD e cada aluno trabalha no próprio fork do repo-base. Professor acompanha em tempo real (digitando / rodando testes / score / submissão) num painel dentro do próprio VS Code, estilo Source Control com identicons. Aluno tem um Test Explorer estendido com botão de submit e "pedir atenção".

V1 é focado em **Solidity + Foundry**. Arquivo de config na raiz do repo abre caminho para outros stacks no V2+.

## Escopo V1

**In:**
- Extensão única (mesmo `.vsix`) com dois modos: prof e aluno, escolhidos como no Live Share (criar sessão / entrar com link)
- Login GitHub OAuth
- Aluno: clone automático do repo-base do prof na sua conta (fork no GitHub + clone local)
- Aluno: Test Explorer rodando `forge test`, parse de resultados, contagem X/Y
- Aluno: botões "Submeter" e "Pedir atenção"
- Prof: painel da turma (lista, identicons, status, score, timestamp)
- Prof: expansão do aluno submetido → arquivos do diff → abre diff side-by-side no editor
- Backend WebSocket relay (estado em memória)
- Submissão: branch `<nick>/<sessao-id>` no repo do prof via GitHub App ou PAT
- Único repo-base por sessão

**Out (vai pra roadmap):**
- Comentário inline no diff (V2 — depois do submit, com replies tipo PR do GitHub)
- Edição colaborativa (V2 — Live Share ou Yjs sob demanda)
- Linguagens diferentes de Solidity/Foundry (V2 — config `livetdd.config.json` na raiz)
- Sandbox de execução de testes
- Modo vitrine (projetar código de um aluno pros outros)
- Multi-instrutor na mesma sala
- Rehidratação do estado se backend cair

## Stack

| Camada | Escolha | Por quê |
|---|---|---|
| Extensão | TypeScript + esbuild | Padrão VS Code, ext-luz já está nesse formato |
| Test API | `vscode.tests.createTestController` | API nativa, ext-luz já usa |
| Test runner V1 | `forge test --json` | Output estruturado, parse limpo |
| Backend | Node + `ws` + Hono (HTTP) | Simples, TypeScript-first, sem framework pesado |
| State | Memória (Map) | V1 não precisa de banco; truth = GitHub |
| Auth | GitHub OAuth Device Flow | Funciona dentro do VS Code sem callback URL própria |
| Submit | GitHub App (preferencial) ou PAT do prof (atalho MVP) | App pra produção, PAT pra dev |
| Repo | Monorepo pnpm | `extension/`, `server/`, `shared/` |

## Arquitetura

```
┌─────────────────────┐         ┌──────────────────────┐
│  prof extension     │◄──WS──►│      backend         │
│  (painel da turma)  │         │  (sessions, relay)  │
└─────────────────────┘         └──────────────────────┘
                                         ▲
                                         │ WS
                                         ▼
                         ┌──────────────────────────┐
                         │  aluno extension (×N)   │
                         │  (test explorer, submit) │
                         └──────────────────────────┘

submissão:
   aluno push → fork dele → backend (GitHub App) → branch nick/session no repo do prof
```

## Modelo de dados

### Tipos compartilhados (`shared/protocol.ts`)

```ts
export type SessionId = string; // ex: "a3f2"
export type Nick = string;      // github login do aluno

export type StudentStatus =
  | { kind: 'joined' }                  // entrou, antes de clonar
  | { kind: 'cloning' }
  | { kind: 'typing' }
  | { kind: 'tests-running' }
  | { kind: 'tests-done'; passed: number; total: number }
  | { kind: 'attention-requested'; since: number }
  | { kind: 'submitted'; sha: string; commits: number };

export type StudentSnapshot = {
  nick: Nick;
  displayName: string;
  avatarUrl: string;          // identicon do GitHub
  forkUrl: string;
  status: StudentStatus;
  passed?: number;
  total?: number;
  lastEventAt: number;        // unix ms
};

// CLIENT → SERVER
export type ClientMessage =
  | { type: 'auth'; token: string }                                        // ambos
  | { type: 'session.create'; baseRepo: string; title: string }            // prof
  | { type: 'session.join'; sessionId: SessionId }                         // aluno
  | { type: 'event.cloning' }                                              // aluno
  | { type: 'event.typing' }                                               // aluno (debounced 3s)
  | { type: 'event.tests'; passed: number; total: number; durationMs: number }  // aluno
  | { type: 'event.attention'; on: boolean }                               // aluno
  | { type: 'event.submit'; sha: string };                                 // aluno

// SERVER → CLIENT
export type ServerMessage =
  | { type: 'session.created'; sessionId: SessionId; joinUrl: string }     // → prof
  | { type: 'session.joined'; sessionId: SessionId; baseRepo: string; cloneTarget: string }  // → aluno
  | { type: 'session.snapshot'; students: StudentSnapshot[] }              // → prof (estado completo)
  | { type: 'student.update'; student: StudentSnapshot }                   // → prof (delta)
  | { type: 'submit.complete'; branchUrl: string }                         // → aluno + prof
  | { type: 'error'; code: string; message: string };
```

### REST endpoints (`server/http.ts`)

```
POST  /auth/github/start         → device flow start, devolve user_code + verification_uri
POST  /auth/github/poll          → poll do device flow, devolve token
GET   /sessions/:id              → metadados públicos pro aluno antes do join
POST  /sessions/:id/submit       → aluno notifica que pushou; backend cria branch no repo do prof
```

WebSocket em `wss://host/ws` — autenticação via primeira mensagem `auth`.

## Componentes

### Extensão — entry (`extension/src/extension.ts`)

- Registrar URI handler para `vscode://livetdd/join?id=xxx`
- Registrar comandos:
  - `livetdd.createSession` (prof)
  - `livetdd.joinSession` (aluno, via URI ou cmd palette)
  - `livetdd.submit` (aluno)
  - `livetdd.requestAttention` (aluno, toggle)
  - `livetdd.openStudentDiff` (prof, click na linha)
- Decidir modo (prof vs aluno) na hora de criar/entrar — sem dual mode na mesma janela
- Persistir sessão atual em `globalState` para reabrir

### Extensão — modo prof (`extension/src/professor/`)

- `panel.ts` — `TreeDataProvider<StudentNode | FileNode>`. Cada `StudentNode` colapsável; quando o status é `submitted`, expansão lista `FileNode`s vindos do diff `main..<nick>/<session>`
- Avatar via `https://github.com/<nick>.png?size=44` (sem chamar API)
- Status colorido na linha: warning para `attention-requested` (linha inteira destacada, prioridade visual máxima)
- Clicar `FileNode` → `vscode.diff(uriLeft, uriRight)` com side-by-side; uriLeft é `main` no repo local, uriRight é o conteúdo da branch do aluno (busca via `simple-git`)
- Header: nome da sessão, contagem de ativos, botão "copiar link novamente", botão "encerrar"

### Extensão — modo aluno (`extension/src/student/`)

- `tests.ts` — fork do `foundry-vscode-test-adapter` do ext-luz. Adicionar emit `event.tests` ao backend após cada run
- `heartbeat.ts` — `vscode.workspace.onDidChangeTextDocument`, debounced 3s, emit `event.typing`. Auto-cleanup em 10s sem mudança (server-side decide quando vira "idle")
- `clone.ts` — após `session.joined`, criar fork do `baseRepo` na conta do aluno (REST GitHub API), depois clonar local em `~/Code/aulas/<repo>-<sessionId>`. Emitir `event.cloning` antes, abrir o workspace clonado depois
- `submit.ts` — `git add . && git commit && git push origin HEAD`, depois `POST /sessions/:id/submit { sha }`
- `attention.ts` — toggle button no statusbar + comando; emit `event.attention { on: true|false }`
- View no painel lateral: status do prof + contagem de testes + 2 botões (submit, attention)

### Backend (`server/`)

- `index.ts` — Hono + ws upgrade
- `sessions.ts` — `Map<SessionId, Session>`. `Session` tem `professorWs`, `Map<Nick, StudentState>`, `baseRepo`, `title`. Limpa após N min sem prof conectado
- `ws.ts` — multiplexa mensagens. Em `event.*` do aluno, atualiza `StudentState`, faz broadcast `student.update` pro prof
- `github.ts` — wrapper octokit. Funções: `createBranchFromFork(profRepo, fork, sha, branchName)` que faz fetch do commit do fork e `git update-ref` no repo do prof
- `auth.ts` — device flow GitHub. Token guardado por conexão WS (não persiste)

### GitHub integration

- **GitHub App** (preferencial): permissions `contents:write`, `metadata:read`. Instalado pelo prof nos repos onde dá aula. Public installable
- **PAT fallback** (MVP dev): variável `LIVETDD_GITHUB_PAT` no backend, fine-grained, escopado nos repos. Mesmos endpoints, troca só a auth do octokit
- Detectar via env: `if (process.env.LIVETDD_GITHUB_APP_ID) useApp() else usePAT()`

## Reaproveitamento — ext-luz

`ext-luz` (https://github.com/olivmath/ext-luz) é fork do `naps62/foundry-vscode-test-adapter`. **Reusar:**

- Toda a lógica de descoberta de testes (parsing de `out/` do Foundry para encontrar contratos `*.t.sol`)
- Invocação de `forge test --json` e parse de output
- Estrutura de `TestController`, `TestItem`, mapping para árvore (suite > teste)
- `package.json` e activation events como base
- `tsconfig.json` e setup de build

**Substituir/adicionar:**

- Adicionar telemetria pós-run (emit `event.tests`)
- Adicionar painel custom além do Test Explorer (lado prof)
- Adicionar URI handler, comandos novos, view do aluno
- Configurar `package.json` com novos `views`, `commands`, `viewsContainers`

Sugestão: clonar ext-luz como ponto inicial do diretório `extension/`, depois renomear pacote, adicionar deps (`ws`, `simple-git`, `octokit`).

## Estrutura de pastas

```
livetdd/
├── extension/              ← VS Code extension
│   ├── src/
│   │   ├── extension.ts    ← entry, ativa modo prof OU aluno
│   │   ├── auth/
│   │   │   └── github.ts   ← device flow
│   │   ├── ws/
│   │   │   └── client.ts   ← reconnect, send/receive tipado
│   │   ├── professor/
│   │   │   ├── panel.ts    ← TreeDataProvider
│   │   │   ├── diff.ts     ← abre diff side-by-side
│   │   │   └── commands.ts
│   │   ├── student/
│   │   │   ├── tests.ts    ← TestController (do ext-luz)
│   │   │   ├── heartbeat.ts
│   │   │   ├── clone.ts    ← fork + clone
│   │   │   ├── submit.ts
│   │   │   └── attention.ts
│   │   └── shared/         ← re-export de protocol.ts
│   ├── package.json
│   └── tsconfig.json
├── server/                 ← backend WS + HTTP
│   ├── src/
│   │   ├── index.ts
│   │   ├── ws.ts
│   │   ├── sessions.ts
│   │   ├── http.ts
│   │   ├── github.ts
│   │   └── auth.ts
│   └── package.json
├── shared/                 ← tipos compartilhados
│   ├── src/
│   │   └── protocol.ts
│   └── package.json
├── pnpm-workspace.yaml
└── package.json
```

## Milestones

Ordem para implementar (cada um deveria virar um PR independente que dá pra testar):

1. **Setup do monorepo** — pnpm workspace, shared/protocol.ts vazio com types stub, backend hello-world em Hono, extension a partir do ext-luz renomeado
2. **Auth GitHub OAuth device flow** — login funcional na extensão e no backend; token armazenado em `secrets`
3. **Sessões + WebSocket** — `session.create` + `session.join` funcionais; conexão WS estável com reconnect
4. **Modo aluno básico** — clone via fork (com PAT do aluno), abrir workspace, sem testes ainda
5. **Test Explorer do aluno** — port do ext-luz com `event.tests` emitindo após cada run
6. **Heartbeat + attention** — `onDidChangeTextDocument` debounced, botão de attention
7. **Painel do prof** — TreeDataProvider com identicons, status, score, timestamp; recebe `session.snapshot` e `student.update`
8. **Submit + branch no repo do prof** — endpoint `/submit`, fluxo completo via PAT
9. **Diff side-by-side** — clicar arquivo expandido abre vscode.diff; fetch da branch via simple-git
10. **GitHub App** — substituir PAT por App registrado; deploy em produção

## Roadmap (V2+)

| Feature | Quando | Notas |
|---|---|---|
| Comentário inline pós-submit | V2 | thread tipo PR; aluno responde com ✓ entendi / ↩ explica mais |
| Inbox de submissões pendentes | V2 | aba separada "a revisar" vs "revisado" |
| Edição colaborativa sob demanda | V2 | Live Share ou Yjs; trigger no painel do prof |
| Config genérica por linguagem | V3 | `livetdd.config.json` na raiz com `testCommand`, `parseFormat`, etc |
| Suporte a Vitest, Jest, pytest, go test | V3 | parsers plugáveis |
| Modo vitrine | V3 | projetar código de um aluno pros outros (com consentimento) |
| Multi-instrutor | V4 | co-host na mesma sala |
| Sandbox de execução | V4 | rodar testes do lado do servidor para evitar trapaça |
| Persistência | quando crescer | trocar Map por Postgres/Redis |

## Decisões em aberto (não bloqueiam V1)

- **Nome do produto** — `livetdd` é placeholder
- **Hosting do backend** — Fly.io? Railway? Self-hosted?
- **Idle timeout** — 30s sem heartbeat → `idle`; confirmar valor com uso real
- **Limite de alunos por sala** — sem limite hard, mas vale benchmark do WebSocket relay (~50 conexões deve ser tranquilo em uma instância)
- **Política de re-submit** — força-push na mesma branch (decidido) ou cria branches `<nick>/<session>-v2`? Decisão atual: força-push, manter histórico legível

## Pré-requisitos para começar

Coisas que o Huntly precisa fazer antes do código rodar end-to-end:

1. Criar GitHub OAuth App (para device flow) — pegar `client_id`
2. Para MVP dev: gerar PAT fine-grained no GitHub com `contents:write` nos repos de aula
3. Para produção: registrar GitHub App, hostear webhook se for usar
4. Decidir host do backend
5. Reservar nome no marketplace VS Code

## Como começar (instrução para Claude Code)

1. Cria a estrutura monorepo conforme seção "Estrutura de pastas"
2. Clona ext-luz dentro de `extension/` e renomeia o pacote
3. Implementa o milestone 1 (setup) e roda `pnpm dev` — backend de pé, extensão buildando
4. Para os próximos milestones, segue a ordem da seção "Milestones"; cada um vira commit/PR independente
5. Testes: pra V1, smoke tests manuais via fluxo completo (criar sala, entrar, escrever, rodar test, submeter, ver branch). Unit tests apenas na lógica do parser do forge test e do reducer de estado da sessão
6. Valor padrão das envvars do backend em `.env.example`; documenta no README de cada package
