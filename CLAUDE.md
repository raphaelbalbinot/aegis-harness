# 🌉 Ponte Oficial Multi-Agente — aegis-harness (Aegis Engineering Harness)

@AGENTS.md

---

## 🤝 Mapeamento Nativo de Ferramentas & Subagentes (`Antigravity` $\leftrightarrow$ `Claude Code` $\leftrightarrow$ `OpenAI Codex CLI`)

Este repositório utiliza **Fonte Única da Verdade** em `@AGENTS.md` + Tríade Constitucional em `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md`). Os scripts canônicos do motor residem em `templates/scripts/` e os 15 Hub-Skills locais são hidratados em `.agents/skills/` via `npm run dogfood:skills`.

| Capacidade do Harness | **Google Antigravity** | **Anthropic Claude Code** | **OpenAI Codex CLI** |
| :--- | :--- | :--- | :--- |
| **Leitura / Constituição Soberana** | `AGENTS.md` + `docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md` | `@AGENTS.md` (via `CLAUDE.md`) + `docs/` | `AGENTS.md` + `docs/` |
| **Subagente Auditor Frio (`🐠 aegis-goldfish`)** | `define_subagent("aegis-goldfish")` + `invoke_subagent(TypeName: "aegis-goldfish", Model: "inherit")` *(zero `send_message`, proibido `"pro"` sob `gemini-3.1*`)* | `.claude/agents/goldfish-auditor.md` (instância limpa) | `codex exec --sandbox read-only "..."` |
| **Dual-Slot `aegis-builder` (`80K`) & Fatia DAG** | `aegis-builder` (`--hub-index`: `builderFlash` `flash` + `builderInherit` `inherit` até `80K` + `changedSinceLastRun`) / `slice-executor` | `.claude/agents/slice-executor.md` | `codex exec --full-auto "..."` |
| **Classificação em 3 Tiers** | `node templates/scripts/blast-radius.mjs <arqs> --register --issue <ID> --compact --json` | `node templates/scripts/blast-radius.mjs <arqs> --register --issue <ID> --compact --json` | `node templates/scripts/blast-radius.mjs <arqs> --register --issue <ID> --compact --json` |
| **Encerramento Unificado (`--prepare-review`)** | `node templates/scripts/audit-verify.mjs --prepare-review --issue <ID>` | `node templates/scripts/audit-verify.mjs --prepare-review --issue <ID>` | `node templates/scripts/audit-verify.mjs --prepare-review --issue <ID>` |
| **Commit em 1 Passo + Sensor `80K`** | `node templates/scripts/aegis-commit.mjs --verify-goldfish <id> -m "<msg>" --issue <ID> -- <arqs>` | `node templates/scripts/aegis-commit.mjs --verify-goldfish <id> --host claude -m "<msg>" --issue <ID> -- <arqs>` | `node templates/scripts/aegis-commit.mjs --verify-goldfish <id> --host codex -m "<msg>" --issue <ID> -- <arqs>` |
