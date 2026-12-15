<!-- aegis:managed — NÃO edite; customizações e /learn em .agents/rules/project-*.md -->
# 📜 Constituição de Governança & Skills — {{PROJECT_NAME}} (Aegis Harness v2)

Antes de planejar, refatorar ou codificar, obedeça a `AGENTS.md`, `.agents/rules/` e `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md`).

---

## 🧭 0. Roteamento Modular (`.agents/rules/` — `< 6 KB`/arq)

**`<!-- aegis:managed -->` imutável**; customizações em `.agents/rules/project-*.md`:

| Domínio | Módulo | Quando Carregar |
| :--- | :--- | :--- |
| **Issues & GitHub/GitLab** | `.agents/rules/issue-workflow.md` | Espelhe plano, feche no `SHIP`, `e2e:checkpoint`, 1 `self`/issue. |
| **Infra & Persistência** | `.agents/rules/runtime-infra.md` | APIs, workers, DB/storage, containers/serverless. |
| **Segurança & Threat** | `.agents/rules/security-threat-model.md` | `blast-radius` com `securitySurfaceTouched: true`. |
| **IA, LLMs & FinOps** | `.agents/rules/ai-finops.md` | IA, prompts, context caching ou custo. |
| **Frontend & UX Web** | `.agents/rules/web-frontend.md` | HTML/CSS/DOM/JS, `ux-engineering`, a11y, CWV, SEO. |
| **Debugging & Pesquisa** | `.agents/rules/debugging-tools-research.md` | Bugs (Anti-Guessing), `ast-grep`/`knip`/`Repomix`, web. |
| **Modos Operacionais** | `.agents/rules/operational-modes.md` | Onboarding, `warn` temporário, baseline e hotfix auditado. |

---

## 🛑 1. Invariantes Universais (motor em `.agents/scripts/`)

### 1.1 Sem Commit Proativo & Staging Cirúrgico
- **NUNCA** rode `git commit`/`git push` sem ordem expressa. Proibido `git add .`/`-A` e `commit -a`.
- Staging cirúrgico (`<type>(<scope>): <desc> (#<ID>)`); FinOps: `aegis-commit.mjs -m "<msg>" --issue <ID> -- <arqs>` (+ release).
- **Opt-in:** `--with-finops`, `--with-hallmark`, `--with-mutation`, `--with-living-docs` (Núcleo + **Mantis** obrigatórios).

### 1.2 Alinhamento, Confidence Gate (≥ 95%) & Gherkin
- **NUNCA** inicie `BUILD` sem autorização expressa.
- **Confidence Gate (≥ 95%):** antes de `RequestFeedback: true` (incl. `XS_EXPRESS`), exige **≥ 95%** (`< 95%` → `interview-me`).
- Todo `implementation_plan.md` abre com **`## 💡 Objetivo`**, `## 🎯 Confidence Gate (≥ 95%)` e **BDD Gherkin (`Dado / Quando / Então`)**. Nunca em `tasks/todo.md`.
- **`idea-refine`:** só em feature nova (`PRD.md`), pós-`interview-me` ou exploratório (off em bugfix/refactor/`XS_EXPRESS`).
- **Tríade & Acervo Documental (`docsUpdateScope`):** atualize `docs/` **in-place** em feature/regra nova ou alterada (`PRD`/`DIRETRIZES`) e topologia (`ARCHITECTURE`); bugfix/refactor isento.
- **Veto Humano (1º Goldfish):** `❓ Requer decisão humana` exige consulta ao usuário antes de `RequestFeedback: true`.

### 1.3 Proporcionalidade (3 Tiers) & Duplo Portão 🐠 Goldfish
- **1 Issue = 1 Ciclo.** Descoberta: `blast-radius.mjs --discover "<q>" --skeleton --json`. Escopo: `node .agents/scripts/blast-radius.mjs <arqs> [--new <arq>...] [--register --issue <ID>] --json` 1x no `PLAN`:
  - **`DOC_OR_CHORE`:** docs/chores → só `audit-verify.mjs`.
  - **`XS_EXPRESS`:** **Gherkin + TDD + `audit-verify` + 2º Goldfish** (dispensa 1º Goldfish).
  - **`FULL_EGM_DAG`:** **1º e 2º 🐠 Goldfish + BDD 1:1 + DAG**:
    - **Passo 1 (`PLAN`):** `blast-radius.mjs` na abertura + rascunho (`RequestFeedback: false`, BDD 1:1 + Grafo se `≥ 2` fatias) + `--prepare-plan-review --plan <plano>` → **1º Goldfish** (`scratch/plan_review_dossier.md`) → `GF-01..N` → `RequestFeedback: true`.
    - **Execução (`BUILD`):** local (`< 10` arqs) ou `slice-executor` (`fast` `≤ 4` arqs; `default` lógica; `reasoning` `HIGH`/Retry/Goldfish).
    - **Passo 2 (`REVIEW`):** `audit-verify.mjs --prepare-review` + UI Smoke (se UI) + **2º Goldfish** read-only enxuto (`APROVADO`) + `review.mjs --verify-goldfish`.

### 1.4 TDD, Refactor & Outer Loop Único
- **🔴 RED → 🟢 GREEN → 🔵 REFACTOR:** `test-driven-development`, mínimo e refactor (`code-review-and-quality` + `code-simplification` + `clean-code-audit`, 22 regras, `CRAP < 10`).
- No `BUILD`, rode só `recommendedTestCommand` + `scan-clean-code.mjs`; Outer Loop `audit-verify.mjs` 1x.

### 1.5 Segurança Universal
- JS/TS: `??` em vez de `||`. Subprocessos com array (`execFileSync`/`shell=False`, zero `CWE-78`). Zero segredos em logs.

### 1.6 Mapa de Fases & Hubs (`.agents/skills/`)
- **`DEFINE`:** `using-agent-skills/references/{interview-me,idea-refine,spec-driven-development,constraint-driven-development}.md`
- **`PLAN`:** `egm-goldfish-review` + `using-agent-skills/references/planning-and-task-breakdown.md` + `dag-slice-orchestrator` + `mantis-advise` + `engineering-craft` (`codebase-design`) + `ux-engineering` (UI)
- **`BUILD`:** `using-agent-skills/references/{test-driven-development,incremental-implementation,code-simplification}.md` + `clean-code-audit` + `ux-engineering` (UI)
- **`VERIFY / REVIEW`:** `using-agent-skills/references/code-review-and-quality.md` + `ux-engineering` (UI) + `web-quality-audit` (UI) + `egm-goldfish-review` | Profunda/Arq: `mantis-meta-agent` + `engineering-craft` (`improve-codebase-architecture`)
- **`ARCHITECTURE` & `SHIP`, Dados & Skills:** `using-agent-skills/references/{git-workflow-and-versioning,shipping-and-launch}.md` + `architecture-diagrams` + `engineering-craft` (`retro` pré-commit: sugira em 1 linha se houve fricção, sem editar skills; `prototype`/`writing`) | `database-hub` | `skill-studio`

### 1.7 Transparência
Opere scripts Aegis transparentemente; ao concluir, entregue **resumo executivo (3–5 linhas)** com mudanças e micro-gate verde.

---

## 🤝 2. Metadados
- **Projeto:** `{{PROJECT_NAME}}` | **Linguagem:** `{{LANGUAGE}}` | **Stack:** `{{STACK_SUMMARY}}`
- **Testes:** `{{TEST_DOMAINS}}` | **Esteira:** `harness.config.json` via `node .agents/scripts/audit-verify.mjs`.
