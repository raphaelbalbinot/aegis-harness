# 🌉 Ponte Oficial Multi-Agente — {{PROJECT_NAME}} (Aegis Engineering Harness)

@AGENTS.md

---

## 🤝 Mapeamento Nativo de Ferramentas & Subagentes (`Antigravity` $\leftrightarrow$ `Claude Code` $\leftrightarrow$ `OpenAI Codex CLI`)

Este repositório utiliza **Fonte Única da Verdade** em `@AGENTS.md` + Tríade Constitucional em `docs/` (`PRD.md`, `ARCHITECTURE.md`, `DIRETRIZES_DOMINIO.md` e contratos associados `docs/{architecture,database_schema,standards}.md`). Use a tabela abaixo para traduzir a **Orquestração Híbrida (`Elefante PLAN` + Dual-Slot `aegis-builder` até `80K` + `aegis-goldfish` estático)**, Proporcionalidade em 3 Tiers e Ondas **DAG** para o seu ambiente agêntico nativo:

| Capacidade do Harness | **Google Antigravity** | **Anthropic Claude Code** | **OpenAI Codex CLI** |
| :--- | :--- | :--- | :--- |
| **Leitura / Constituição Soberana** | `AGENTS.md` + `docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md` | `@AGENTS.md` (importado automaticamente via `CLAUDE.md`) + `docs/` | `AGENTS.md` (lido nativamente na raiz) + `docs/` |
| **Subagente Auditor Frio (`🐠 aegis-goldfish` — Portões 1 e 2)** | `define_subagent(Name: "aegis-goldfish", EnableWriteTools: false, EnableMCPTools: false, EnableSubagentTools: false)` 1x + `invoke_subagent(TypeName: "aegis-goldfish", Model: "inherit")` — **proibido `send_message` e proibido `Model: "pro"` sob `gemini-3.1*`** | Subagente nativo `.claude/agents/goldfish-auditor.md` invocado sempre em instância nova via `Task` / `Agent` (`subagent_type: "goldfish-auditor"`, somente-leitura, perfil `reasoning`) | Processo isolado sem contexto via `codex exec --sandbox read-only "PORTÃO: 1\|2 — Leia o dossiê em scratch/ e audite nos 4 Eixos EGM Goldfish"` |
| **Dual-Slot `aegis-builder` (`80K`) & Fatia DAG (`slice-executor`)** | `define_subagent(Name: "aegis-builder")` (`--hub-index`) em 2 slots quentes (`builderFlash` `Model: "flash"` + `builderInherit` `Model: "inherit"`, reuso via `send_message` + `changedSinceLastRun` até `80K`); ondas paralelas via `slice-executor` | Subagente nativo `.claude/agents/slice-executor.md` invocado via `Task` / `Agent` (`subagent_type: "slice-executor"`, reutilizado até `80K` ou `/compact`) | Processo isolado via `codex exec --full-auto "..."` |
| **Classificação Determinística em 3 Tiers (`ceremonyTier`)** | `node .agents/scripts/blast-radius.mjs <arquivos> --register --issue <ID> --compact --json` | `node .agents/scripts/blast-radius.mjs <arquivos> --register --issue <ID> --compact --json` | `node .agents/scripts/blast-radius.mjs <arquivos> --register --issue <ID> --compact --json` |
| **Hard Sandbox de Whitelist DAG (`snapshot-slice` / `verify-slice`)** | `node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<csv>"` e `verify-slice --slice <ID> --revert-unauthorized` | `node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<csv>"` e `verify-slice --slice <ID> --revert-unauthorized` | `node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<csv>"` e `verify-slice --slice <ID> --revert-unauthorized` |
| **Encerramento Unificado Fail-Fast (`--prepare-review`)** | `node .agents/scripts/audit-verify.mjs --prepare-review --issue <ID> --files "<csv>"` | `node .agents/scripts/audit-verify.mjs --prepare-review --issue <ID> --files "<csv>"` | `node .agents/scripts/audit-verify.mjs --prepare-review --issue <ID> --files "<csv>"` |
| **Commit em 1 Passo + Carimbo Goldfish + Sensor `80K`** | `node .agents/scripts/aegis-commit.mjs --verify-goldfish <id> -m "<msg>" --issue <ID> -- <arqs>` | `node .agents/scripts/aegis-commit.mjs --verify-goldfish <id> --host claude -m "<msg>" --issue <ID> -- <arqs>` | `node .agents/scripts/aegis-commit.mjs --verify-goldfish <id> --host codex -m "<msg>" --issue <ID> -- <arqs>` |

### Perfis Abstratos de Modelo por Tier (`dag-slice-orchestrator`)

- **🟢 `fast` (`builderFlash` / `XS-S` declarativas):** Antigravity `"flash"` $\leftrightarrow$ Claude Code `haiku` $\leftrightarrow$ Codex CLI `codex-mini`
- **🔵 `default` (`M` lógico):** Antigravity `"inherit"` $\leftrightarrow$ Claude Code `sonnet` $\leftrightarrow$ Codex CLI `codex-default`
- **🟣 `reasoning` (`builderInherit` / Segurança / `HIGH` / Retry / `aegis-goldfish`):** Antigravity `"inherit"` *(proibido `"pro"` enquanto resolver para `gemini-3.1*`)* $\leftrightarrow$ Claude Code `opus` $\leftrightarrow$ Codex CLI `o3-pro`

### Qualidade Frontend & UX (`ux-engineering`)

- Sempre que a demanda tocar arquivos de UI/Frontend, carregue `.agents/rules/web-frontend.md` e aplique o hub `ux-engineering` (`web-interface-guidelines` + `critique`, `clarify`, `onboard`, `harden`) junto com `hallmark` e `web-quality-audit`.
