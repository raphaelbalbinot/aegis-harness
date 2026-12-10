---
trigger: model_decision
description: "Fluxo universal de Issues, Épicos e sincronização GitHub/GitLab — carregue ao trabalhar com issues, #IDs, épicos, fila multi-issue, espelhamento de plano, fechamento automático, Modo Orquestrador (1 self limpo/issue) ou label e2e:checkpoint."
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 🔄 Regras Modulares — Fluxo de Issues, Épicos & GitHub/GitLab

Protocolo universal de ciclo de vida de Issues e Épicos para **GitHub** e **GitLab**.

| Ação no Issue Tracker | **GitHub** (`gh` CLI) | **GitLab** (`mcp-gitlab` / `glab`) |
| :--- | :--- | :--- |
| **Espelhar Plano Consolidado** | `gh issue comment <ID> --body "..."` | `create_issue_note` (`mcp-gitlab`) ou `glab issue note <ID>` |
| **Fechar Issue / Subissue** | `Closes #<ID>` ou `gh issue close <ID>` | `Closes #<ID>` ou `update_issue(..., state_event: "close")` |
| **Checar Subissues do Épico** | `gh issue view <PAI>` / `gh issue list` | `get_issue` / `list_issue_links` (`mcp-gitlab`) |

1. **Espelhamento Obrigatório do Plano na Issue/Task (GitHub / GitLab):**
   - Ao consolidar `implementation_plan.md` de uma Issue/Task, **espelhe o plano** (Objetivo, Grafo DAG e relatório `GF-01..N` do 1º Goldfish se `FULL_EGM_DAG`) como comentário na Issue/Task **antes** de `RequestFeedback: true`.

2. **Fechamento Automático Pós-Commit (Issue & Épico Pai):**
   - Ao commitar uma issue/subissue concluída, feche-a (`Closes #<ID>` e/ou comando de fechamento do GitHub/GitLab).
   - Se for a **última subissue aberta** de uma issue pai ou épico, feche também a **issue pai**.

3. **Modo Orquestrador — 1 Subagente `self` Limpo por Issue (`1 Issue = 1 Ciclo Independente`):**
   - Em **múltiplas issues** ou **épico completo**, processe **uma issue por vez em ordem de dependência** (nunca agrupe duas issues no mesmo plano, `BUILD` ou commit, nem rode duas em paralelo no mesmo working tree).
   - O agente principal atua como **Coordenador leve** e despacha **1 subagente `self` (`default`) exclusivo com contexto zerado** por issue `<ID>`, passando apenas o ID, o `HEAD` atual e dicas curtas de ambiente.
   - Cada subagente `self` executa o ciclo conforme `templates/scripts/blast-radius.mjs`:
     1. **`PLAN`:** `blast-radius.mjs` (`DOC_OR_CHORE`, `XS_EXPRESS` ou `FULL_EGM_DAG`), `plan-collision.mjs register --issue <ID>`, `implementation_plan.md` (Objetivo, Confidence Gate `≥ 95%`, BDD Gherkin; em `FULL_EGM_DAG`, BDD 1:1 + **1º Goldfish** `GF-01..N` + espelhamento). Se `Confidence < 95%` ou `❓ Requer decisão humana`, **PAUSA** antes do `BUILD` e devolve ao Coordenador, que consulta o usuário e responde ao **mesmo** subagente via `send_message`.
     2. **`BUILD`:** TDD (`🔴 RED → 🟢 GREEN → 🔵 REFACTOR`), fatias isoladas (`FULL_EGM_DAG` via `slice-executor` com perfis `fast`/`default`/`reasoning` ou `XS_EXPRESS` local), `scan-clean-code.mjs` (`0` desvios), `ux-engineering` (se UI) e sincronia de `docs/` + `workspace/kb/THREAT_MODEL.md`. *(Em `DOC_OR_CHORE`, apenas `audit-verify`.)*
     3. **`VERIFY / REVIEW`:** `audit-verify.mjs` global, **UI Smoke real** no navegador (`chrome-devtools-mcp` + `ux-engineering`, se houver UI, encerrando abas/dev server), `review.mjs --issue <ID>`, **2º Goldfish** (`reasoning`, obrigatório em `XS_EXPRESS` e `FULL_EGM_DAG`) até `APROVADO` e `--verify-goldfish`.
     4. **`SHIP` (automático na fila sequencial autorizada):** o pedido da fila/épico autoriza `SHIP` por issue — staging cirúrgico (`git add -- <arqs>`), commit exclusivo (`Closes #<ID>`, usando `node templates/scripts/aegis-commit.mjs` em repos `--with-finops`), `plan-collision.mjs release --issue <ID>`, fechamento da issue (e do épico pai se última) e `git push`, retornando resumo + hash + relatório Goldfish. *(Issues avulsas mantêm a Regra 1.1 do `AGENTS.md`.)*
   - Após o `SHIP`, o Coordenador posta o resumo e dispara o próximo `self` limpo — parando apenas se a fila acabar, surgir decisão humana/bloqueio ou houver label `e2e:checkpoint`.
   - **Fallback:** sem delegação `self`, pare após cada `SHIP` e oriente `/compact`.

4. **Checkpoint E2E por Label (`e2e:checkpoint`):**
   - Ao concluir issue com `e2e:checkpoint`, **pare antes do próximo bloco**, rode E2E (`Playwright` / `chrome-devtools-mcp`) e entregue um **roteiro de 3 a 5 passos** para validação manual.

5. **Registro FinOps Determinístico Pré-Commit (Zero `--amend`) & Fallback Pós-Commit:**
   - **Fluxo obrigatório (`--with-finops`):** use `node templates/scripts/aegis-commit.mjs -m "<mensagem>" -- <arquivos>` (contabiliza delta via `.git/aegis-finops-pending.json`, atualiza `docs/FINOPS_HISTORY.md` + `scratch/finops_history.jsonl` e commita em 1 commit limpo).
   - **Fallback (`post-commit`):** em `git commit` manual, `.git/hooks/post-commit` grava em `scratch/finops_history.jsonl` (JSONL-only); renderize `docs/FINOPS_HISTORY.md` com `node templates/scripts/compare-roi.mjs --render-report`. Nunca pergunte se deve registrar FinOps ao commitar.
