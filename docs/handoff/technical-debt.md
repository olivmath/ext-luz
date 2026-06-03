# Débitos Técnicos — ext-luz

Mapeamento de todos os débitos identificados no código, CHANGELOG e comportamentos conhecidos. Ordenados por impacto.

---

## Legenda de prioridade

| Prioridade | Significado |
|---|---|
| 🔴 Alta | Bloqueia UX ou tem workaround frágil em produção |
| 🟡 Média | Limita funcionalidade mas tem caminho funcional |
| 🟢 Baixa | Polimento, escalabilidade, DX |

---

## DT-01 — Classroom tree em TreeView, não Webview 🔴

**Onde:** `src/professor/panel.ts`, `src/treeView.ts`  
**Versão alvo original:** v0.8+ (nunca chegou)

**Problema:**  
A API de `TreeView` do VS Code não permite:
- Alinhamento tabular real (colunas de status, score, etc.)
- Barra de progresso inline
- Botões inline nos nós de aluno (Submit, Pedir atenção)
- Highlighting de linha inteira para `attention-requested` (cor amber)
- Filtro como campo de input real dentro do painel

Atualmente o status é "padded" com espaços para simular alinhamento:
```typescript
const status = padRight(statusLabel(s.status), 16);
```
Isso não funciona em fontes proporcionais (o VS Code usa fonte proporcional nas tree descriptions).

**Workaround atual:** TreeView com descrição texto, botões na title bar  
**Solução:** Migrar para `WebviewViewProvider` com HTML/CSS customizado

**Impacto colateral:**  
- Quando um aluno submete, o nó vira `Collapsed` (expansível), causando um "jump" horizontal na lista porque o VS Code reserva a coluna do chevron. Comentário no código (linha ~390 de `panel.ts`): "alignment jump when one student submits; needs webview migration to fix properly"

---

## DT-02 — Marketplace rejeita com "suspicious content" 🔴

**Onde:** CI/CD, `publish.yml`  
**Versão:** desde v0.14.0

**Problema:**  
O VS Code Marketplace rejeita o `.vsix` com flag de "suspicious content" — o detector de clone herdado do codebase original ainda triggera. A publicação no **Open VSX** funciona.

**Workaround atual:** Distribuição via Open VSX + GitHub Releases  
**Solução proposta:** Contatar suporte MS ou aguardar v1.0 com bytecode materialmente diferente

**Impacto:** Usuários que buscam no Marketplace não encontram a extensão.

---

## DT-03 — Submit envia token GitHub inline na URL 🟡

**Onde:** `src/student/submit.ts` — função `withGithubToken()`

**Problema:**  
Para bypass do keychain do OS (que pode ter o token do professor), o push usa:
```
https://x-access-token:<token>@github.com/owner/repo.git
```

Esse token aparece no histórico de processos (`ps aux`), nos logs do git e potencialmente em crash dumps. É uma concessão de segurança documentada no código:
```typescript
// The OS keychain may have a different GitHub identity cached
// (typically the prof's), which gets the fork push rejected.
```

**Workaround atual:** Token inline (funcional, mas não ideal)  
**Solução ideal:** `git credential helper` customizado ou uso de `GIT_ASKPASS` env var para injetar credencial sem expor na URL

---

## DT-04 — `globalState` compartilhado entre janelas do VS Code 🟡

**Onde:** `src/session.ts` — `isActiveInWorkspace()`

**Problema:**  
`vscode.ExtensionContext.globalState` é compartilhado entre **todas as janelas** da mesma instalação do VS Code. Um aluno que abre uma segunda janela veria `ext-luz.sessionActive = true` mesmo sem ter a sessão naquela janela.

**Solução atual implementada (v0.13.1):** `isActiveInWorkspace()` verifica se o `clonePath` da sessão coincide com a primeira pasta do workspace da janela atual. Isso funciona para o caso normal.

**Casos edge não cobertos:**
- Workspace com múltiplas pastas raiz onde o clone é a segunda pasta
- Symlinks no `clonePath`
- Drive letters case-insensitive no Windows

**Solução ideal:** `vscode.ExtensionContext.workspaceState` por janela, com fallback para `globalState` só na abertura inicial.

---

## DT-05 — Não há remoção de aluno no backend 🟡

**Onde:** `src/commands/register.ts` — `ext-luz.classroom.removeStudent`

**Problema:**  
O comando "Remove student" filtra apenas o `students` Map local em `ProfessorTreeProvider`. O aluno não é removido do banco de dados. Se o professor der refresh, o aluno reaparece.

```typescript
professorProvider.removeStudent(nick);  // só local
```

**Solução:** Criar edge function `student-remove` que faz `DELETE FROM students WHERE nick=?` e marcar o aluno como removido nos eventos.

---

## DT-06 — Deixar sessão não notifica o backend 🟡

**Onde:** `src/commands/sessionFlow.ts` — `leaveSession()`

**Problema:**  
Quando o aluno sai, nenhum evento é enviado ao backend. O professor continua vendo o aluno na classroom tree até o próximo evento (ou refresh). Não há timeout/expiração de aluno inativo.

**Solução:** Emitir evento `left` ou `inactive` no backend ao chamar `leaveSession`.

---

## DT-07 — Decaimento de "typing" é lazy, não tem timer 🟡

**Onde:** `src/professor/panel.ts` — `decayTyping()`

**Problema:**  
O status `typing` deveria mudar para `idle`/`tests-done` após 30s. Mas o decaimento só acontece quando a tree é re-renderizada (um novo evento de qualquer aluno ou refresh manual). Em aulas quietas, um aluno pode ficar como "typing" por muito mais que 30s no painel do professor.

