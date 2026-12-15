---
trigger: model_decision
description: "Fluxo universal de Issues, Épicos e sincronização GitHub/GitLab — carregue ao trabalhar com issues, #IDs, épicos, fila multi-issue, espelhamento de plano, fechamento automático, Modo Orquestrador (1 self limpo/issue) ou label e2e:checkpoint."
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 🔄 Regras Modulares — Fluxo de Issues, Épicos & GitHub/GitLab

| Ação | **GitHub** (`gh`) | **GitLab** (`mcp-gitlab` / `glab`) |
| :--- | :--- | :--- |
| **Espelhar Plano** | `gh issue comment <ID> --body "..."` | `create_issue_note` ou `glab issue note <ID>` |
| **Fechar Issue** | `Closes #<ID>` / `gh issue close <ID>` | `Closes #<ID>` / `update_issue(..., "close")` |
| **Subissues** | `gh issue view <PAI>` / `gh issue list` | `get_issue` / `list_issue_links` |

1. **Espelhamento do Plano:** ao consolidar `implementation_plan.md` de uma Issue/Task, espelhe Objetivo, Grafo DAG e `GF-01..N` (se `FULL_EGM_DAG`) como comentário na Issue **antes** de `RequestFeedback: true`.
2. **Fechamento Pós-Commit:** feche a issue/subissue concluída (`Closes #<ID>`); se for a **última subissue aberta** de um épico/issue pai, feche também o pai.
3. **Modo Orquestrador — 1 Subagente `self` Limpo por Issue (`1 Issue = 1 Ciclo Independente`):**
   - Em múltiplas issues ou épicos, processe **1 issue por vez em ordem de dependência** (nunca misture issues no mesmo plano, `BUILD` ou commit, nem rode em paralelo no mesmo working tree).
   - O agente principal atua como **Coordenador leve** e despacha **1 subagente `self` (`default`) com contexto zerado** por issue `<ID>` (passando ID, `HEAD` e dicas curtas).
   - Ciclo de cada `self` via `templates/scripts/blast-radius.mjs`:
     1. **`PLAN`:** `blast-radius.mjs` (`DOC_OR_CHORE` / `XS_EXPRESS` / `FULL_EGM_DAG`), `plan-collision.mjs register --issue <ID>`, `implementation_plan.md` (Objetivo, Confidence Gate `≥ 95%`, BDD Gherkin; em `FULL_EGM_DAG`, BDD 1:1 + 1º Goldfish `GF-01..N` + espelhamento). Se `< 95%` ou `❓ Requer decisão humana`, **PAUSA** e devolve ao Coordenador (retoma o mesmo subagente via `send_message`).
     2. **`BUILD`:** TDD (`🔴 RED → 🟢 GREEN → 🔵 REFACTOR`), fatias (`slice-executor` `fast`/`default`/`reasoning` em `FULL_EGM_DAG` ou local em `XS_EXPRESS`), `scan-clean-code.mjs` (`0` desvios), `ux-engineering` (UI) e sincronia `docs/` + `THREAT_MODEL.md`. *(Em `DOC_OR_CHORE`, só `audit-verify`.)*
     3. **`VERIFY / REVIEW`:** `audit-verify.mjs`, **UI Smoke** (`chrome-devtools-mcp` se UI), `review.mjs --issue <ID>`, **2º Goldfish** (`reasoning`, obrigatório em `XS_EXPRESS`/`FULL_EGM_DAG`) até `APROVADO` e `--verify-goldfish`.
     4. **`SHIP` (automático na fila autorizada):** staging cirúrgico (`git add -- <arqs>`), commit exclusivo (`Closes #<ID>`, via `aegis-commit.mjs` em `--with-finops`), `plan-collision.mjs release --issue <ID>`, fechamento da issue/pai e `git push`, retornando resumo + hash + Goldfish. *(Issues avulsas mantêm Regra 1.1 do `AGENTS.md`.)*
   - Após o `SHIP`, o Coordenador dispara o próximo `self` — parando só ao fim da fila, decisão humana/bloqueio ou label `e2e:checkpoint`. **Fallback:** sem `self`, pare após cada `SHIP` e oriente `/compact`.
4. **Checkpoint E2E (`e2e:checkpoint`):** ao concluir issue com `e2e:checkpoint`, pare antes do próximo bloco, rode E2E (`Playwright` / `chrome-devtools-mcp`) e entregue roteiro de 3–5 passos manuais.
5. **FinOps Pré-Commit (Zero `--amend`) & Fallback:** em `--with-finops`, use `node templates/scripts/aegis-commit.mjs -m "<msg>" -- <arqs>` (atualiza `.git/aegis-finops-pending.json`, `docs/FINOPS_HISTORY.md` e `scratch/finops_history.jsonl` em 1 commit). Em `git commit` manual, `.git/hooks/post-commit` grava JSONL-only; renderize com `node templates/scripts/compare-roi.mjs --render-report`. Nunca pergunte se deve registrar FinOps.
