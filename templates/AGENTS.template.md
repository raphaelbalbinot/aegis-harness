<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 📜 Constituição de Governança & Skills — {{PROJECT_NAME}} (Aegis Harness v2)

Antes de planejar, refatorar ou codificar neste repositório, obedeça a este hub (`AGENTS.md`), aos módulos aplicáveis em `.agents/rules/` e à documentação viva em `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md`).

---

## 🧭 0. Roteamento Modular (`.agents/rules/` — `< 6 KB` / Arquivo)

Carregue sob demanda apenas os módulos aplicáveis ao escopo da tarefa. **Arquivos marcados com `<!-- aegis:managed -->` são imutáveis** (atualizados automaticamente via `--upgrade`); **toda regra customizada do projeto (inclusive via `/learn`) DEVE ir em `.agents/rules/project-*.md`**:

| Escopo / Domínio | Módulo | Quando Carregar |
| :--- | :--- | :--- |
| **Infra, Runtime & Persistência** | `.agents/rules/runtime-infra.md` | APIs, workers, subprocessos, banco/storage, containers/serverless. |
| **Segurança & Threat Model** | `.agents/rules/security-threat-model.md` | Sempre que `blast-radius` marcar `securitySurfaceTouched: true`. |
| **IA, LLMs & FinOps** | `.agents/rules/ai-finops.md` | Pipelines de IA, prompts, context caching ou telemetria de custo. |
| **Frontend & Qualidade Web** | `.agents/rules/web-frontend.md` | HTML/CSS/DOM/JS client-side, acessibilidade, CWV ou SEO. |
| **Debugging & Ferramentas** | `.agents/rules/debugging-tools-research.md` | Bugs (Anti-Guessing), `ast-grep`/`knip`/`Repomix`, pesquisa web. |

---

## 🛑 1. Invariantes Universais de Governança

### 1.1 Sem Commit Proativo & Staging Cirúrgico
- **NUNCA** execute `git commit` ou `git push` sem comando expresso do usuário.
- **Proibido `git add .`, `git add -A` e `git commit -a/--all`:** faça staging cirúrgico dos arquivos da entrega (`<type>(<scope>): <desc> (#<ID>)`) e libere via `plan-collision release --issue <ID>`.

### 1.2 Alinhamento, Confidence Gate (≥ 95%) & Gherkin
- **NUNCA** inicie `BUILD` sem autorização expressa do usuário.
- **Confidence Gate (≥ 95%):** antes de `RequestFeedback: true` (inclusive `XS_EXPRESS`), arquitetura, escopo, contrato e UX devem ter **≥ 95% de certeza**; `< 95%` exige `interview-me`.
- Todo `implementation_plan.md` (`<appDataDir>/brain/<conversation-id>/`) **DEVE** abrir com **`## 💡 Objetivo`** (2–3 frases sem jargão), `## 🎯 Confidence Gate (≥ 95%)` e **BDD Gherkin (`Dado / Quando / Então`)**. Nunca grave em `tasks/todo.md`.
- **`idea-refine` condicional:** só em feature nova (`docs/PRD.md`), pós-`interview-me` em aberto ou pedido exploratório (off em bugfix/refactor/`XS_EXPRESS`).
- **Tríade Viva (`docs/`):** em toda implementação, mudança ou evolução, sincronize `docs/PRD.md` (produto/aceite), `docs/ARCHITECTURE.md` (stack/topologia/contratos) e `docs/DIRETRIZES_DOMINIO.md` (regras de negócio/DDD/qualidade).
- **Veto Humano (1º Goldfish):** se marcar `❓ Requer decisão humana`, é **proibido** suprimir ou auto-resolver — consulte o usuário (`ask_question`) antes de `RequestFeedback: true`.

### 1.3 Duplo Portão 🐠 Goldfish Universal & Proporcionalidade (`blast-radius`)
- Rode `blast-radius` **1x no `PLAN`**. Todo plano exige **1º e 2º 🐠 Goldfish**:
  - **Passo 1 (`PLAN`):** rascunho (`RequestFeedback: false`) → **1º Goldfish** → `GF-01..N` → `RequestFeedback: true`.
  - **Execução (`BUILD`) & Modelos:** `XS_EXPRESS` roda na sessão principal; `FULL_EGM_DAG` despacha `slice-executor` por onda (`flash_lite` triviais, `flash` fatias `XS`/`S` bem mapeadas/`docs/`, `inherit` `M`, `pro` `HIGH`/Retry). **Guarda Antigravity:** antes de `Model: "pro"`, cheque se resolve para `Carbon` (`gemini-4-carbon*`); senão use `"inherit"`.
  - **Passo 2 (`REVIEW`):** antes do `git commit`, rode `audit-verify` + `review` e **2º Goldfish** (Guarda Antigravity) lendo `scratch/review_prompt.md` até `APROVADO`.

### 1.4 TDD, Refactor de Qualidade & Escopo Cirúrgico
- Siga **🔴 RED → 🟢 GREEN → 🔵 REFACTOR**: escreva o teste falhando primeiro (`using-agent-skills/references/test-driven-development.md`), implemente o mínimo e refatore com `code-review-and-quality` + `code-simplification` (`using-agent-skills/references/`) + `clean-code-audit` (`scan-clean-code.mjs`, 22 regras, `CRAP < 10`).
- **Outer Loop Único:** no modo `/swarm` ou ondas DAG, workers rodam **apenas o micro-gate unitário** da própria fatia (e `scan-clean-code.mjs` nos próprios arquivos), nunca `audit-verify` global nem `git commit`. O Coordenador roda o portão final global 1x.

### 1.5 Segurança Básica Universal
- Em JS/TS, use `??` em vez de `||` para defaults.
- Execute subprocessos com lista de argumentos (`execFileSync` / `shell=False`), sem shell interpolation (`CWE-78`). Nunca vaze segredos em logs.

### 1.6 Mapa de Fases & Skills Consolidadas em Hubs (`.agents/skills/`)
- **`DEFINE`:** `using-agent-skills/references/{interview-me,idea-refine,spec-driven-development,constraint-driven-development}.md`
- **`PLAN`:** `egm-goldfish-review` + `using-agent-skills/references/planning-and-task-breakdown.md` + `dag-slice-orchestrator` + `mantis-advise` (Shift-Left)
- **`BUILD` (TDD):** `using-agent-skills/references/{test-driven-development,incremental-implementation,code-simplification}.md` + `clean-code-audit`
- **`VERIFY / REVIEW`:** `using-agent-skills/references/code-review-and-quality.md` (5 eixos full-stack) + `web-quality-audit` (UI) + `egm-goldfish-review` | Auditoria profunda: `mantis-meta-agent`
- **`SHIP` & Arquitetura:** `using-agent-skills/references/{git-workflow-and-versioning,shipping-and-launch}.md` | `[archify explainer: on-demand]` e `[archify pr: on-demand]`

### 1.7 Transparência Enxuta no Chat
Ao concluir, apresente **resumo executivo compacto (3–5 linhas)** com mudanças e micro-gate verde.

---

## 🤝 2. Metadados do Repositório
- **Projeto:** `{{PROJECT_NAME}}` | **Linguagem:** `{{LANGUAGE}}` | **Stack:** `{{STACK_SUMMARY}}`
- **Domínios Semânticos de Teste:** `{{TEST_DOMAINS}}`
- **Esteira Determinística:** configurada em `harness.config.json` e executada via `audit-verify`.
