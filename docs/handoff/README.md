# ext-luz — Handoff Documentation

**Versão documentada:** v0.14.1  
**Data:** 2026-06-03  
**Publisher:** olivmath (`lucas.oliveira@onepercent.io`)

---

## O que é

`ext-luz` é uma extensão VS Code para live-class de TDD com Solidity/Foundry. O professor cria uma aula a partir de um repositório GitHub com Foundry, compartilha um link `vscode://` com os alunos, e acompanha em tempo real o progresso de cada um (testes passando, digitação, pedidos de atenção, submissões).

O backend é Supabase (Edge Functions + Realtime). A extensão não tem dependência de nenhum Test Explorer de terceiros — usa a API nativa `vscode.tests.createTestController`.

---

## Índice

| Documento | Descrição |
|---|---|
| [architecture.md](./architecture.md) | Módulos, camadas, IDs de teste, ativação |
| [flows-professor.md](./flows-professor.md) | Create class, painel ao vivo, diff, end class |
| [flows-student.md](./flows-student.md) | Join, heartbeat, run tests, submit, leave |
| [screens.md](./screens.md) | Inventário completo de views e estados |
| [backend.md](./backend.md) | Schema Supabase, edge functions, Realtime, RLS |
| [technical-debt.md](./technical-debt.md) | Débitos técnicos mapeados e priorizados |

---

## Estrutura rápida do repositório

```
ext-luz/
├── src/
│   ├── extension.ts          ← ponto de entrada, activate()
│   ├── commands/             ← registro e implementação de comandos VS Code
│   ├── auth/                 ← GitHub OAuth via VS Code Authentication API
│   ├── forge/                ← descoberta, execução e parsing do forge
│   ├── professor/            ← criar aula, painel ao vivo, diff
│   ├── student/              ← join, clone, fork, submit, heartbeat, attention
│   ├── api/                  ← cliente HTTP para as Edge Functions do Supabase
│   ├── realtime/             ← assinatura Supabase Realtime (postgres_changes)
│   ├── context/              ← heartbeat controller + sync de contexto VS Code
│   ├── session.ts            ← estado da sessão do aluno (globalState)
│   ├── testStatus.ts         ← TestStatusTracker (agregação de status por id)
│   ├── treeView.ts           ← FoundryTreeProvider (árvore do aluno)
│   └── tree.ts               ← encoding/decoding de IDs de TestItem
├── supabase/
│   ├── functions/            ← 8 Edge Functions Deno
│   └── migrations/           ← 4 migrações SQL
└── tests/                    ← 10 suites vitest, 112 testes
```

---

## Stack

| Camada | Tecnologia |
|---|---|
| Editor | VS Code Extension API (`vscode ^1.74.0`) |
| Linguagem | TypeScript (strict, `exactOptionalPropertyTypes`) |
| Testes Solidity | Foundry / forge |
| Backend | Supabase (Postgres + Edge Functions Deno + Realtime) |
| Auth | VS Code Authentication API → GitHub OAuth (`repo` scope) |
| Realtime | `@supabase/supabase-js` `postgres_changes` INSERT |
| Testes ext | Vitest 1.x |
| Build | `tsc` → `out/` |
| CI | GitHub Actions (Node 18 + 20), publish on `v*` tag |

---

## Como rodar localmente

```bash
npm install
npm run build      # tsc → out/
npm test           # vitest
# F5 no VS Code → Extension Development Host apontando para ~/projects/hello
```

Para smoke tests contra o backend real:

```bash
npm run smoke
```
