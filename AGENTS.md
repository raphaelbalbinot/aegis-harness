<!-- aegis:managed — Dogfooding Constitucional do próprio Aegis Harness v2.4.0 -->
# 📜 Constituição de Governança & Skills — aegis-harness (Aegis v2)

Obedeça a `AGENTS.md`, `.agents/rules/` e `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md`).

## 🧭 0. Roteamento Modular (`<!-- aegis:managed -->` imutável; custom em `.agents/rules/project-*.md`)

| Domínio | Módulo | Quando Carregar |
| :--- | :--- | :--- |
| **Issues** | `.agents/rules/issue-workflow.md` | Plano, `SHIP`, `e2e:checkpoint`, Dual-Slot `80K`. |
| **Infra** | `.agents/rules/runtime-infra.md` | APIs, workers, subprocessos, DB, containers/serverless. |
| **Segurança** | `.agents/rules/security-threat-model.md` | `blast-radius` com `securitySurfaceTouched: true`. |
| **IA/FinOps** | `.agents/rules/ai-finops.md` | Pipelines de IA, prompts, context caching ou custo. |
| **Frontend** | `.agents/rules/web-frontend.md` | HTML/CSS/DOM/JS, `ux-engineering`, a11y, CWV, SEO. |
| **Debug** | `.agents/rules/debugging-tools-research.md` | Anti-Guessing, `ast-grep`/`knip`/`Repomix`, web. |
| **Modos** | `.agents/rules/operational-modes.md` | Onboarding, `warn` temporário, baseline e hotfix. |

## 🛑 1. Invariantes Universais (`templates/scripts/`)

### 1.1 Sem Commit Proativo & Staging Cirúrgico
- **NUNCA** rode `git commit`/`push` sem ordem expressa. Proibido `git add .`/`-A` e `commit -a`.
- Commit em 1 passo (`<type>(<scope>): <desc> (#<ID>)`): `node templates/scripts/aegis-commit.mjs --verify-goldfish <id> -m "<msg>" --issue <ID> -- <arqs>` (`DOC_OR_CHORE` sem `--verify-goldfish`, zero `--amend`).

### 1.2 Alinhamento, Confidence Gate (≥ 95%) & Gherkin
- **NUNCA** inicie `BUILD` sem autorização expressa.
- **Confidence Gate (≥ 95%):** antes de `RequestFeedback: true` (incl. `XS_EXPRESS`), exige **≥ 95%** (`< 95%` → `interview-me`).
- `implementation_plan.md` abre com **`## 💡 Objetivo`**, `## 🎯 Confidence Gate (≥ 95%)` e **BDD Gherkin (`Dado / Quando / Então`)**. Nunca em `tasks/todo.md`.
- **`idea-refine`:** só em feature nova (`PRD.md`), pós-`interview-me` ou exploratório (off em bugfix/refactor/`XS_EXPRESS`).
- **Tríade & Acervo Documental (`docsUpdateScope`):** atualize `docs/` **in-place** em feature/regra nova ou alterada (`PRD`/`DIRETRIZES`) e topologia (`ARCHITECTURE`); bugfix/refactor isento.
- **Veto Humano (1º Goldfish):** `❓ Requer decisão humana` exige consulta antes de `RequestFeedback: true`.

### 1.3 Proporcionalidade (3 Tiers + Hotfix P0) & Duplo Portão 🐠 Goldfish
- **1 Issue = 1 Ciclo.** Descoberta: `blast-radius.mjs --discover "<q>" --skeleton --json`. Escopo: `node templates/scripts/blast-radius.mjs <arqs> [--new <arq>...] [--register --issue <ID>] --compact --json` 1x no `PLAN`:
  - **`DOC_OR_CHORE`:** docs/chores → só `npm run audit:verify` + `aegis-commit.mjs`.
  - **`Hotfix P0`:** incidente urgente em produção (`operational-modes.md`) → fix + teste + `audit-verify.mjs` + `--hotfix --reason` (sem Goldfish).
  - **`XS_EXPRESS`:** Gherkin + `aegis-builder` (`Model: "flash"`) + `audit-verify --prepare-review` + 2º Goldfish.
  - **`FULL_EGM_DAG`:** **1º e 2º 🐠 Goldfish + BDD 1:1 + DAG**:
    - **`PLAN` (Elefante):** `blast-radius.mjs` + rascunho (`RequestFeedback: false`, BDD 1:1 + DAG `≥ 2` fatias) + `--prepare-plan-review` → **1º Goldfish** → `GF-01..N` → `RequestFeedback: true`.
    - **`BUILD→REVIEW→COMMIT` (no `aegis-builder`):** Elefante **NUNCA** edita `src/`/`tests/` inline em `XS_EXPRESS`/`FULL_EGM_DAG`; delega (`--hub-index`, Dual-Slot `80K`): `Model: "flash"` (`fast`) fora de segurança/`HIGH`; `"inherit"` (`default`/`reasoning`) em segurança/`HIGH`/escalada.
    - **`REVIEW`:** `audit-verify.mjs --prepare-review` (*fail-fast*) + **2º Goldfish** (`APROVADO`) + `aegis-commit.mjs --verify-goldfish <id>`.

### 1.4 TDD, Zero Releitura & Encerramento Unificado
- **Zero Releitura:** nunca releia arquivos inalterados já abertos na sessão (salvo `changedSinceLastRun` ou edição externa).
- **🔴 RED→🟢 GREEN→🔵 REFACTOR:** `test-driven-development` + refactor (`code-review-and-quality`, `code-simplification`, `clean-code-audit`, 22 regras, `CRAP < 10`).
- No TDD/fatia rode só `recommendedTestCommand`; ao fechar o `BUILD`, rode direto `audit-verify.mjs --prepare-review` (sem `npm test`/`audit:clean-code` avulsos antes; em `DOC_OR_CHORE`, só `audit-verify`).

### 1.5 Segurança Universal
- JS/TS: `??` em vez de `||`. Subprocessos com array (`execFileSync`/`shell=False`, zero `CWE-78`). Zero segredos em logs.

### 1.6 Mapa de Fases & Hubs (`.agents/skills/` via `npm run dogfood:skills`)
- **`DEFINE`:** `using-agent-skills/references/{interview-me,idea-refine,spec-driven-development,constraint-driven-development}.md`
- **`PLAN`:** `egm-goldfish-review` + `planning-and-task-breakdown` + `dag-slice-orchestrator` + `mantis-advise` + `engineering-craft` (`codebase-design`) + `ux-engineering`
- **`BUILD`:** `test-driven-development` + `incremental-implementation` + `code-simplification` + `clean-code-audit` + `ux-engineering`
- **`VERIFY / REVIEW`:** `code-review-and-quality` + `ux-engineering` + `web-quality-audit` + `egm-goldfish-review` | Arq: `mantis-meta-agent` + `engineering-craft` (`improve-codebase-architecture`)
- **`SHIP`, Dados & Skills:** `git-workflow-and-versioning` + `shipping-and-launch` + `architecture-diagrams` + `engineering-craft` (`retro`, `prototype`, `writing`) | `database-hub` | `skill-studio`

### 1.7 Transparência
Ao concluir, entregue **resumo executivo (3–5 linhas)** com mudanças e micro-gate verde.

## 🤝 2. Metadados
- **Projeto:** `aegis-harness` | **Linguagem:** `javascript` | **Stack:** `Node.js >= 20 ESM + Python AST`
- **Testes:** `tests/governance/` | **Esteira:** `harness.config.json` (`npm run audit:verify`) | **Skills:** `npm run dogfood:skills`.
