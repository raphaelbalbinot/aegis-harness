# 🌉 Ponte Oficial Multi-Agente — {{PROJECT_NAME}} (Aegis Engineering Harness)

@AGENTS.md

---

## 🤝 Mapeamento Nativo de Ferramentas & Subagentes (`Antigravity` $\leftrightarrow$ `Claude Code` $\leftrightarrow$ `OpenAI Codex CLI`)

Este repositório utiliza **Fonte Única da Verdade** em `@AGENTS.md` + Tríade Constitucional em `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md` e contratos associados `docs/{architecture,database_schema,standards}.md`). Use a tabela abaixo para traduzir os protocolos do **Aegis Engineering Harness** (Proporcionalidade em 3 Tiers, Duplo Portão **EGM Goldfish**, `ux-engineering` em UI e Orquestração por Ondas **DAG**) para o seu ambiente agêntico nativo:

| Capacidade do Harness | **Google Antigravity** | **Anthropic Claude Code** | **OpenAI Codex CLI** |
| :--- | :--- | :--- | :--- |
| **Leitura / Constituição Soberana** | `AGENTS.md` + `docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md` (`docs/{architecture,database_schema,standards}.md`) | `@AGENTS.md` (importado automaticamente via `CLAUDE.md`) + `docs/` | `AGENTS.md` (lido nativamente na raiz) + `docs/` |
| **Subagente Auditor Frio (`🐠 Goldfish` — Portões 1 e 2)** | `invoke_subagent(TypeName: "research", Profile: "reasoning" ["pro" \| "inherit"], Role: "Goldfish Auditor")` — zero histórico | Subagente nativo `.claude/agents/goldfish-auditor.md` invocado via ferramenta `Task` / `Agent` (`subagent_type: "goldfish-auditor"`, somente-leitura, perfil `reasoning`) | Processo isolado sem contexto via `codex exec --sandbox read-only "Leia scratch/review_prompt.md e audite nos 4 Eixos EGM Goldfish"` |
| **Subagente Executor de Fatia DAG (`slice-executor`)** | `define_subagent(Name: "slice-executor")` + `invoke_subagent(TypeName: "slice-executor", Profile: "fast" \| "default" \| "reasoning")` | Subagente nativo `.claude/agents/slice-executor.md` invocado via ferramenta `Task` / `Agent` (`subagent_type: "slice-executor"`) | Processo isolado confinado à fatia via `codex exec --full-auto "Implemente exclusivamente a Fatia N conforme implementation_plan.md"` |
| **Classificação Determinística em 3 Tiers (`ceremonyTier`)** | `node .agents/scripts/blast-radius.mjs <arquivos> --json` (`"DOC_OR_CHORE"` \| `"XS_EXPRESS"` \| `"FULL_EGM_DAG"`) | `node .agents/scripts/blast-radius.mjs <arquivos> --json` | `node .agents/scripts/blast-radius.mjs <arquivos> --json` |
| **Hard Sandbox de Whitelist DAG (`snapshot-slice` / `verify-slice`)** | `node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<csv>"` e `verify-slice --slice <ID> --revert-unauthorized` | `node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<csv>"` e `verify-slice --slice <ID> --revert-unauthorized` | `node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<csv>"` e `verify-slice --slice <ID> --revert-unauthorized` |
| **Extrator Multi-OS do 2º Portão Goldfish** | `node .agents/scripts/review.mjs --issue <ID> --files "<csv>"` ou `node .agents/scripts/review.mjs --plan <path> --files "<csv>"` | `node .agents/scripts/review.mjs --issue <ID> --files "<csv>"` ou `node .agents/scripts/review.mjs --plan <path> --files "<csv>"` | `node .agents/scripts/review.mjs --issue <ID> --files "<csv>"` ou `node .agents/scripts/review.mjs --plan <path> --files "<csv>"` |
| **Auditoria Estrutural & Clean Code (22 Regras + CRAP)** | `node .agents/scripts/scan-clean-code.mjs --changed`, `node .agents/scripts/audit-verify.mjs` e `node .agents/scripts/audit-repo.mjs` | `node .agents/scripts/scan-clean-code.mjs --changed`, `node .agents/scripts/audit-verify.mjs` e `node .agents/scripts/audit-repo.mjs` | `node .agents/scripts/scan-clean-code.mjs --changed`, `node .agents/scripts/audit-verify.mjs` e `node .agents/scripts/audit-repo.mjs` |
| **Commit FinOps Pré-Commit (`--with-finops`)** | `node .agents/scripts/aegis-commit.mjs -m "<msg>"` | `node .agents/scripts/aegis-commit.mjs -m "<msg>"` | `node .agents/scripts/aegis-commit.mjs -m "<msg>"` |

### Perfis Abstratos de Modelo por Tier (`dag-slice-orchestrator`)

- **🟢 `fast` (Rápido / `XS-S` declarativas):** Antigravity `"flash_lite"` / `"flash"` $\leftrightarrow$ Claude Code `haiku` $\leftrightarrow$ Codex CLI `codex-mini`
- **🔵 `default` (Padrão / `M` lógico):** Antigravity `"inherit"` $\leftrightarrow$ Claude Code `sonnet` $\leftrightarrow$ Codex CLI `codex-default`
- **🟣 `reasoning` (Fronteira / Segurança / `HIGH` / Retry / Goldfish):** Antigravity `"pro"` / `"inherit"` $\leftrightarrow$ Claude Code `opus` $\leftrightarrow$ Codex CLI `o3-pro`

### Qualidade Frontend & UX (`ux-engineering`)

- Sempre que a demanda tocar arquivos de UI/Frontend, carregue `.agents/rules/web-frontend.md` e aplique o hub `ux-engineering` (`web-interface-guidelines` + `critique`, `clarify`, `onboard`, `harden`) junto com `hallmark` e `web-quality-audit`.
