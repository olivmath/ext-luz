# Fluxos do Professor — ext-luz

## Visão geral dos fluxos

```
┌─────────────────────────────────────────────────────────────┐
│                     PROFESSOR                               │
│                                                             │
│  [Tela 1 — Welcome]                                         │
│        │                                                    │
│        ├── "Create class" ──────────────────────────────┐  │
│        │                                                │  │
│        │   ┌─ workspace é Foundry+GitHub? ─┐           │  │
│        │   │  SIM → pede título            │           │  │
│        │   │  NÃO → Open/Clone helper ─────┘           │  │
│        │                                                │  │
│        │   ┌─ confirma → backend session-create        │  │
│        │   │                                           │  │
│        │   ▼                                           │  │
│        │  [Tela 4 — Classroom ao vivo]                 │  │
│        │   │                                           │  │
│        │   ├── aluno submete → diff expand             │  │
│        │   ├── aluno pede atenção → row destaque       │  │
│        │   └── "End class" → welcome                   │  │
│        │                                               │  │
│        └── "Join with link" ────────────────────────── ┘  │
│              (vai para fluxo do aluno)                      │
└─────────────────────────────────────────────────────────────┘
```

---

## Fluxo 1 — Create class

### Diagrama detalhado

```
ext-luz.createClass
        │
        ▼
detectFoundryRepo()                    ← professor/foundryDetect.ts
        │
        ├── "no-workspace"  ──────────┐
        ├── "no-foundry"   ──────────▶│ runOpenOrCloneFlow()
        │                             │   QuickPick: "Open folder" | "Clone repo"
        │                             │   persiste pendingIntent (TTL 5min)
        │                             │   vscode.openFolder → reload janela
        │                             │   activate() retoma via pendingIntent
        │                             └──────────────────────────────────────────
        ├── "no-remote" ─────────────▶ erro: "push para GitHub primeiro"
        │
        ├── "non-github-remote" ──────▶ erro: "só GitHub suportado"
        │
        ├── "unparseable-remote" ─────▶ erro: "remote inválido"
        │
        └── "ok" (coords: owner/repo)
                │
                ▼
        showInputBox — título da aula
                │  (cancelado → abort)
                ▼
        showInformationMessage — confirmação modal
                │  ("Create" → prossegue)
                ▼
        apiCall("session-create", { baseRepo, title })  ← backend
                │  (erro 4xx/5xx → showErrorMessage + abort)
                ▼
        generateClassId()  (fallback se backend não retornar id)
                │
                ▼
        makeJoinUrl(classId, baseRepo)
        → "vscode://olivmath.ext-luz/join?id=<id>&repo=<baseRepo>"
                │
                ▼
        profClass.setActive(cls)          ← globalState
        clipboard.writeText(joinUrl)
        showInformationMessage (não-bloqueante)
                │
                ▼
        classroomSync.refresh()           ← atualiza context + ProfessorTreeProvider
                │
                ▼
        executeCommand("workbench.view.extension.ext-luz")
        setTimeout(150ms)
        executeCommand("ext-luz.classroomTree.focus")
```

### Comportamento do pending intent

Quando o workspace não é Foundry+GitHub, o `openOrClone` helper precisa recarregar a janela. Para não perder o fluxo:

1. `pendingIntent` é gravado em `globalState` com timestamp
2. Janela recarrega (`vscode.openFolder`)
3. `activate()` lê `pendingIntent`, verifica que não expirou (5min) e ainda tem sessão GitHub
4. Chama `ext-luz.createClass` novamente — agora o workspace já é Foundry+GitHub
5. `pendingIntent` é limpo antes de continuar (evita loop)

Também é limpo em `signOut` para não herdar entre usuários.

---

## Fluxo 2 — Classroom ao vivo

### Inicialização do painel

```
ClassroomContextSync.refresh()
        │
        ▼
profClass.active() ── undefined ──▶ ProfessorTreeProvider.setActiveClass(undefined)
        │                              └─ students.clear() + fire()
        │
        └── ProfClass ──────────────▶ ProfessorTreeProvider.setActiveClass(cls)
                                          │
                                          ├── disposeSubscription() (anterior)
                                          ├── students.clear()
                                          ├── apiCall("session-get", { sessionId })
                                          │     └─ popula students Map com snapshot inicial
                                          └── subscribeSession(sessionId, applyEvent)
                                                └─ postgres_changes INSERT na tabela events
```

### Eventos em tempo real

Cada evento INSERT na tabela `events` chega via Realtime e é processado por `applyEvent(row)`:

