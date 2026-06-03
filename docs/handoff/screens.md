# Inventário de Telas e Views — ext-luz

Todas as UIs são implementadas como **TreeView** na activity bar container `ext-luz`, exceto onde indicado. Não há WebviewViewProvider em produção ainda (débito técnico).

---

## Container da activity bar

- **ID:** `ext-luz`
- **Ícone:** `img/luz-logo.png` (círculo com ponto central, monocromático)
- **Views dentro do container:** `ext-luz.testTree` e `ext-luz.classroomTree`
- Apenas uma das duas é visível por vez, controlada por `when` clauses

---

## Tela 1 — Welcome (estado inicial)

**View:** `ext-luz.testTree` com `viewsWelcome`  
**Quando:** `!ext-luz.sessionActive` (aluno sem sessão ativa)

```
┌─────────────────────────────────────────────────────┐
│  EXT-LUZ: V0.14.1                    [$(github)]    │
├─────────────────────────────────────────────────────┤
│                                                     │
│   Join a class session                              │
│   ┌────────────────────────────────────────┐        │
│   │  $(link) Join with link               │        │
│   └────────────────────────────────────────┘        │
│                                                     │
│   Create a class                                    │
│   ┌────────────────────────────────────────┐        │
│   │  $(add) Create class                  │        │
│   └────────────────────────────────────────┘        │
│                                                     │
└─────────────────────────────────────────────────────┘
```

**Title bar actions:**
- `$(github)` → `ext-luz.openRepo` (abre github.com/olivmath/ext-luz)

**Transições:**
- "Join with link" → Tela 7 (input do link)
- "Create class" → Fluxo Create class (pode ir para Tela 4 ou Open/Clone)

---

## Tela 2 — Input: título da aula

**Tipo:** `showInputBox` (não é view, é prompt modal)

```
┌─────────────────────────────────────────────────────┐
│  Create class — Title                               │
│                                                     │
│  [CPF Validator · TDD              ]                │
│   Class title                                       │
└─────────────────────────────────────────────────────┘
```

**Validação:** título não pode ser vazio  
**Transições:** preenche → modal de confirmação → Tela 4

---

## Tela 3 — Confirmação de criação

**Tipo:** `showInformationMessage` modal

```
┌─────────────────────────────────────────────────────┐
│  Create class "CPF Validator · TDD"                 │
│  using owner/repo?                                  │
│                                                     │
│              [Cancel]  [Create]                     │
└─────────────────────────────────────────────────────┘
```

Após "Create": notificação não-bloqueante "Class #abcd created — join link copied."

---

## Tela 4 — Classroom ao vivo (professor)

**View:** `ext-luz.classroomTree`  
**Quando:** `ext-luz.classroomActive`

```
┌─────────────────────────────────────────────────────────┐
│  EXT-LUZ: DEMO CLASS              [$(stop-circle)][$(refresh)]│
├─────────────────────────────────────────────────────────┤
│  $(broadcast)● Demo Class  #abc · 3/5 active · live    │
│                                                         │
│  [avatar] @alice   attention req.    —                  │ ← attention-requested primeiro
│  [avatar] @bob     submitted         3/10               │ ← submitted segundo
│    └─ $(git-branch) student/abc  2 commits · a1b2c3d   │
│       $(diff-modified) Counter.sol  +15 −3  M           │
│       $(diff-added)    Test.t.sol   +8 −0   A           │
│  [avatar] @carol   running tests…  7/10                 │
│  [avatar] @dave    typing          —                    │
│  [avatar] @eve     tests done      8/10                 │
└─────────────────────────────────────────────────────────┘
```

**Title bar actions:**
- `$(stop-circle)` → `ext-luz.endClass`
- `$(refresh)` → `ext-luz.classroom.refresh`

**Context menu por nó:**
- `student-attention`: "Remove student"
- `student-submitted`: "Remove student"
- `student`: "Remove student"
- `submittedFile`: "Open diff"

**Estado "sem alunos":**
```
│  $(broadcast)● Demo Class  #abc · waiting · live       │
│  $(loading~spin) Waiting for students to join…         │
│    share the join link with your class                  │
```

---

## Tela 5 — Aluno expandido (submitted)

Subnós visíveis quando o aluno submete (nó `student` com `status === "submitted"` se torna expansível):

```
[avatar] @bob     submitted         3/10
  └─ $(git-branch) student/sessionid   2 commits · a1b2c3d
     $(diff-modified) test/Counter.t.sol  +15 −3  M
     $(diff-added)    src/Counter.sol     +8 −0   A
```

Clicar em arquivo → `ext-luz.openStudentDiff` → `vscode.diff` side-by-side (Tela 6)

---

## Tela 6 — Diff do aluno (professor)

**Tipo:** editor nativo `vscode.diff` (não é view dedicada)

```
┌──────────────────────┬──────────────────────────┐
│  base repo (local)   │  @bob — Counter.sol       │
│                      │  (extluz-gh: content prov)│
│  // original         │  // com mudanças do aluno │
└──────────────────────┴──────────────────────────┘
```

Conteúdo do lado direito vem de `GET api.github.com/repos/<fork>/contents/<path>?ref=<sha>`. Não requer clone local do fork.

---

## Tela 7 — Join with link (aluno)

**Tipo:** `showInputBox`

```
┌─────────────────────────────────────────────────────┐
│  ext-luz — Join a class session                     │
│                                                     │
│  [vscode://olivmath.ext-luz/join?id=...    ]        │
│   Paste a vscode:// join link from the instructor.  │
└─────────────────────────────────────────────────────┘
```

