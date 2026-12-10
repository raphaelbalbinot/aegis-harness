# 🌉 Ponte Oficial Multi-Agente — aegis-harness (Aegis Engineering Harness)

@AGENTS.md

---

## 🤝 Mapeamento Nativo de Ferramentas & Subagentes (`Antigravity` $\leftrightarrow$ `Claude Code` $\leftrightarrow$ `OpenAI Codex CLI`)

Este repositório utiliza **Fonte Única da Verdade** em `@AGENTS.md` + Tríade Constitucional em `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md`). Os scripts canônicos do motor residem em `templates/scripts/` e os 15 Hub-Skills locais são hidratados em `.agents/skills/` via `npm run dogfood:skills`.

| Capacidade do Harness | **Google Antigravity** | **Anthropic Claude Code** | **OpenAI Codex CLI** |
| :--- | :--- | :--- | :--- |
| **Leitura / Constituição Soberana** | `AGENTS.md` + `docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md` | `@AGENTS.md` (via `CLAUDE.md`) + `docs/` | `AGENTS.md` + `docs/` |
| **Subagente Auditor Frio (`🐠 Goldfish`)** | `invoke_subagent(TypeName: "research", Profile: "reasoning")` | `.claude/agents/goldfish-auditor.md` | `codex exec --sandbox read-only "..."` |
| **Subagente Executor de Fatia DAG** | `slice-executor` | `.claude/agents/slice-executor.md` | `codex exec --full-auto "..."` |
| **Classificação em 3 Tiers** | `node templates/scripts/blast-radius.mjs <arqs> --json` | `node templates/scripts/blast-radius.mjs <arqs> --json` | `node templates/scripts/blast-radius.mjs <arqs> --json` |
| **Extrator do 2º Portão Goldfish** | `node templates/scripts/review.mjs` | `node templates/scripts/review.mjs` | `node templates/scripts/review.mjs` |
| **Auditoria & Portões** | `npm run audit:verify` | `npm run audit:verify` | `npm run audit:verify` |
| **Commit FinOps Pré-Commit** | `node templates/scripts/aegis-commit.mjs -m "<msg>" -- <arqs>` | `node templates/scripts/aegis-commit.mjs -m "<msg>" -- <arqs>` | `node templates/scripts/aegis-commit.mjs -m "<msg>" -- <arqs>` |