| `row.kind` | Mutação no `StudentSnapshot` |
|---|---|
| `joined` | `status = "joined"` |
| `cloning` | `status = "cloning"` |
| `typing` | `status = "typing"` |
| `tests-running` | `status = "tests-running"` |
| `tests-done` | `status = "tests-done"`, atualiza `passed`/`total` |
| `attention-requested` | `status = "attention-requested"` se `payload.on=true`, senão volta para `"tests-done"` |
| `submitted` | `status = "submitted"`, popula `sha`, `branchName`, `forkUrl` |

### Ordenação dos alunos

```typescript
byUrgency(a, b):
  0 = attention-requested   ← aparece primeiro
  1 = submitted
  2 = tests-running
  3 = typing
  4 = resto (joined, tests-done)
  // desempate: mais recente primeiro (lastEventAt)
```

### Decaimento de "typing"

O status `typing` não tem evento de "parou de digitar". O cliente decai para `tests-done` (se tem score) ou `joined` se o evento for mais antigo que 30s. Isso acontece a cada re-render da tree (não há timer ativo — é lazy).

### Nós da classroom tree

```
[header]  "<título>"  #<classId> · X/Y active · live     ($(broadcast) vermelho)
[student] @nick       <status padded 16ch>  <passed/total>
  └─ (só se submitted)
     [branch]   <branchName>   N commits · <sha>
     [file]     <path>         +N −M  M/A/D
[waiting] "Waiting for students to join…"  (só se sem alunos)
```

---

## Fluxo 3 — Diff de submissão do aluno

Quando um aluno submete, a linha dele fica expansível na tree. Ao clicar em um arquivo:

```
ext-luz.openStudentDiff(nick, filePath)
        │
        ▼
professor.studentByNick(nick)      ← busca StudentSnapshot no Map
        │
        ▼
constrói URI "extluz-gh://<nick>/<filePath>?sha=<fullSha>&fork=<forkUrl>"
        │
        ▼
GitHubContentProvider.provideTextDocumentContent()
  └─ fetch GitHub Contents API:
       GET https://api.github.com/repos/<fork>/contents/<path>?ref=<sha>
       (usa auth token do professor)
        │
        ▼
vscode.diff(
  originalUri,    ← arquivo local do workspace do professor (base repo)
  studentUri,     ← extluz-gh: acima
  "nick — path"
)
```

O content provider `extluz-gh:` é registrado em `registerDiffSupport(context, professorProvider)`. Não precisa clonar o fork localmente — puxa arquivo a arquivo via GitHub API.

---

## Fluxo 4 — End class

```
ext-luz.endClass
        │
        ▼
profClass.active()  ── undefined ──▶ abort silencioso
        │
        ▼
showWarningMessage modal — "End class #id (título)?"
  detail: "Students lose live panel; class becomes read-only in Recents"
        │  ("End class" → prossegue)
        ▼
profClass.setActive(undefined)
        │
        ▼
classroomSync.refresh()
  └─ ProfessorTreeProvider.setActiveClass(undefined)
       └─ disposeSubscription() + students.clear() + fire()
        │
        ▼
showInformationMessage "Class #id ended."
```

A classe continua nos "Recents" (max 8, em `globalState`). Pode ser reaberta via `ext-luz.openClass(classId)`.

---

## Fluxo 5 — Copy join URL

```
ext-luz.copyJoinUrl
        │
        ▼
profClass.active()  ── undefined ──▶ "sem aula ativa"
        │
        ▼
makeJoinUrl(classId, baseRepo)
  → "vscode://olivmath.ext-luz/join?id=<id>&repo=owner%2Frepo"
        │
        ▼
clipboard.writeText(url)
showInformationMessage "Class #id link copied."
```

`makeJoinUrl` sempre regenera da `(classId, baseRepo)` atual, então classes criadas em versões anteriores se beneficiam de mudanças no formato da URL.

---

## Comandos disponíveis (professor)

| Comando | Título | Contexto |
|---|---|---|
| `ext-luz.createClass` | Create class | sempre |
| `ext-luz.copyJoinUrl` | Copy join URL | `ext-luz.classroomActive` |
| `ext-luz.endClass` | End class | `ext-luz.classroomActive` |
| `ext-luz.openClass` | Open recent class | interno |
| `ext-luz.classroom.refresh` | Refresh classroom | `ext-luz.classroomActive` |
| `ext-luz.classroom.setFilter` | Filter students | `ext-luz.classroomActive` |
| `ext-luz.classroom.removeStudent` | Remove student | nó `student` |
| `ext-luz.openStudentDiff` | Open diff | nó `submittedFile` |
| `ext-luz.classroom.focus` | Focus classroom panel | sempre |