**Validação:** deve começar com `vscode://olivmath.ext-luz/join`  
Também ativado automaticamente quando o link `vscode://` é clicado fora do VS Code.

---

## Tela 8 — Picker de pasta para clone

**Tipo:** `showOpenDialog`

```
┌─────────────────────────────────────────────────────┐
│  ext-luz — choose where to clone the session repo   │
│                                                     │
│  [~/ext-luz-sessions/  ▼]                [Clone here]│
└─────────────────────────────────────────────────────┘
```

Default: `~/ext-luz-sessions/`. O aluno pode escolher qualquer pasta.

---

## Tela 9 — Progresso do clone

**Tipo:** `withProgress` (notification)

```
┌──────────────────────────────────────────────────────┐
│  ext-luz — joining session                           │
│  Cloning: 45%  receiving objects…                   │
│                                                      │
│                                       [Cancel] (N/A) │
└──────────────────────────────────────────────────────┘
```

Progresso vem do stderr do `git clone --progress` (percentual parseado da saída). Não é cancellable nesta versão.

---

## Tela 10 — Dashboard do aluno

**View:** `ext-luz.testTree`  
**Quando:** `ext-luz.sessionActive`

```
┌─────────────────────────────────────────────────────────┐
│  EXT-LUZ: V0.14.1 @alice     [$(cloud-upload)][$(sign-out)]│
├─────────────────────────────────────────────────────────┤
│  $(broadcast)● Session #abc123                          │
│    https://github.com/prof/repo.git                     │
│                                                         │
│  $(pass-filled) 7/10 passing     70%                   │ ← verde
│  ou $(error) 0/10 passing        0%                    │ ← vermelho
│  ou $(circle-large-filled) 5/10  50%                   │ ← amber
│  ou $(circle-large-outline) No tests run yet           │ ← idle
│                                                         │
│  $(folder) workspace-name                               │
│    $(file-code) test/Counter.t.sol                      │
│      $(symbol-class) CounterTest                        │
│        $(beaker) testIncrement                          │
│        $(loading~spin) testDecrement  ← em execução    │
│        $(error) testFail             ← falhou          │
└─────────────────────────────────────────────────────────┘
```

**Title bar actions:**
- `$(cloud-upload)` → `ext-luz.submit`
- `$(sign-out)` → `ext-luz.leaveSession`
- `$(refresh)` → `ext-luz.refresh`

**Estado sem testes Foundry:**
```
│  $(info) No tests in this workspace                    │
│    open a foundry.toml folder                          │
```

**Ícones de status dos testes:**

| Status | Ícone | Cor |
|---|---|---|
| idle | ícone padrão do nó | sidebar foreground |
| running | `loading~spin` | sidebar foreground (não verde) |
| passed | `pass-filled` | `testing.iconPassed` (verde) |
| failed | `error` | `testing.iconFailed` (vermelho) |
| errored | `warning` | `testing.iconErrored` (amber) |
| skipped | `circle-slash` | `testing.iconSkipped` |

Nós pai (folder, path, contract) agregam status dos filhos: o pior status vence.

---

## Tela 11 — Status bar do aluno (atenção)

**Tipo:** `StatusBarItem` lado esquerdo, prioridade 100

```
  $(bell)          ← sem atenção, cor normal
  $(bell-dot) ⚠    ← atenção ativa, background warning
```

Clique → toggle `ext-luz.requestAttention`

---

## Tela 12 — Status bar de auth

**Tipo:** `StatusBarItem` lado direito

```
  $(github) @alice    ← autenticado
  $(github) Sign in   ← não autenticado (clique → ext-luz.signIn)
```

---

## Tela 13 — Status bar do professor

**Tipo:** `StatusBarItem` lado esquerdo, prioridade 50

```
  $(broadcast) Demo Class · #abc    ← classe ativa
  (oculto)                          ← sem classe ativa
```

Clique → `ext-luz.classroom.focus`

---

## Tela 14 — Open/Clone helper (professor)

**Tipo:** `showQuickPick` quando workspace não é Foundry+GitHub

```
┌─────────────────────────────────────────────────────┐
│  ext-luz — Open or clone a Foundry repo             │
│                                                     │
│  $(folder-opened) Open existing folder             │
│  $(repo-clone)    Clone a GitHub repo              │
└─────────────────────────────────────────────────────┘
```

Se "Clone": pede URL do repo GitHub, clona em `~/ext-luz-classes/<repoName>`, persiste `pendingIntent`, recarrega janela.

---

## Tela 15 — Mensagem de falha de teste (TestMessage)

**Tipo:** `MarkdownString` no painel Test Results nativo do VS Code

```markdown
**testIncrement failed**

reason: `assertion failed`

counterexample:
  x = 42

decoded_logs:
  > console.log: "got 42"

[Ask the VS Code AI to explain this failure](command:ext-luz.askAI?...)
```

---

## Resumo: quando cada view aparece

| View / UI | Condição |
|---|---|
| Welcome (testTree) | `!ext-luz.sessionActive` |
| Dashboard aluno (testTree) | `ext-luz.sessionActive` |
| Classroom professor (classroomTree) | `ext-luz.classroomActive` |
| Status bar auth | sempre |
| Status bar atenção | sempre (oculta sem sessão ativa?) |
| Status bar professor | apenas `ext-luz.classroomActive` |
| Title bar: Submit + Leave | `ext-luz.sessionActive` |
| Title bar: End class + Refresh | `ext-luz.classroomActive` |
