---
trigger: always_on
description: Fluxo universal de Issues, Épicos e sincronização GitHub/GitLab (espelhamento de plano, fechamento automático, fila 1 Issue = 1 Ciclo com /compact e checkpoint E2E).
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 🔄 Regras Modulares — Fluxo de Issues, Épicos & GitHub/GitLab

Este módulo define o protocolo universal de ciclo de vida de Issues e Épicos, aplicável tanto a **GitHub** quanto a **GitLab**.

| Ação no Issue Tracker | **GitHub** (`gh` CLI) | **GitLab** (`mcp-gitlab` / `glab`) |
| :--- | :--- | :--- |
| **Espelhar Plano Consolidado** | `gh issue comment <ID> --body "..."` | `create_issue_note` (`mcp-gitlab`) ou `glab issue note <ID>` |
| **Fechar Issue / Subissue** | `Closes #<ID>` no commit ou `gh issue close <ID>` | `Closes #<ID>` no commit ou `update_issue(..., state_event: "close")` |
| **Checar Subissues do Épico Pai** | `gh issue view <PAI>` / `gh issue list` | `get_issue` / `list_issue_links` (`mcp-gitlab`) |

1. **Espelhamento Obrigatório do Plano na Issue/Task (GitHub / GitLab):**
   - Ao finalizar e consolidar um `implementation_plan.md` baseado em uma Issue ou Task (GitHub ou GitLab), **espelhe o plano consolidado** (Objetivo em linguagem simples, Grafo DAG de ondas e relatório `GF-01..N` do 1º Goldfish) como comentário na Issue/Task correspondente **antes** de pedir aprovação (`RequestFeedback: true`).

2. **Fechamento Automático Pós-Commit (Issue & Épico Pai):**
   - Ao executar o commit autorizado de uma issue ou subissue concluída, feche-a no issue tracker (`Closes #<ID>` no commit e/ou comando de fechamento do GitHub/GitLab).
   - Se ela for a **última subissue aberta** de uma issue pai ou épico, feche também a **issue pai**.

3. **Execução Independente de Múltiplas Issues ou Épicos Completos (`1 Issue = 1 Ciclo` + `/compact`):**
   - Sempre que o usuário solicitar a execução de **múltiplas issues** ou de **todas as issues de um épico**, processe a fila **uma issue por vez, em ordem de dependência**, tratando cada uma como um ciclo completamente independente (nunca agrupe duas ou mais issues no mesmo plano, na mesma execução `BUILD` ou no mesmo commit).
   - Para **cada issue `<ID>`**, execute integralmente o procedimento padrão:
     1. **`PLAN`:** `blast-radius` + `plan-collision register --issue <ID>` → rascunho `implementation_plan.md` (`RequestFeedback: false`, Objetivo + Confidence Gate `≥ 95%` + BDD Gherkin 1:1 por fatia + `## 🕸️ Grafo de Dependências` com Mermaid de Ondas e `Onda | depends_on | Model` se `≥ 2` fatias) → **1º Portão 🐠 Goldfish** (`GF-01..N`) → espelhamento do plano na Issue (GitHub/GitLab) → `RequestFeedback: true` para aprovação humana antes do `BUILD`.
     2. **`BUILD`:** execução por fatias (`FULL_EGM_DAG` via `slice-executor` em paralelo por onda ou `XS_EXPRESS` local), TDD (`🔴 RED → 🟢 GREEN → 🔵 REFACTOR`), `scan-clean-code.mjs --changed` (`0` desvios nas 22 regras) e sincronia de `docs/` + `workspace/kb/THREAT_MODEL.md` (`--sync-threat` se houver mudança de superfície).
     3. **`VERIFY / REVIEW`:** `audit-verify` global 1x + **UI Smoke real** no navegador (`chrome-devtools-mcp`, encerrando dev server efêmero ao final) quando houver alterações de UI + `review --issue <ID>` + **2º Portão 🐠 Goldfish** (rodadas autônomas via TDD até `APROVADO`) + carimbo `review --verify-goldfish <subagent-id>`.
     4. **`SHIP` (automático por issue na fila autorizada):** uma vez que a issue passe 100% em `audit-verify`, UI Smoke (se UI), 2º Portão 🐠 Goldfish (`APROVADO`) e `--verify-goldfish`, **execute automaticamente sem aguardar nova aprovação** o `git add -- <arquivos>` cirúrgico, `git commit` exclusivo da issue (`Closes #<ID>`), `plan-collision release --issue <ID>`, fechamento automático da issue (e da issue pai se for a última aberta) no GitHub/GitLab e `git push`. *(Para issues avulsas fora de execução em fila, mantém-se a exigência de autorização explícita da Regra 1.1 do `AGENTS.md`.)*
   - **Fronteira Obrigatória de Contexto (`/compact`):** após concluir o `SHIP` (`commit` + `close` + `push`) de cada issue da fila, **NÃO inicie automaticamente a próxima issue no mesmo contexto**. Informe o commit/hash, qual issue foi fechada, qual é a próxima da fila e **oriente explicitamente o usuário a rodar `/compact`** antes de prosseguir.

4. **Checkpoint E2E por Label (`e2e:checkpoint`):**
   - Sempre que concluir uma issue marcada com a label `e2e:checkpoint`, **pare antes do próximo bloco**, rode a verificação E2E (`Playwright` / `chrome-devtools-mcp`) e entregue ao usuário um **roteiro curto de 3 a 5 passos** do que vale testar manualmente no navegador.
