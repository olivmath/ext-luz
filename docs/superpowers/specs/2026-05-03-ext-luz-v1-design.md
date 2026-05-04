# ext-luz v1 — Design Spec (Fase 1)

> 2026-05-03 · escopo travado para implementação

## Goal

Polir a extensão atual (fork de `naps62/foundry-vscode-test-adapter`), renomear pra **ext-luz**, **migrar da API legada `vscode-test-adapter-api` (hbenl) pra API nativa `vscode.tests.createTestController`** e fechar todos os TODOs do README (exceto `debug tests`, marcado como out-of-scope).

Esta é a Fase 1 de três no roadmap maior:

| Fase | Escopo | Status |
|---|---|---|
| **1** (este spec) | Rename + migração API nativa + TODOs do README | ⏳ |
| 2 | Recursos da SPEC.md viáveis com extensão standalone (settings extras, polimento UX) | depois |
| 3 | Refatorar para monorepo + backend Supabase + modos prof/aluno (live-tdd) | depois |

## Escopo V1

**In:**
- Rename `foundry-vscode-test-adapter` → `ext-luz`, publisher `olivmath`, version `0.1.0`
- Migração para `vscode.tests.createTestController` (API nativa, sem `hbenl.vscode-test-explorer`)
- Discovery via `forge test --list --json`
- Run/cancel via `spawn` + `CancellationToken`
- Failure details (`reason`, `decoded_logs`, `counterexample`) via `TestMessage`
- Tree mais legível (basename, URIs clicáveis)
- Parser tolerante (sem pipe pra `sed`, sem hardcode `~/.foundry/bin/forge`)
- Settings: `ext-luz.forgeBinary`, `ext-luz.forgeArgs`, `ext-luz.logpanel`
- README reescrito

**Out (vai pra roadmap):**
- Debug protocol (marcado como `unlikely` no README original)
- Backend, OAuth, modos prof/aluno (Fase 3, SPEC.md live-tdd)
- pnpm workspace / monorepo (Fase 3)
- Testes unitários automatizados do parser (próxima iteração; V1 valida via smoke manual)
- CI / GitHub Actions
- Re-publish no marketplace (manual via `npm run publish` quando o usuário decidir)

## Stack

| Camada | Escolha | Por quê |
|---|---|---|
| Linguagem | TypeScript strict | Já é o setup atual |
| Build | `tsc` direto pra `out/` | Setup atual; sem ganho real de bundler pra extensão pequena |
| Test API | `vscode.tests.createTestController` | API nativa do VS Code 1.59+; remove dependência externa hbenl |
| Process spawn | `child_process.spawn` | Substitui `exec` (sem shell, kill confiável, streaming de stdout) |
| Forge invocation | `forge test --json [filtros]` | Output estruturado; mantém abordagem atual |
| Engine mínimo | VS Code `^1.59.0` | Versão onde a `tests` API ficou estável |

## Identidade do pacote

Mudanças no `package.json`:

| Campo | De | Para |
|---|---|---|
| `name` | `foundry-vscode-test-adapter` | `ext-luz` |
| `displayName` | `Foundry Test Explorer` | `ext-luz — Foundry tests` |
| `publisher` | `naps62` | `olivmath` |
| `version` | `0.0.1` | `0.1.0` |
| `homepage` | `https://github.com/naps62/foundry-vscode-test-adapter` | `https://github.com/olivmath/ext-luz` |
| `repository.url` | `https://github.com/naps62/foundry-vscode-test-adapter.git` | `https://github.com/olivmath/ext-luz.git` |
| `bugs.url` | `https://github.com/naps62/foundry-vscode-test-adapter/issues` | `https://github.com/olivmath/ext-luz/issues` |
| `engines.vscode` | `^1.23.0` | `^1.59.0` |
| `extensionDependencies` | `["hbenl.vscode-test-explorer"]` | **removido** |
| `activationEvents` | `["*"]` | `["onCommand:ext-luz.refreshTests","workspaceContains:foundry.toml"]` |

**Author** preservado (Miguel Palhas, autor original do fork upstream); adicionar `contributors` com `olivmath`.

