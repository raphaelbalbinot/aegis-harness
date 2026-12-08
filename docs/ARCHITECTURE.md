# 🏛️ Arquitetura Técnica & Contratos Imutáveis — Aegis Harness

> **Status:** Documento Constitucional Ativo (Dogfooding do próprio Aegis Harness v2.1.0)  
> **Stack Oficial:** `Node.js >= 20` (ESM nativo, zero dependências de produção externas) + 2 analisadores AST Python condicionais (`templates/scripts-python/`)  
> **Escopo:** Fonte única de verdade para a topologia em 7 blocos, contratos entre instalador, motores determinísticos, carimbos criptográficos e fiscais de execução (*hooks*).

---

## 1. Decisões Arquiteturais Imutáveis & Fronteiras
- **Repository-Native Engineering Harness (Não-Runtime):** O Aegis não substitui o *runtime* do agente (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro); ele opera como uma camada aberta, versionada no repositório Git, que disciplina qualquer *runtime* via *Guides* (*feedforward*) e *Sensors / Guardrails* (*feedback* determinístico).
- **Zero Servidor Externo & Zero Dependências de Runtime:** Todos os scripts do motor (`bin/`, `templates/scripts/`, `skills/sovereign/clean-code-audit/scripts/`, `skills/sovereign/skill-studio/scripts/`) usam exclusivamente módulos nativos do Node.js (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, `node:url`), garantindo execução instantânea via `npx` ou offline.
- **Separação Estrita entre Motor do Repositório e Templates Instaláveis:**
  - `bin/` — Bootstrapper e motor de upgrade inteligente (`init-harness.mjs`, `mcp-setup.mjs`, `lib/upgrade-diff.mjs`).
  - `templates/` — Artefatos instalados nos repositórios alvo (`AGENTS.template.md`, `rules/`, `scripts/`, `scripts-python/`, `docs/`, `configs/`, `github/`, `claude-agents/`, `opencode/`, `kiro/`).
  - `skills/` — Núcleo soberano (`skills/sovereign/`) e *cache* offline auditado das fontes *upstream* (`skills/fallback-cache/`), governados por `sources.manifest.json`.
  - `docs/` — Documentação viva e apresentação interativa do próprio projeto Aegis (**nunca copiada** para repositórios de terceiros).
  - `tests/governance/` — Suíte automatizada de testes de governança (`node --test`).

---

## 2. Topologia de Estado Local & Contratos Criptográficos
O Aegis não utiliza banco de dados externo. Todo estado de governança é persistido em arquivos JSON determinísticos fora da árvore versionada (`.git/` e `scratch/`):

1. **Carimbo de Portões (`.git/aegis-gate-stamp.json`) & Mutação Diferencial (`.git/aegis-mutation-report.json`):**
   - Gravado por `aegis-hook-guard.mjs` (`planValidatedAt` no *Plan-Before-Code Gate* após validação de `implementation_plan.md`, com suporte a Git worktrees via `commondir`), por `audit-verify.mjs` (`auditVerifyPassedAt` + `verifiedBlobs` + `mcpConfigHashes` com *hashes* SHA-256, validação *in-place* e *Doc-Gardening* 0-token via `living-docs-check.mjs`, guarda anti-*test tampering* via `test-integrity-guard.mjs`, auditoria `.mcp.json`/Unicode Bidi via `mcp-config-audit.mjs` e micro-mutador diferencial orientado a risco via `aegis-diff-mutator.mjs`), por `review.mjs` (`reviewDossierGeneratedAt` + sinais comprimidos de `review-context-signals.mjs`) e por `review.mjs --verify-goldfish` (`goldfishApprovedAt` + identificador do subagente e modelo auditado).
   - Validado fisicamente pelo `aegis-hook-guard.mjs` tanto no interceptador `PreToolUse` (bloqueando código-fonte sem `planValidatedAt`) quanto no `.git/hooks/pre-commit`.
2. **Reserva de Planos & Hard Sandbox (`.git/active-plans/`):**
   - Gerenciado por `plan-collision.mjs` para impedir colisões entre *issues* paralelas e capturar/reverter *snapshots* SHA-256 por fatia DAG (`snapshot-slice` / `verify-slice --revert-unauthorized`).
