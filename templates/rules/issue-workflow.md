---
trigger: model_decision
description: Fluxo universal de Issues, Épicos e sincronização GitHub/GitLab — carregue sempre que trabalhar com issues, #IDs, épicos, fila multi-issue, espelhamento de plano, fechamento automático, Modo Orquestrador (1 self limpo por issue) ou label e2e:checkpoint.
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
   - Ao finalizar e consolidar um `implementation_plan.md` baseado em uma Issue ou Task (GitHub ou GitLab), **espelhe o plano consolidado** (Objetivo em linguagem simples, Grafo DAG de ondas e relatório `GF-01..N` do 1º Goldfish quando `FULL_EGM_DAG`) como comentário na Issue/Task correspondente **antes** de pedir aprovação (`RequestFeedback: true`).

2. **Fechamento Automático Pós-Commit (Issue & Épico Pai):**
   - Ao executar o commit autorizado de uma issue ou subissue concluída, feche-a no issue tracker (`Closes #<ID>` no commit e/ou comando de fechamento do GitHub/GitLab).
   - Se ela for a **última subissue aberta** de uma issue pai ou épico, feche também a **issue pai**.

3. **Modo Orquestrador — 1 Subagente `self` Limpo por Issue (`1 Issue = 1 Ciclo Independente`):**
   - Sempre que o usuário pedir para executar **múltiplas issues** ou **todas as issues de um épico**, processe a fila **uma issue por vez em ordem de dependência** (nunca agrupe duas issues no mesmo plano, `BUILD` ou commit, e nunca rode duas issues em paralelo no mesmo working tree).
   - O agente principal atua apenas como **Coordenador leve** (sem carregar código/diffs no contexto principal) e despacha **1 subagente `self` (perfil abstrato `default`) exclusivo e com contexto 100% zerado** para cada issue `<ID>`, passando no brief apenas o ID da issue, o `HEAD` atual e dicas curtas de ambiente.
   - Cada subagente `self` executa o ciclo Aegis conforme o tier classificado por `.agents/scripts/blast-radius.mjs`:
     1. **`PLAN`:** `.agents/scripts/blast-radius.mjs` (`DOC_OR_CHORE`, `XS_EXPRESS` ou `FULL_EGM_DAG`), `.agents/scripts/plan-collision.mjs register --issue <ID>`, `implementation_plan.md` (Objetivo, Confidence Gate `≥ 95%`, BDD Gherkin; em `FULL_EGM_DAG`, BDD 1:1 + **1º Portão 🐠 Goldfish** `GF-01..N` + espelhamento na issue). Se `Confidence < 95%` ou o 1º Goldfish marcar `❓ Requer decisão humana`, o subagente **PAUSA** antes do `BUILD` e devolve a pergunta ao Coordenador, que consulta o usuário e reenvia a decisão ao **mesmo** subagente via `send_message`.
     2. **`BUILD`:** TDD (`🔴 RED → 🟢 GREEN → 🔵 REFACTOR`), fatias isoladas (`FULL_EGM_DAG` via `slice-executor` com perfis `fast`/`default`/`reasoning` ou `XS_EXPRESS` local), `.agents/scripts/scan-clean-code.mjs` (`0` desvios), `ux-engineering` (se UI) e sincronia de `docs/` + `workspace/kb/THREAT_MODEL.md` (quando aplicável). *(Em `DOC_OR_CHORE`, aplica-se apenas `audit-verify`.)*
     3. **`VERIFY / REVIEW`:** `.agents/scripts/audit-verify.mjs` global, **UI Smoke real** no navegador (`chrome-devtools-mcp` + `ux-engineering`, se houver UI, encerrando abas/dev server ao final), `.agents/scripts/review.mjs --issue <ID>`, **2º Portão 🐠 Goldfish** (perfil `reasoning`, obrigatório em `XS_EXPRESS` e `FULL_EGM_DAG`) até `APROVADO` e carimbo `--verify-goldfish`.
     4. **`SHIP` (automático na fila sequencial autorizada):** o pedido inicial de execução da fila/épico vale como autorização expressa de `SHIP` por issue concluída — staging cirúrgico (`git add -- <arquivos>`), commit exclusivo (`Closes #<ID>`, preferindo `node .agents/scripts/aegis-commit.mjs` em repos `--with-finops`), `.agents/scripts/plan-collision.mjs release --issue <ID>`, fechamento da issue (e do épico pai se for a última aberta) e `git push`, devolvendo ao Coordenador apenas o resumo executivo + hash + relatório Goldfish. *(Para issues avulsas fora de fila sequencial, mantém-se a exigência de autorização explícita da Regra 1.1 do `AGENTS.md`.)*
   - Ao receber a confirmação de `SHIP`, o Coordenador posta o resumo compacto no chat e já dispara automaticamente o próximo subagente `self` limpo para a issue seguinte — parando apenas se a fila acabar, se surgir decisão humana/bloqueio ou se a issue concluída tiver checkpoint manual (`e2e:checkpoint`).
   - **Fallback:** se a delegação `self` não estiver disponível ou o usuário pedir execução direta na thread principal, pare após o `SHIP` de cada issue e oriente o usuário a rodar `/compact` antes da próxima.

4. **Checkpoint E2E por Label (`e2e:checkpoint`):**
   - Sempre que concluir uma issue marcada com a label `e2e:checkpoint`, **pare antes do próximo bloco**, rode a verificação E2E (`Playwright` / `chrome-devtools-mcp`) e entregue ao usuário um **roteiro curto de 3 a 5 passos** do que vale testar manualmente no navegador.

5. **Registro FinOps Determinístico Pré-Commit (Sem Reescrever `HEAD`) & Fallback Pós-Commit:**
   - **Fluxo recomendado (`--with-finops`):** utilize `node .agents/scripts/aegis-commit.mjs -m "<mensagem>"` para o commit autorizado. O wrapper contabiliza o delta desde o último commit via *watermark* em `.git/aegis-finops-pending.json`, atualiza `docs/FINOPS_HISTORY.md` e `scratch/finops_history.jsonl`, faz staging de `docs/FINOPS_HISTORY.md` e executa `git commit` em um único commit limpo (sem reescrita de histórico).
   - **Fallback automático (`post-commit`):** caso o usuário execute `git commit` diretamente, `.git/hooks/post-commit` aciona `node .agents/scripts/compare-roi.mjs --post-commit --no-auto-sync` em modo somente-JSONL, gravando a telemetria em `scratch/finops_history.jsonl` sem alterar o commit `HEAD`. Para sincronizar a tabela de `docs/FINOPS_HISTORY.md` sob demanda, execute `node .agents/scripts/compare-roi.mjs --render-report`.
   - Nunca pergunte ao usuário se deve registrar o histórico FinOps ao final de um commit.