## Arquitetura

```
src/
├── extension.ts          ← activate(): cria TestController + RunProfile + resolveHandler
├── forge/
│   ├── binary.ts         ← resolve binário forge (setting > PATH > ~/.foundry/bin/forge)
│   ├── runner.ts         ← spawn forge, streaming stdout, kill em CancellationToken
│   ├── parser.ts         ← parse robusto JSON do forge (line-by-line, ignora não-JSON)
│   └── discovery.ts      ← `forge test --list --json` → árvore de TestItems
├── tree.ts               ← helpers de label/URI/ID; encoding/decoding de IDs
└── log.ts                ← OutputChannel ext-luz quando logpanel=true
```

### Fluxo de discovery

```
activate()
   └─ controller.resolveHandler = (item) => {
        if (!item) {
          for each workspaceFolder:
            discovery.discoverWorkspace(folder) → TestItem[]
        }
        // Foundry expõe a árvore inteira via --list, então não precisamos resolver
        // children sob demanda; populamos tudo no nível raiz.
      }
   └─ workspace.onDidChangeConfiguration → re-discover se mudar forgeBinary/Args
   └─ FileSystemWatcher em **/*.t.sol → invalidate + re-discover
```

### Fluxo de run

```
runHandler(request, token)
   ├─ const run = controller.createTestRun(request)
   ├─ for each item em request.include (default = todos):
   │    ├─ run.enqueued(item)
   │    └─ runner.runItem(item, run, token)
   │         ├─ run.started(item)
   │         ├─ spawn forge com filtros derivados do item.id
   │         ├─ token.onCancellationRequested → child.kill('SIGTERM') → run.skipped(item)
   │         ├─ stream stdout linha-a-linha → parser.parseLine() → eventos
   │         └─ ao fim: run.passed(item, ms) | run.failed(item, TestMessage, ms)
   └─ run.end()
```

### Encoding de IDs (mantém contrato atual)

| Prefixo | Exemplo | Filtro forge |
|---|---|---|
| `path:` | `path:test/Foo.t.sol` | `--match-path test/Foo.t.sol` |
| `contract:` | `contract:test/Foo.t.sol:FooTest` | `--match-path … --match-contract FooTest` |
| `test:` | `test:test/Foo.t.sol:FooTest:testBar` | `--match-path … --match-contract … --match-test testBar` |

**Mudança interna:** label do TestItem fica enxuto (basename), mas o **id mantém o caminho completo** pra round-trip com forge. URI do item aponta pro arquivo `.t.sol` (clique abre no editor).

### Failure details — mapeamento forge → TestMessage

JSON do forge por teste contém:

```jsonc
{
  "success": false,
  "reason": "Assertion failed: expected 1, got 2",
  "counterexample": null | { "calldata": "0x…", "args": [...] },
  "decoded_logs": ["log line 1", "log line 2"],
  "traces": [...],
  "kind": { "Standard": 12345 } | { "Fuzz": {...} }
}
```

Mapeia para:

```ts
const message = new TestMessage(
  [
    result.reason,
    result.counterexample ? `\nCounterexample: ${formatCounterexample(result.counterexample)}` : '',
    result.decoded_logs?.length ? `\nLogs:\n${result.decoded_logs.join('\n')}` : '',
  ].filter(Boolean).join('')
);
run.failed(item, message, durationMs);
if (workspace.getConfiguration('ext-luz').get<boolean>('logpanel')) {
  run.appendOutput(formatTraces(result.traces), undefined, item);
}
```

**Decisão fixada:** `appendOutput` com traces **só** quando `ext-luz.logpanel=true` — traces são verbosos demais pro fluxo padrão. Sempre disponível via setting.

Sem extrair location (linha do erro) na V1 — forge não devolve linha do assert. Documentado como limitação no README.

## Settings expostos

