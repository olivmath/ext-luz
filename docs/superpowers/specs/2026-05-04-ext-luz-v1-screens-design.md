# ext-luz V1 — Descrição das 14 telas

> 2026-05-04 · spec do usuário · escopo travado para V1

## Sumário

14 telas: 6 do prof, 6 do aluno, 2 transversais (notificações + status bar).
Telas 4 e 10 são as principais. 5+6 = pós-submit do prof. 11 = onde o ext-luz herda da base atual.

## Extensão — lado prof

### Tela 1 — Boas-vindas (sem aula ativa)

Painel lateral com título **"Aulas ao vivo"**. Dois botões empilhados:
- "Criar aula" (primário)
- "Entrar com link" (secundário)

Abaixo, divisor e seção **"Recentes"** listando as últimas aulas que o prof criou (nome + tempo relativo). Ao clicar em uma recente: reabre se ainda estiver ativa, ou oferece recriar com mesmo repo-base.

### Tela 2 — Criar aula (formulário)

Form com:
- Campo **"Repositório base"** com autocomplete (repos do prof via GitHub API)
- Campo **"Título da aula"** (livre, ex: "Validador de CPF · TDD")
- Botão **"Criar e copiar link"**
- Cancelar volta pra Tela 1

### Tela 3 — Aula criada (link copiado)

- Nome da aula + ID curto da sala (ex: `#a3f2`)
- Banner verde "link copiado pra área de transferência" com ícone de check
- Link em fonte mono dentro de caixa cinza
- Dois botões lado a lado: **"Copiar de novo"** e **"Encerrar"**
- Estado "aguardando alunos" embaixo do título

### Tela 4 — Painel da turma (ao vivo) ★

Header:
- Nome da aula
- ID da sala
- Contagem de ativos
- Indicador "ao vivo" (bolinha vermelha)

Campo de filtro abaixo.

Lista de alunos, uma linha por aluno com colunas fixas:
- Chevron de expansão
- Identicon GitHub
- Nome + sub-linha de status
- **Badge de score colorido** (verde 10/10, âmbar 5/10, vermelho 0/10)
- Timestamp relativo
- Menu de ações (três pontos)

Estados especiais:
- Aluno que pediu ajuda → linha **âmbar inteira** com ícone de sino
- Aluno sem entrar → linha esmaecida

### Tela 5 — Aluno expandido (após submit)

Linha do aluno expandida revela sub-bloco com fundo cinza claro:
- Nome da branch (ex: `ana-costa/a3f2`)
- Número de commits
- SHA do último commit

Lista de arquivos modificados, cada um com:
- Ícone de arquivo
- Nome em mono
- Contagem `+N −M`
- Marcador `M/A/D` (Modified/Added/Deleted)

Clicar num arquivo abre Tela 6.

### Tela 6 — Diff side-by-side

Editor padrão do VS Code aberto em modo diff:
- Esquerda: estado de `main`
- Direita: conteúdo da branch do aluno
- Linhas adicionadas em verde, removidas em vermelho
- Header do editor: `"Ana Costa · Flipper.sol · diff vs main"`

## Extensão — lado aluno

### Tela 7 — Entrar via link

Modal/notification ao clicar no `vscode://livetdd/join?id=xxx`:
- "Você foi convidado para uma aula"
- Nome da aula e prof (`Validador de CPF · por @huntly`)
- Caixa cinza informa o caminho onde será clonado (`~/Code/aulas/cpf-a3f2`)
- Botões:
  - "Aceitar e clonar" (primário)
  - "Escolher outra pasta" (secundário)
  - "Recusar" (link)

### Tela 8 — Login GitHub (device flow)

Aparece após aceitar, se ainda não estiver autenticado:
- Caixa com instrução "Abra a URL no navegador e digite o código abaixo"
- URL `github.com/login/device` clicável
- Código de 8 caracteres em fonte grande mono
- Loader pulsando "aguardando autorização"

### Tela 9 — Clonando

Estado de progresso após autorizar:
- Spinner com texto fásico:
  1. "Forkando o repo..."
  2. "Clonando..."
  3. "Abrindo workspace..."

Quando termina, abre o workspace clonado e a Tela 10 aparece como sidebar.

### Tela 10 — Sidebar do aluno (durante a aula) ★

Painel lateral fixo:
- Header com nome da aula, status de conexão, indicador do prof online
- **Bloco de score grande**: "5/10" com barra de progresso colorida abaixo
- Lista de testes estilo Test Explorer (ver Tela 11) integrada como segunda seção
- Rodapé com dois botões lado a lado:
  - **"Submeter"** (primário)
  - **"Pedir atenção"** (secundário, âmbar quando ativo)
- "Pedir atenção" toggle: clicado vira "Pedido enviado · cancelar"

### Tela 11 — Test Explorer

Réplica do Test Explorer nativo + extensões:
- Badge de score colorido no topo
- Contagem total e duração da última run
- Filtro por texto
- Árvore de testes: arquivo > suite > teste, cada um com ícone de status (✓ verde, ✗ vermelho, ○ cinza não rodado)
- Teste falho selecionado → linha em vermelho leve no editor
- Toolbar com ícones: rodar todos, re-run, configurar

### Tela 12 — Submetido (aguardando review)

Após push:
- Bloco verde "✓ Submetido · `a4f9c2` · 10/10" no topo
- Botão "Submeter" vira "Submeter de novo"
- Mensagem: "O prof recebeu sua submissão. Você pode continuar editando."

## Backend / Sistema

### Tela 13 — Notificações do VS Code

Toasts nativos em momentos-chave:
- **Lado prof**: "João Silva entrou na aula", "Maria Santos pediu ajuda", "Ana Costa submeteu (10/10)"
- **Lado aluno**: "Conectado à aula de @huntly", "Push concluído", "Erro ao submeter: ..."

Cada toast tem ação contextual quando faz sentido (ex: "Ver" abre a linha do aluno no painel).

### Tela 14 — Status bar

Item na status bar do VS Code (canto inferior):
- **Lado prof**: ícone + "Aula ao vivo · 5 ativos"
- **Lado aluno**: ícone + "5/10 · @huntly"

Clicar foca o painel correspondente.

## Notas

- Telas 4 e 10 são onde a maior parte do tempo é gasto
- Telas 5 e 6 combinadas = "experiência pós-submit" do prof
- Tela 11 é onde a herança do ext-luz cobre a maior parte da implementação
