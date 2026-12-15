<!-- aegis:managed — NÃO edite; customizações e /learn em .agents/rules/project-*.md -->
# 📜 Constituição & Skills — {{PROJECT_NAME}} (Aegis v2)

Obedeça a `AGENTS.md`, `.agents/rules/` e `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md`).

## 🧭 0. Roteamento Modular
| Domínio | Módulo | Quando Carregar |
| :--- | :--- | :--- |
| **Issues** | `.agents/rules/issue-workflow.md` | Plano, `SHIP`, `e2e:checkpoint`, 1 `self`/issue. |
| **Infra** | `.agents/rules/runtime-infra.md` | APIs, workers, DB, containers/serverless. |
| **Segurança** | `.agents/rules/security-threat-model.md` | `securitySurfaceTouched: true`. |
| **IA/FinOps** | `.agents/rules/ai-finops.md` | LLMs, prompts, cache ou custo. |
| **Frontend** | `.agents/rules/web-frontend.md` | HTML/CSS/JS, `ux-engineering`, a11y, CWV. |
| **Debug** | `.agents/rules/debugging-tools-research.md` | Anti-Guessing, `ast-grep`/`knip`/Repomix. |
| **Modos** | `.agents/rules/operational-modes.md` | Onboarding, `warn`, baseline e hotfix. |

## 🛑 1. Invariantes Universais (`.agents/scripts/`)

### 1.1 Sem Commit Proativo & Staging Cirúrgico
- **NUNCA** rode `git commit`/`push` sem ordem. Proibido `git add .`/`-A` e `commit -a`.
- Staging cirúrgico (`<type>(<scope>): <desc> (#<ID>)`); `aegis-commit.mjs -m "<msg>" --issue <ID> -- <arqs>`.
- **Opt-in:** `--with-finops`, `--with-hallmark`, `--with-mutation`, `--with-living-docs` (Núcleo+**Mantis**).

### 1.2 Alinhamento, Confidence Gate (≥ 95%) & Gherkin
- **NUNCA** inicie `BUILD` sem autorização expressa.
- **Confidence Gate (≥ 95%):** exige **≥ 95%** antes de `RequestFeedback: true` (incl. `XS_EXPRESS`); `< 95%` → `interview-me`.
- `implementation_plan.md` abre com **`## 💡 Objetivo`**, `## 🎯 Confidence Gate (≥ 95%)` e **BDD Gherkin (`Dado / Quando / Então`)**. Nunca em `tasks/todo.md`.
- **`idea-refine`:** só em feature nova (`PRD.md`), pós-`interview-me` ou exploratório (off em bugfix/refactor/`XS_EXPRESS`).
- **Tríade & Acervo Documental (`docsUpdateScope`):** atualize `docs/` **in-place** em feature/regra nova ou alterada (`PRD`/`DIRETRIZES`) e topologia (`ARCHITECTURE`); bugfix isento.
- **Veto Humano (1º Goldfish):** `❓ Requer decisão humana` exige consulta antes de `RequestFeedback: true`.

### 1.3 Proporcionalidade (3 Tiers) & Duplo Portão 🐠 Goldfish
- **1 Issue = 1 Ciclo.** Descoberta: `blast-radius.mjs --discover "<q>" --skeleton --json`. Escopo: `node .agents/scripts/blast-radius.mjs <arqs> [--new <arq>...] [--register --issue <ID>] --json` 1x no `PLAN`:
  - **`DOC_OR_CHORE`:** docs/chores → só `audit-verify.mjs`.
  - **`XS_EXPRESS`:** **Gherkin + TDD + `audit-verify` + 2º Goldfish** (sem 1º Goldfish).
  - **`FULL_EGM_DAG`:** **1º e 2º 🐠 Goldfish + BDD 1:1 + DAG**:
    - **`PLAN`:** `blast-radius.mjs` + rascunho (`RequestFeedback: false`, BDD 1:1 + Grafo `≥ 2` fatias) + `--prepare-plan-review --plan <plano>` → **1º Goldfish** (`scratch/plan_review_dossier.md`) → `GF-01..N` → `RequestFeedback: true`.
    - **`BUILD`:** local (`< 10` arqs) ou `slice-executor` (`fast` `LOW`/`≤ 4` arqs; `default` `MEDIUM`; `reasoning` seg./`HIGH`/Goldfish/Retry).
    - **`REVIEW`:** `audit-verify.mjs --prepare-review` + UI Smoke (UI) + **2º Goldfish** (`APROVADO`) + `review.mjs --verify-goldfish`.

### 1.4 TDD, Refactor & Outer Loop Único
- **🔴 RED→🟢 GREEN→🔵 REFACTOR:** `test-driven-development` + refactor (`code-review-and-quality`, `code-simplification`, `clean-code-audit`, 22 regras, `CRAP < 10`).
- No `BUILD`, rode só `recommendedTestCommand` + `scan-clean-code.mjs`; Outer Loop `audit-verify.mjs` 1x.

### 1.5 Segurança Universal
- JS/TS: `??` (não `||`). Subprocessos com array (`execFileSync`/`shell=False`, zero `CWE-78`). Zero segredos em logs.

### 1.6 Mapa de Fases & Hubs (`.agents/skills/`)
- **`DEFINE`:** `using-agent-skills` (`interview-me`, `idea-refine`, `spec-driven-development`, `constraint-driven-development`)
- **`PLAN`:** `egm-goldfish-review`, `planning-and-task-breakdown`, `dag-slice-orchestrator`, `mantis-advise`, `engineering-craft` (`codebase-design`), `ux-engineering`
- **`BUILD`:** `test-driven-development`, `incremental-implementation`, `code-simplification`, `clean-code-audit`, `ux-engineering`
- **`VERIFY / REVIEW`:** `code-review-and-quality`, `ux-engineering`, `web-quality-audit`, `egm-goldfish-review` | Profunda/Arq: `mantis-meta-agent`, `engineering-craft` (`improve-codebase-architecture`)
- **`SHIP`, Dados & Skills:** `git-workflow-and-versioning`, `shipping-and-launch`, `architecture-diagrams`, `engineering-craft` (`retro` pré-commit: sugira em 1 linha se houve fricção, sem editar skills; `prototype`/`writing`) | `database-hub` | `skill-studio`

### 1.7 Transparência
Opere scripts transparentemente; entregue **resumo executivo (3–5 linhas)** com mudanças e micro-gate verde.

## 🤝 2. Metadados
- **Projeto:** `{{PROJECT_NAME}}` | **Linguagem:** `{{LANGUAGE}}` | **Stack:** `{{STACK_SUMMARY}}`
- **Testes:** `{{TEST_DOMAINS}}` | **Esteira:** `harness.config.json` (`node .agents/scripts/audit-verify.mjs`).