```jsonc
"contributes": {
  "configuration": {
    "type": "object",
    "title": "ext-luz",
    "properties": {
      "ext-luz.forgeBinary": {
        "type": "string",
        "default": "forge",
        "description": "Path or name of the forge binary. If just a name, resolved via PATH; falls back to ~/.foundry/bin/forge."
      },
      "ext-luz.forgeArgs": {
        "type": "array",
        "items": { "type": "string" },
        "default": [],
        "description": "Extra args appended to every `forge test` invocation (e.g. [\"--ffi\", \"-vvv\"])."
      },
      "ext-luz.logpanel": {
        "type": "boolean",
        "default": false,
        "description": "Show diagnostic logs in an ext-luz output channel."
      }
    }
  }
}
```

`foundryExplorer.logpanel` e `foundryExplorer.logfile` (settings antigos) **removidos** — sem deprecation alias (V1 está pré-1.0, breaking change ok).

## Cancelamento

Implementação concreta:

```ts
// runner.ts
export function spawnForge(args: string[], cwd: string, token: CancellationToken): ChildProcess {
  const proc = spawn(forgePath, args, { cwd });
  token.onCancellationRequested(() => proc.kill('SIGTERM'));
  return proc;
}
```

Substitui o `cancel(): void { throw new Error('Method not implemented.') }` da implementação atual (`adapter.ts:96-98`).

## Componentes — detalhes

### `extension.ts`

```ts
export function activate(context: ExtensionContext) {
  const controller = vscode.tests.createTestController('ext-luz', 'Foundry');
  context.subscriptions.push(controller);

  controller.resolveHandler = async (item) => {
    if (!item) await discoverAllWorkspaces(controller);
  };

  controller.createRunProfile(
    'Run', vscode.TestRunProfileKind.Run,
    (request, token) => runHandler(controller, request, token),
    true /* default */
  );

  // re-discover ao mudar config relevante
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('ext-luz.forgeBinary') || e.affectsConfiguration('ext-luz.forgeArgs')) {
        discoverAllWorkspaces(controller);
      }
    })
  );

  // re-discover ao adicionar/remover .t.sol
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, '**/*.t.sol')
    );
    watcher.onDidCreate(() => discoverAllWorkspaces(controller));
    watcher.onDidDelete(() => discoverAllWorkspaces(controller));
    context.subscriptions.push(watcher);
  }
}
```

### `tree.ts`

Helpers puros (sem dependência da API VS Code além de tipos) para encoding/decoding de IDs e geração de labels:

```ts
export type ItemKind = 'path' | 'contract' | 'test';

export function encodeId(kind: 'path', filePath: string): string;
export function encodeId(kind: 'contract', filePath: string, contract: string): string;
export function encodeId(kind: 'test', filePath: string, contract: string, fn: string): string;

export function decodeId(id: string): {
  kind: ItemKind;
  filePath: string;
  contract?: string;
  fn?: string;
};

export function filtersFromId(id: string): string[];  // ['--match-path', ...]
export function labelForPath(filePath: string): string;  // basename
```

Centralizar aqui evita repetir o split/join em discovery e runner.

### `log.ts`

Wrapper sobre `vscode.window.createOutputChannel('ext-luz')`. Funções `info`, `warn`, `error` que só escrevem no channel quando `ext-luz.logpanel=true`. Channel criado preguiçosamente (na primeira escrita) pra não poluir UI quando setting está off.

### `forge/binary.ts`

```ts
import { workspace } from 'vscode';
import * as os from 'os';
import * as path from 'path';

export function resolveForgeBinary(): string {
  const setting = workspace.getConfiguration('ext-luz').get<string>('forgeBinary', 'forge');
  if (path.isAbsolute(setting)) return setting;
  // confia no PATH; fallback documentado: usuário pode setar absoluto
  return setting; // spawn resolverá via PATH; se falhar, erro vai pro output channel
}

export function fallbackForgePath(): string {
  return path.join(os.homedir(), '.foundry', 'bin', 'forge');
}
```

Estratégia: tentamos `spawn(setting)`; se `ENOENT`, retry com `fallbackForgePath()` e logamos warning.

### `forge/parser.ts`

