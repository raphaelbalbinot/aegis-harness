<!-- aegis:managed — custom em .agents/rules/project-*.md -->
# 📜 Constituição — {{PROJECT_NAME}} (Aegis v2)

Obedeça a `AGENTS.md`, `.agents/rules/` e `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md`).

## 🧭 0. Roteamento Modular
| Domínio | Módulo | Quando |
| :--- | :--- | :--- |
| **Issues** | `.agents/rules/issue-workflow.md` | Plano, `SHIP`, `e2e:checkpoint`, Dual-Slot `80K`. |
| **Infra** | `.agents/rules/runtime-infra.md` | APIs, workers, DB, containers/serverless. |
| **Segurança** | `.agents/rules/security-threat-model.md` | `securitySurfaceTouched: true`. |
| **IA/FinOps** | `.agents/rules/ai-finops.md` | LLMs, prompts, cache ou custo. |
| **Frontend** | `.agents/rules/web-frontend.md` | HTML/CSS/JS, `ux-engineering`, a11y, CWV. |
| **Debug** | `.agents/rules/debugging-tools-research.md` | Anti-Guessing, `ast-grep`/`knip`/Repomix. |
| **Modos** | `.agents/rules/operational-modes.md` | Onboarding, `warn`, baseline e hotfix. |

## 🛑 1. Invariantes (`.agents/scripts/`)

### 1.1 Sem Commit Proativo & Staging Cirúrgico
- **NUNCA** rode `git commit`/`push` sem ordem. Proibido `git add .`/`-A` e `commit -a`.
- Commit: `aegis-commit.mjs --verify-goldfish <id> -m "<msg>" --issue <ID> -- <arqs>` (`DOC_OR_CHORE` sem `--verify-goldfish`).
- **Opt-in:** `--with-finops`, `--with-hallmark`, `--with-mutation`, `--with-living-docs`.

### 1.2 Alinhamento, Confidence Gate (≥ 95%) & Gherkin
- **NUNCA** inicie `BUILD` sem autorização.
- **Confidence Gate (≥ 95%):** antes de `RequestFeedback: true`; `< 95%` → `interview-me`.
- `implementation_plan.md`: **`## 💡 Objetivo`**, `## 🎯 Confidence Gate (≥ 95%)`, **BDD Gherkin (`Dado / Quando / Então`)**. Zero `tasks/todo.md`.
- **`idea-refine`:** só feature nova (`PRD.md`) ou pós-`interview-me` (off em bugfix/refactor/`XS_EXPRESS`).
- **Acervo Documental (`docsUpdateScope`):** `docs/` **in-place** em feature/regra nova ou alterada e topologia; bugfix isento.
- **Veto:** `❓ Requer decisão humana` bloqueia `RequestFeedback: true`.

### 1.3 Proporcionalidade (3 Tiers + Hotfix P0) & 🐠 Goldfish
- **1 Issue = 1 Ciclo.** `blast-radius.mjs --discover "<q>" --skeleton --json` e `blast-radius.mjs <arqs> [--new ...] [--register --issue <ID>] --compact --json` 1x:
  - **`DOC_OR_CHORE`:** só `audit-verify.mjs` + `aegis-commit.mjs`.
  - **`Hotfix P0`:** `operational-modes.md` (`500`/queda) → fix + teste + `audit-verify` + `--hotfix --reason` (sem Goldfish).
  - **`XS_EXPRESS`:** Gherkin + `aegis-builder` (`flash`, roda `audit-verify --prepare-review`) → 2º Goldfish.
  - **`FULL_EGM_DAG`:** **1º e 2º Goldfish + BDD 1:1 + DAG**:
    - **`PLAN` (Elefante):** `blast-radius` + plano (`RequestFeedback: false`, BDD 1:1 + DAG `≥ 2` fatias) + `--prepare-plan-review` → **1º Goldfish** → `GF-01..N` → `RequestFeedback: true`.
    - **`BUILD` (`aegis-builder`):** Elefante **NUNCA** edita `src/`/`tests/`; delega (`--hub-index`, Dual-Slot `80K`: `"flash"`/`fast`, `"inherit"`/`default`/`reasoning` em seg./`HIGH`), onda **paralela** + `audit-verify --prepare-review`.
    - **`REVIEW→COMMIT`:** recebe pronto → UI Smoke + **2º Goldfish** (`APROVADO`; ressalva→Builder) → `aegis-commit --verify-goldfish <id>`.

### 1.4 TDD, Zero Releitura & Encerramento Unificado
- **Zero Releitura:** não releia inalterados (`changedSinceLastRun`); `FULL_EGM_DAG` → `--slices`.
- **🔴 RED→🟢 GREEN→🔵 REFACTOR:** `test-driven-development` + refactor (`code-review-and-quality`, `code-simplification`, `clean-code-audit`, 22 regras, `CRAP < 10`).
- No TDD/fatia só `recommendedTestCommand`; fim do `BUILD` roda direto `audit-verify.mjs --prepare-review` (sem `npm test`/`scan-clean-code` antes; `DOC_OR_CHORE`: só `audit-verify.mjs`).

### 1.5 Segurança
- JS/TS: `??` (não `||`). Subprocessos com array (`execFileSync`/`shell=False`, zero `CWE-78`). Zero segredos em logs.

### 1.6 Mapa de Fases & Hubs (`.agents/skills/`)
- **`DEFINE`:** `using-agent-skills` (`interview-me`, `idea-refine`, `spec-driven-development`, `constraint-driven-development`)
- **`PLAN`:** `egm-goldfish-review`, `planning-and-task-breakdown`, `dag-slice-orchestrator`, `mantis-advise`, `engineering-craft` (`codebase-design`), `ux-engineering`
- **`BUILD`:** `test-driven-development`, `incremental-implementation`, `code-simplification`, `clean-code-audit`, `ux-engineering`
- **`VERIFY / REVIEW`:** `code-review-and-quality`, `ux-engineering`, `web-quality-audit`, `egm-goldfish-review` | Profunda/Arq: `mantis-meta-agent`, `engineering-craft` (`improve-codebase-architecture`)
- **`SHIP`, Dados & Skills:** `git-workflow-and-versioning`, `shipping-and-launch`, `architecture-diagrams`, `engineering-craft` (`retro` pré-commit: sugira em 1 linha se houve fricção, sem editar skills; `prototype`/`writing`) | `database-hub` | `skill-studio`

### 1.7 Transparência
Entregue **resumo executivo (3–5 linhas)** com mudanças e micro-gate verde.

## 🤝 2. Metadados
- **Projeto:** `{{PROJECT_NAME}}` | **Linguagem:** `{{LANGUAGE}}` | **Stack:** `{{STACK_SUMMARY}}`
- **Testes:** `{{TEST_DOMAINS}}` | **Esteira:** `harness.config.json` (`node .agents/scripts/audit-verify.mjs`).