3. **Cache de Portões (`.git/aegis-gate-cache.json`) & Telemetria FinOps (`.git/aegis-finops-pending.json`, `scratch/finops_history.jsonl`, `scratch/finops-pricing-cache.json`):**
   - Cache por escopo baseado em `HEAD` + *hashes* de arquivos alterados para acelerar reexecuções limpas; motor de precificação aberto e data-driven (`configs/finops-pricing.json` + `finops-pricing-engine.mjs` + `sync-finops-pricing.mjs` via LiteLLM, com suporte a mídia generativa e modelos *self-hosted* em `harness.config.json`); registro automático pós-commit por delta de *watermark* (`finops-watermark.mjs` + `.git/hooks/post-commit`) consolidado em `docs/FINOPS_HISTORY.md`.

---

## 3. Diagrama de Topologia dos 7 Blocos (`Guides` vs. `Sensors`)
```mermaid
flowchart TD
    B1["1. Constituição (Guides)<br/>AGENTS.md (&lt; 6 KB) + .agents/rules/ (&lt; 22 KB)"]
    B2["2. Docs Vivos<br/>PRD, ARCHITECTURE, DIRETRIZES, FINOPS, THREAT_MODEL"]
    B3["3. Skills Soberanas (6)<br/>Goldfish, DAG, Clean Code, Skill Studio, Database Hub, Engineering Craft"]
    B4["4. Ecossistema (75 em 15 Hubs)<br/>sources.manifest.json (SHA-40) + fallback-cache"]
    B5["5. Motores Determinísticos (Sensors)<br/>blast-radius, plan-collision, audit-verify, review"]
    B6["6. Estado & Carimbos<br/>.git/active-plans + .git/aegis-gate-stamp.json"]
    B7["7. Fiscais de Execução (Runtime Guardrails)<br/>hooks.json / settings.json + .git/hooks/pre-commit & post-commit + aegis-hook-guard"]

    B1 -->|"lê e atualiza"| B2
    B1 -->|"aciona"| B3
    B1 -->|"aciona sob demanda"| B4
    B2 & B3 & B4 -->|"disparam e alimentam"| B5
    B5 -->|"grava provas e hashes"| B6
    B6 -->|"validado por"| B7
    B1 -.->|"define travas físicas"| B7
```

---

## 4. Contratos de Execução, Multi-OS & Segurança Defensiva
- **Imunidade a `CWE-78` (Command Injection) & `CWE-918` (SSRF):** `audit-verify.mjs` valida executáveis contra `ALLOWED_BINS`, rejeita metacaracteres de *shell* (`METACHARS`) e *flags* de avaliação inline (`-e`, `--eval`, `-c`, `-r`), executando via `execFile` sem *shell*; `finops-pricing-engine.mjs` valida `finops.customPricingUrl` exigindo HTTPS e bloqueando IPs privados/loopback/link-local e *Prototype Pollution*.
- **Compatibilidade Multi-OS (Windows/Linux/macOS):**
  - Resolução segura de diretório de agente (`resolveAgentDirName`): exige `statSync(...).isDirectory()` para evitar falso positivo em filesystems *case-insensitive* (Windows/macOS) quando existe arquivo `.AGENT` na raiz.
  - Resolução explícita de wrappers `.cmd`/`.bat` e `npm`/`npx` via `resolveWinCommand` sem interpolação insegura.
- **Auto-Imunização de Segurança (*Mantis*), Segurança MCP (`ASI04`) & Mutação Diferencial Transparente:** `audit-verify.mjs` calcula o *hash* determinístico dos arquivos em superfícies sensíveis (`aegis-surface-hash`, auto-ressincronizado em `--upgrade` limpos), valida vacinas reais por `TM-*`, bloqueia *Test Tampering* (`.skip`/`.only` e esvaziamento de asserções), audita `.mcp.json` e regras contra caracteres Unicode Bidi/Stealth e pacotes não fixados, valida links relativos do Acervo Documental (*Doc-Gardening* 0-token) e executa mutação diferencial automática (`Buffer` `CRLF`-safe) nas linhas alteradas de módulos críticos/segurança/domínio.
- **Orçamento de Contexto & *Progressive Disclosure*:** `checkRuleFilesBudget` impõe teto `< 22 KB` sobre regras ativas e `consolidateSkillHubs` comprime 81 *skills* em 15 hubs idempotentes (-81,5% na superfície de descoberta raiz).