```ts
// Parse robusto: forge intercala compiler banner, warnings e finalmente JSON.
// Antes: `forge … --json | sed -n -e '/^{/p'` — quebra se forge muda formato.
// Agora: lê stdout completo, encontra última linha que parseia como JSON válido.

export function parseForgeJson(stdout: string): unknown {
  const lines = stdout.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith('{')) continue;
    try { return JSON.parse(line); } catch { continue; }
  }
  throw new Error(`No valid JSON in forge output:\n${stdout}`);
}
```

### `forge/discovery.ts`

```ts
export async function discoverWorkspace(controller: TestController, folder: WorkspaceFolder) {
  const json = await runForge(['test', '--list'], folder.uri.fsPath);
  // json: { "test/Foo.t.sol": { "FooTest": ["testBar()", "testBaz()"] }, ... }
  for (const [filePath, contracts] of Object.entries(json)) {
    const fileUri = vscode.Uri.joinPath(folder.uri, filePath);
    const fileItem = controller.createTestItem(`path:${filePath}`, basename(filePath), fileUri);
    for (const [contract, tests] of Object.entries(contracts as Record<string, string[]>)) {
      const contractItem = controller.createTestItem(
        `contract:${filePath}:${contract}`, contract, fileUri
      );
      for (const test of tests as string[]) {
        const fnName = test.replace(/\(.*$/, '');
        const testItem = controller.createTestItem(
          `test:${filePath}:${contract}:${fnName}`, fnName, fileUri
        );
        contractItem.children.add(testItem);
      }
      fileItem.children.add(contractItem);
    }
    controller.items.add(fileItem);
  }
}
```

### `forge/runner.ts`

```ts
function extraArgs(): string[] {
  return workspace.getConfiguration('ext-luz').get<string[]>('forgeArgs', []);
}

export async function runItem(
  item: TestItem,
  run: TestRun,
  token: CancellationToken
): Promise<void> {
  const filters = filtersFromId(item.id);
  const args = ['test', ...filters, '--json', ...extraArgs()];
  const t0 = Date.now();
  run.started(item);

  let stdout = '';
  await new Promise<void>((resolve) => {
    const proc = spawn(resolveForgeBinary(), args, { cwd: workspaceFolderForItem(item) });
    token.onCancellationRequested(() => proc.kill('SIGTERM'));
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.on('close', () => resolve());
  });

  if (token.isCancellationRequested) {
    run.skipped(item);
    return;
  }

  const ms = Date.now() - t0;
  try {
    const json = parseForgeJson(stdout);
    emitResults(json, item, run, ms);
  } catch (err) {
    run.errored(item, new TestMessage(`forge output parse failed: ${err}`), ms);
  }
}
```

## Documentação (README)

Sections do novo README:

1. **What** — uma frase + screenshot
2. **Install** — link marketplace + `code --install-extension olivmath.ext-luz`
3. **Requirements** — Foundry instalado, VS Code ≥ 1.59
4. **Usage** — abrir workspace com `foundry.toml`, abrir Test Explorer (ctrl+shift+T), clicar play
5. **Configuration** — tabela com os 3 settings
6. **Troubleshooting** — `forge: not found` → setar `ext-luz.forgeBinary`; ver logs com `logpanel: true`
7. **Roadmap** — debug, location no failure message, live-tdd (link pro SPEC.md)
8. **Contributing** — F5 lança Extension Development Host; mudanças em `src/` precisam reload
9. **License** — MIT (mantém)
10. **Credits** — fork de `naps62/foundry-vscode-test-adapter`

## Estrutura de arquivos final

```
ext-luz/
├── docs/
│   └── superpowers/
│       └── specs/
│           └── 2026-05-03-ext-luz-v1-design.md   ← este arquivo
├── img/
│   └── sample.png                                ← screenshot atualizado (V2; mantém o atual por ora)
├── src/
│   ├── extension.ts
│   ├── forge/
│   │   ├── binary.ts
│   │   ├── runner.ts
│   │   ├── parser.ts
│   │   └── discovery.ts
│   ├── tree.ts
│   └── log.ts
├── .vscode/
│   ├── launch.json                               ← atualizar nome "ext-luz"
│   └── settings.json
├── .vscodeignore
├── .gitignore
├── CLAUDE.md
├── LICENSE
├── README.md                                     ← reescrito
├── SPEC.md                                       ← preservar (referência Fase 3)
├── package.json                                  ← reescrito
├── package-lock.json
├── tsconfig.json                                 ← include: ["src/**/*.ts"]
└── yarn.lock                                     ← remover (usar npm consistentemente)
```

