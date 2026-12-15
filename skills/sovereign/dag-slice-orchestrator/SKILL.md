---
name: dag-slice-orchestrator
description: Protocolo soberano de Orquestração Reativa por Grafo DAG (Ondas) com 3 tiers de cerimônia (DOC_OR_CHORE, XS_EXPRESS, FULL_EGM_DAG), Single-Execution Gate Protocol, Hard Sandbox SHA-256 (.agents/scripts/plan-collision.mjs), 5 Travas Anti-Drift, Dead-End Handoff e tiers abstratos de modelo (fast, default, reasoning). Use ao montar o Grafo DAG em implementation_plan.md e ao executar a fase BUILD com subagentes por onda.
---

# 🕸️ Orquestração Reativa por Grafo DAG (`dag-slice-orchestrator`)

Codifica **DAG Wave Execution** com **`Single-Execution Gate Protocol`** (eliminando re-execução redundante de portões por fatia) sem alterar skills externas.

## 🚦 1. 3 Tiers de Cerimônia & Limiar de Subagentes

No pré-voo da fase `PLAN` (1x), calcule o tier via `node .agents/scripts/blast-radius.mjs <arquivos> [--new <arqNovo>...] --json`:

1. **`DOC_OR_CHORE`:** apenas docs/chores sem código de produção → execução direta na sessão principal (`0` subagentes, sem portões Goldfish, apenas checks determinísticos).
2. **`XS_EXPRESS`:** mudança pequena e localizada (`Blast Radius: LOW`, `securitySurfaceTouched: false`) → Gherkin BDD obrigatório + execução direta (`0` subagentes) + **2º Portão Goldfish apenas**.
3. **`FULL_EGM_DAG`:** **1º e 2º Portões Goldfish obrigatórios**.
   - **Sessão Principal (`0` subagentes):** quando coeso na mesma stack/camada (`< 10` arquivos de produção e `<= ~1.000` linhas de produção, excluindo testes/`docs/`/gerados). *(`securitySurfaceTouched: true` é proibido em `fast`, mas não exige subagente abaixo desse limiar se a sessão já rodar em `default`/`reasoning`.)*
   - **Ondas DAG (`slice-executor`):** quando `>= 10` arquivos de produção (ou `> ~1.000` linhas), **OU** cruzamento de fronteira de runtime/camada (Backend ∥ Frontend ∥ Infra), **OU** necessidade explícita de isolamento máximo de testes por módulo.

### Coesão (`Anti-Micro-Fatia` / `Anti-Monolito`)
- **Fronteira de Teste:** se `A` não passa nos testes sem `B`, ambos ficam na **mesma fatia**.
- **Piso Mínimo:** não isole edições triviais (`< 30` linhas sem risco de segurança), salvo para destravar paralelismo na Onda seguinte.
- **Teto Máximo:** divida ao exceder `3–5` arquivos de produção, cruzar camada/runtime ou isolar `securitySurfaceTouched: true`.

## 🎯 2. Sequenciamento Pós-Goldfish & Grafo DAG

Feche o Grafo DAG **estritamente APÓS o 1º Portão Goldfish (`FULL_EGM_DAG`)** com **100% dos `GF-01..N` aprovados** alocados em fatias com whitelists disjuntas:

1. Rode `blast-radius.mjs` 1x e redija `implementation_plan.md` (`RequestFeedback: false`).
2. Execute o 1º Portão Goldfish (`egm-goldfish-review`) e consolide `GF-01..N`.
3. Aloque cada `GF-XX` na fatia dona dos arquivos (ou em fatia base numa onda anterior).
4. Feche `## 🕸️ Grafo de Dependências entre Fatias (DAG Execution Plan)` com diagrama `mermaid` e tabela:

```markdown
| Fatia | Onda | `depends_on` | `BDD-IDs` | `GF-IDs` | `Model Tier` | `Allowed Files Whitelist` | `Micro-Gate` |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| **Fatia 1** | `Onda 1` | `[]` | `BDD-01, BDD-02` | `GF-01` | `fast` | `docs/ARCHITECTURE.md`, `src/contracts.ts`, `tests/contracts.test.ts` | `node --test tests/contracts.test.ts` |
| **Fatia 2** | `Onda 2` | `[Fatia 1]` | `BDD-03, BDD-04` | `GF-02` | `default` | `src/service.ts`, `tests/service.test.ts` | `node --test tests/service.test.ts` |
```

- **Invariantes:** `1 Issue = 1 Ciclo Completo` e cobertura BDD 1:1 por fatia funcional (`>= 1` happy path + `>= 1` borda/erro + costura real).

## 🧠 3. Tiers Abstratos de Modelo & `Retry Escalation`