```typescript
// A `typing` status that's older than 30s is stale...
// Drop back to an idle "tests-done"/"joined" depending on...
if (s.status !== "typing") return s;
if (s.lastEventAt >= threshold) return s;  // só avaliado no render
```

**Solução:** `setInterval` no `ProfessorTreeProvider` disparando `fire()` a cada 10s quando há algum aluno em `typing`.

---

## DT-08 — Configuração hardcoded no bundle 🟢

**Onde:** `src/api/config.ts`

**Problema:**  
`SUPABASE_URL`, `FUNCTIONS_URL` e `SUPABASE_ANON_KEY` são literais compilados no bundle. Não há como apontar para outro projeto Supabase sem rebuild.

**Impacto atual:** zero — extensão usa um único projeto  
**Impacto futuro:** se houver staging/prod, precisaria de build separado ou setting de override

**Solução:** Adicionar settings `ext-luz.supabaseUrl` e `ext-luz.supabaseAnonKey` com os valores atuais como default, lidos em runtime.

---

## DT-09 — Aluno não tem painel webview com botões inline 🟢

**Onde:** `src/treeView.ts`  
**Referência:** CHANGELOG v0.9.0: "The polished webview version... ships once the rest of the dashboard wiring is settled."

**Problema:**  
O dashboard do aluno tem Submit e Leave na title bar, e Attention na status bar. A spec original (mockup `livetdd-telas.html` em `docs/references/`) previa:
- Score block com progress bar visual
- Botões Submit / Pedir atenção inline no painel
- Layout com cards

Tudo isso requer WebviewViewProvider.

---

## DT-10 — `fork.ts` não tem retry robusto no poll de disponibilidade 🟢

**Onde:** `src/student/fork.ts` — `ensureFork()`

**Problema:**  
Após criar o fork via GitHub API, a função faz polling até o fork estar disponível para clone. O intervalo e máximo de tentativas são fixos no código. Se o GitHub demorar mais que o esperado, o aluno recebe erro de "fork unavailable" e precisa tentar de novo.

**Solução:** Exponential backoff + mensagem de progresso mais clara.

---

## DT-11 — `session-get` não tem paginação 🟢

**Onde:** `supabase/functions/session-get/index.ts`

**Problema:**  
O snapshot retorna **todos** os alunos em uma única query. Para turmas grandes (100+ alunos), a resposta pode ser muito grande e lenta.

**Solução:** Paginação ou lazy load via Realtime (busca só o `joined_at` inicial e deixa o Realtime preencher o restante).

---

## DT-12 — Tests event não é emitido automaticamente 🟢

**Onde:** `src/student/testsEvent.ts`

**Problema:**  
O arquivo `testsEvent.ts` existe mas a integração com `commands/runRequest.ts` precisa ser verificada — há risco de que `event-tests` não seja chamado em todos os caminhos de run (especialmente quando a run é cancelada ou falha com parse error).

**Ação:** Auditar o fluxo de run e garantir que `event-tests` é sempre emitido ao final, mesmo em caso de erro/cancelamento (com `passed=0, total=0` ou o último estado conhecido).

---

## DT-13 — Não há testes de integração com o backend 🟢

**Onde:** `tests/` — 10 suites vitest, todas unitárias

**Problema:**  
Todos os 112 testes são unitários (forge parsing, tree IDs, errors, etc.). Não há teste que exercite:
- O ciclo join → heartbeat → submit contra o Supabase real
- O fluxo de criação de aula com edge function real
- O Realtime (professor recebe evento do aluno)

`npm run smoke` existe mas não está documentado o que cobre exatamente.

**Solução:** Adicionar suite de smoke/integration com `@supabase/supabase-js` diretamente.

---

## DT-14 — Identicons de aluno sem fallback de erro 🟢

**Onde:** `src/professor/panel.ts` — `studentItem()`

**Problema:**  
O avatar de cada aluno usa:
```typescript
item.iconPath = vscode.Uri.parse(student.avatarUrl);
// avatarUrl = `https://github.com/${nick}.png?size=44`
```

Se o aluno não existir mais no GitHub ou a URL falhar, o VS Code mostra um ícone quebrado sem fallback. Não é crítico mas é visualmente ruim.

---

## DT-15 — `pendingIntent` usa `globalState`, não `workspaceState` 🟢

**Onde:** `src/professor/intent.ts`

**Problema:**  
O pending intent (TTL 5min para retomar `createClass` após reload) é salvo em `globalState`. Se o usuário abrir outra janela no intervalo de 5min e criar outra classe, o intent da primeira janela pode ser executado indevidamente.

**Impacto prático:** baixo (TTL curto + requer auth ativa)  
**Solução:** Mudar para `workspaceState` ou adicionar identificador de janela ao intent.

---

## Resumo por prioridade

| ID | Título | Prioridade |
|---|---|---|
| DT-01 | Classroom TreeView → Webview | 🔴 Alta |
| DT-02 | Marketplace rejeição | 🔴 Alta |
| DT-03 | Token inline no push | 🟡 Média |
| DT-04 | globalState entre janelas | 🟡 Média |
| DT-05 | Remove aluno só local | 🟡 Média |
| DT-06 | Leave sem evento backend | 🟡 Média |
| DT-07 | Decaimento typing lazy | 🟡 Média |
| DT-08 | Config hardcoded no bundle | 🟢 Baixa |
| DT-09 | Dashboard aluno sem webview | 🟢 Baixa |
| DT-10 | Fork poll sem retry robusto | 🟢 Baixa |
| DT-11 | session-get sem paginação | 🟢 Baixa |
| DT-12 | event-tests nem sempre emitido | 🟢 Baixa |
| DT-13 | Sem testes de integração | 🟢 Baixa |
| DT-14 | Avatar sem fallback | 🟢 Baixa |
| DT-15 | pendingIntent em globalState | 🟢 Baixa |