`tsconfig.json`: trocar `"include": ["src/main.ts"]` para `["src/**/*.ts"]` — o include atual depende de imports transitivos, fragiliza arquivos novos.

## Milestones (ordem de execução)

Cada milestone vira um commit independente. Execução sequencial; alguns podem rodar em paralelo (notado).

| # | Milestone | Tarefa(s) | Critério de pronto |
|---|---|---|---|
| 1 | **Rename + clean deps** | task #5 | `package.json` renomeado, deps legadas removidas, `npm install` ok |
| 2 | **Estrutura nova** | task #7 | pastas `src/forge/`, `tree.ts`, `log.ts` criadas (vazias ou stubs) |
| 3 | **API nativa migrada** | task #6 | `extension.ts` cria `TestController`; `adapter.ts` deletado; build limpa |
| 4 | **Discovery** | task #8 | abrir workspace Foundry → árvore aparece no Test Explorer nativo |
| 5 | **Runner + cancel** | task #9 | clicar play → testes rodam; clicar stop → processo morre |
| 6 | **Parser tolerante** | task #12 | rodar com warnings de compilação não quebra parse |
| 7 | **Failure details** | task #10 | teste falhando mostra `reason` + counterexample + logs |
| 8 | **Tree polishing** | task #11 | labels = basename; clicar arquivo abre `.t.sol` |
| 9 | **Settings** | task #13 | mudar `forgeBinary` faz re-discover; `forgeArgs` aplicado |
| 10 | **Docs** | task #14 | README reescrito |
| 11 | **Smoke + tag v0.1.0** | task #15 | manual end-to-end ok; tag `v0.1.0`, sem publish |

Milestones 1–3 são sequenciais (cada um depende do anterior); 4–9 podem ir em qualquer ordem após 3; 10 e 11 ao final.

## Decisões em aberto (não bloqueiam V1)

- **Logo / icon** — manter `img/foundry-logo.png` ou novo asset ext-luz? Decisão diferida; usar atual.
- **Marketplace publish** — quando? Decisão do usuário; V1 só taggeia git, sem `vsce publish`.
- **`yarn.lock` vs `package-lock.json`** — manter só `package-lock.json` (npm). Remover `yarn.lock`.
- **CI** — sem CI na V1; adicionar GitHub Actions na Fase 2.

## Riscos conhecidos

| Risco | Mitigação |
|---|---|
| `forge test --list --json` mudou formato em algum release recente | Smoke test contra forge stable atual antes de finalizar; piso documentado: **forge ≥ 0.2.0** (Foundry release de 2024-06; formato `--list --json` estável desde então). |
| API nativa de testes tem nuances entre versões VS Code 1.59→atual | `engines.vscode: ^1.59.0` é piso; testar em VS Code estável atual |
| Workspaces multi-root com múltiplos `foundry.toml` | Discovery itera `workspaceFolders` independentemente; cada folder vira subárvore |
| Forge demora muito em workspaces grandes (> 30s) | V1 mostra spinner padrão do Test Explorer; otimização (incremental, cache) fica pra Fase 2 |

## Pré-requisitos para começar

Nenhum bloqueador. Tudo que precisa já está disponível:
- Foundry instalado localmente (usuário tem `~/projects/hello` como workspace de teste)
- VS Code ≥ 1.59 (versão atual cobre)
- Node + npm (usados pelo `tsc`)

## Como começar (instrução pra próxima fase do flow)

1. Aguardar review do usuário neste spec
2. Invocar `superpowers:writing-plans` skill pra produzir plano de implementação detalhado por milestone
3. Executar plano milestone-a-milestone, atualizando tasks em paralelo
4. Smoke test final → tag `v0.1.0`