| Tier | **Antigravity** | **Claude Code** | **OpenAI Codex CLI** | Uso Permitido |
| :--- | :---: | :---: | :---: | :--- |
| **`fast`** | `Model: "flash"` | `model: haiku` | `codex exec -m codex-mini --full-auto` | Apenas fatias declarativas/mecânicas (`Blast Radius: LOW`, `securitySurfaceTouched: false`, `<= 4` arquivos): docs, templates, constantes, schemas lineares. **Proibido** em parsing/regex, aritmética de borda, máquinas de estado, integração multi-módulo ou segurança. |
| **`default`** | `Model: "inherit"` | `model: sonnet` | `codex exec -m codex-default --full-auto` | Lógica de domínio, parsing/regex, integração multi-módulo, APIs, banco/storage, `>= 5` arquivos e ondas sensíveis à latência de barreira. |
| **`reasoning`** | `Model: "pro"` *(ou `"inherit"` se equivalente)* | `model: opus` | `codex exec -m o3-pro --full-auto` | Alta complexidade (`Blast Radius: HIGH`), algoritmos críticos, concorrência assíncrona, segurança/CWE e refatorações estruturais. |

- **Delegação Condicional Pós-1º Goldfish (`BUILD`):** com o plano aprovado pelo 1º Goldfish e BDD 1:1 fechado, delegue fatias `LOW` (`<= 4` arquivos, `securitySurfaceTouched: false`) em `fast` e fatias `MEDIUM` em `default`; mantenha **`reasoning` obrigatório** em `securitySurfaceTouched: true`, `HIGH`, `PLAN`, 1º/2º Goldfish e após 2 falhas consecutivas (**Retry Escalation**).
- **Barreira de Onda:** evite atrasar uma onda `default`/`reasoning` com fatia `fast` lenta; promova para `default` quando necessário.
- **Retry Escalation:** **`fast` → `default` na 1ª falha**; **`default` → `reasoning` na 2ª falha consecutiva**.

## 🔒 4. As 5 Travas Anti-Drift + `Single-Execution Gate Protocol`

1. **Trava 1 — Confinamento de Leitura e Execução (`Single-Execution Gate`):** entregue invariantes inline; restrinja leitura à Fatia `N`, seus `GF-IDs` e sua `Allowed Files Whitelist`. **Proibido na fatia:** ler `AGENTS.md`/`CLAUDE.md`/`docs/*` fora da whitelist ou rodar `blast-radius`, `audit-verify`, `review.mjs`, `npm test` global ou `git commit`. Rode apenas seu `Micro-Gate` unitário (preferindo `--compact-fail` para 1 linha no sucesso / <= 15 linhas na falha) e `scan-clean-code.mjs` nos arquivos alterados no mesmo turno.
2. **Trava 2 — Conjuntos Disjuntos (`Disjoint File Sets`):** fatias paralelas na mesma Onda exigem $\text{Files}(A) \cap \text{Files}(B) = \emptyset$. Contratos compartilhados sobem para onda anterior com `depends_on`.
3. **Trava 3 — Subagente Enxuto (`slice-executor`):** no Antigravity, chame `define_subagent` 1x com `Name: "slice-executor"`, `EnableWriteTools: true`, `EnableSubagentTools: false`, `EnableMCPTools: false`; em Claude Code/Codex, use `.claude/agents/slice-executor.md` ou `codex exec --full-auto` com whitelist.
4. **Trava 4 — Hard Sandbox SHA-256, Zero Re-Execução & `Dead-End Handoff`:**
   ```bash
   node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<arq1>,<arq2>,..."
   node .agents/scripts/plan-collision.mjs verify-slice --slice <ID> --revert-unauthorized
   ```
   - **Zero Re-Execução:** se o micro-gate passou e `verify-slice` retornou `ok: true`, marque `[x]` sem re-rodar testes/portões entre ondas.
   - **`Dead-End Handoff` (máx. 3 linhas):** ao escalar após falha, inclua no prompt: (1) abordagem tentada, (2) erro literal do micro-gate, (3) hipótese descartada.
5. **Trava 5 — Portão Final Consolidado (`1x` por Entrega):** com 100% das ondas `[x]`, o Orquestrador executa 1 única vez:
   1. `node .agents/scripts/audit-verify.mjs`
   2. `node .agents/scripts/review.mjs --issue <ID> --files "<todos_arquivos>"` (ou `--plan <caminho>`) → 2º Portão **🐠 Goldfish** → `node .agents/scripts/review.mjs --verify-goldfish <id>`
   3. Após commit ordenado pelo usuário: `node .agents/scripts/plan-collision.mjs release --issue <ID>`

## 🐝 5. Swarm / Git Worktrees

- **Sem Dupla Orquestração:** workers operam como `slice-executor` (`Single-Execution Gate`, sem `dag-slice-orchestrator`, `audit-verify` ou `git commit`).
- **Worktrees:** scripts em `.agents/scripts/` resolvem `gitdir:` automaticamente.
- **2º Portão Obrigatório:** `@verifier` de board compartilhado não substitui o 2º Goldfish frio; após integrar os worktrees, o Coordinator roda 1x a **Trava 5**.
