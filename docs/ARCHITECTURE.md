# 🏛️ Arquitetura Técnica & Contratos Imutáveis — Aegis Harness

> **Status:** Documento Constitucional Ativo (Dogfooding do próprio Aegis Harness v2.2.0)  
> **Stack Oficial:** `Node.js >= 20` (ESM nativo, zero dependências de produção externas) + 2 analisadores AST Python condicionais (`templates/scripts-python/`)  
> **Escopo:** Fonte única de verdade para a topologia em 7 blocos, contratos entre instalador, motores determinísticos, carimbos criptográficos e fiscais de execução (*hooks*).

---

## 1. Decisões Arquiteturais Imutáveis & Fronteiras
- **Repository-Native Engineering Harness (Não-Runtime):** O Aegis não substitui o *runtime* do agente (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro); ele opera como uma camada aberta, versionada no repositório Git, que disciplina qualquer *runtime* via *Guides* (*feedforward*) e *Sensors / Guardrails* (*feedback* determinístico), utilizando **perfis abstratos de modelo (`fast`, `default`, `reasoning`)** em *skills* operacionais e *hooks*.
- **Zero Servidor Externo & Zero Dependências de Runtime:** Todos os scripts do motor (`bin/`, `templates/scripts/`, `skills/sovereign/clean-code-audit/scripts/`, `skills/sovereign/skill-studio/scripts/`) usam exclusivamente módulos nativos do Node.js (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, `node:url`), garantindo execução instantânea via `npx` ou offline.
- **Separação Estrita entre Motor do Repositório e Templates Instaláveis (`<agentDir>/scripts/`):**
  - `bin/` — Bootstrapper e motor de upgrade inteligente (`init-harness.mjs`, `mcp-setup.mjs`, `lib/skill-sync.mjs`, `lib/upgrade-diff.mjs`). Em repositórios alvo, os scripts gerenciados do Aegis residem isolados em **`<agentDir>/scripts/`** (`.agents/scripts/` ou `.agent/scripts/`), com migração automática do diretório legado `scripts/` e limpeza de `RETIRED_SKILLS` (`archify`, `archify-pr`, `chrome-extensions`) durante `--upgrade`.
  - `templates/` — Artefatos instalados nos repositórios alvo (`AGENTS.template.md`, `rules/`, `scripts/`, `scripts-python/`, `docs/`, `configs/`, `github/`, `claude-agents/`, `opencode/`, `kiro/`).
  - `skills/` — **8 *skills* soberanas** (`skills/sovereign/`: `architecture-diagrams`, `clean-code-audit`, `dag-slice-orchestrator`, `database-hub`, `egm-goldfish-review`, `engineering-craft`, `skill-studio`, `ux-engineering`) e *cache* offline auditado das **74 *skills* externas** (`skills/fallback-cache/`, reduzido de `~34,1 MB` para **`~10,8 MB`**, -68,4%), governados por `sources.manifest.json`.
  - `docs/` — Documentação viva e apresentação interativa do próprio projeto Aegis (**nunca copiada** para repositórios de terceiros).
  - `tests/governance/` — Suíte automatizada de testes de governança (`node --test`).

---

## 2. Topologia de Estado Local & Contratos Criptográficos
O Aegis não utiliza banco de dados externo. Todo estado de governança é persistido em arquivos JSON determinísticos fora da árvore versionada (`.git/`, `scratch/` e `os.tmpdir()`):

1. **Carimbo de Portões (`.git/aegis-gate-stamp.json`), Sensores UI/Diagramas & Mutação em Worktree (`os.tmpdir()`):**
   - Gravado por `aegis-hook-guard.mjs` (`planValidatedAt` no *Plan-Before-Code Gate* após validação de `implementation_plan.md` conforme os **3 *tiers* proporcionais** — `DOC_OR_CHORE`, `XS_EXPRESS` e `FULL_EGM_DAG` — com suporte a Git worktrees via `commondir`), por `audit-verify.mjs` (`auditVerifyPassedAt` + `verifiedBlobs` + `mcpConfigHashes` com *hashes* SHA-256), por `review.mjs` (`reviewDossierGeneratedAt` + sinais comprimidos de `review-context-signals.mjs`) e por `review.mjs --verify-goldfish` (`goldfishApprovedAt` + identificador do subagente e perfil auditado).
   - Sensores acoplados ao `audit-verify.mjs`: validação *in-place*, *Doc-Gardening* 0-token e sensor de obsolescência de diagramas `<!-- aegis-diagram-sources: ... -->` via `living-docs-check.mjs`; sensor reativo de UI/acessibilidade Hallmark via `hallmark-ui-sensor.mjs`; guarda anti-*test tampering* via `test-integrity-guard.mjs`; auditoria `.mcp.json`/Unicode Bidi via `mcp-config-audit.mjs`; e micro-mutador diferencial (`aegis-diff-mutator.mjs`) executado em **Git worktree reutilizável em `os.tmpdir()`** (nunca mutando a árvore de trabalho principal), com cache separado `.git/aegis-mutation-cache.json`, relatório `.git/aegis-mutation-report.json` e `mutationRunner` validado contra `CWE-78`.
   - Em alterações de frontend/UI, `blast-radius.mjs` injeta automaticamente todas as *skills* de `web-frontend.md` + `ux-engineering` (consolidando `vercel-labs/web-interface-guidelines` e módulos UX de `pbakaus/impeccable`).
   - Validado fisicamente pelo `aegis-hook-guard.mjs` tanto no interceptador `PreToolUse` (bloqueando código-fonte sem `planValidatedAt`) quanto no `.git/hooks/pre-commit`.
2. **Reserva de Planos & Hard Sandbox (`.git/active-plans/`):**
   - Gerenciado por `plan-collision.mjs` para impedir colisões entre *issues* paralelas e capturar/reverter *snapshots* SHA-256 por fatia DAG (`snapshot-slice` / `verify-slice --revert-unauthorized`).
3. **Cache de Portões (`.git/aegis-gate-cache.json`) & Telemetria FinOps Multi-IDE (*opt-in* `--with-finops`):**
   - Cache por escopo baseado em `HEAD` + *hashes* de arquivos alterados para acelerar reexecuções limpas.
   - Motor FinOps multi-IDE ativado por `--with-finops`: adaptadores de *transcript* para Antigravity, Claude Code, Codex CLI e OpenCode (*best-effort*) em `finops-ide-adapters.mjs`, precificação aberta em `configs/finops-pricing.json` + `finops-pricing-engine.mjs` + `sync-finops-pricing.mjs`, *watermark* em `.git/aegis-finops-pending.json` (`finops-watermark.mjs`), *wrapper* pré-commit `aegis-commit.mjs` (grava `scratch/finops_history.jsonl` + `docs/FINOPS_HISTORY.md` em **1 único commit**, **zero `--amend`**) e *fallback* `.git/hooks/post-commit` JSONL-only + `compare-roi.mjs --render-report`.

---

## 3. Diagrama de Topologia dos 7 Blocos (`Guides` vs. `Sensors`)
<!-- aegis-diagram-sources: bin/, templates/scripts/, skills/sovereign/ -->
```mermaid
flowchart TD
    B1["1. Constituição (Guides)<br/>AGENTS.md (&lt; 6 KB) + .agents/rules/ (&lt; 22 KB)"]
    B2["2. Docs Vivos &amp; Diagramas<br/>PRD, ARCHITECTURE, DIRETRIZES, FINOPS, THREAT_MODEL"]
    B3["3. Skills Soberanas (8)<br/>Goldfish, DAG, Clean Code, Skill Studio, DB Hub, Craft, UX Eng, Diagrams"]
    B4["4. Ecossistema (74 em 15 Hubs)<br/>sources.manifest.json (SHA-40) + fallback-cache (~10,8 MB)"]
    B5["5. Motores Determinísticos (&lt;agentDir&gt;/scripts/)<br/>blast-radius, plan-collision, audit-verify, hallmark-ui-sensor, review, aegis-commit"]
    B6["6. Estado, Carimbos &amp; Worktree<br/>.git/active-plans, aegis-gate-stamp.json, os.tmpdir() worktree + mutation-cache"]
    B7["7. Fiscais de Execução (Runtime Guardrails)<br/>hooks.json / settings.json + pre-commit &amp; post-commit + aegis-hook-guard"]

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
- **Imunidade a `CWE-78` (Command Injection) & `CWE-918` (SSRF):** `audit-verify.mjs` e `aegis-diff-mutator.mjs` validam executáveis (`ALLOWED_BINS` e `mutationRunner`), rejeitam metacaracteres de *shell* (`METACHARS`) e *flags* de avaliação inline (`-e`, `--eval`, `-c`, `-r`), executando via `execFile`/`execFileSync` com `shell: false`; `finops-pricing-engine.mjs` valida `finops.customPricingUrl` exigindo HTTPS e bloqueando IPs privados/loopback/link-local e *Prototype Pollution*.
- **Compatibilidade Multi-OS (Windows/Linux/macOS):**
  - Resolução segura de diretório de agente (`resolveAgentDirName`): exige `statSync(...).isDirectory()` para evitar falso positivo em filesystems *case-insensitive* (Windows/macOS) quando existe arquivo `.AGENT` na raiz.
  - Resolução explícita de wrappers `.cmd`/`.bat` e `npm`/`npx` via `resolveWinCommand` sem interpolação insegura.
- **Auto-Imunização de Segurança (*Mantis*), Segurança MCP (`ASI04`), UI/UX & Mutação Isolada:** `audit-verify.mjs` calcula o *hash* determinístico dos arquivos em superfícies sensíveis (`aegis-surface-hash`), **monitorando `.agents/scripts/` e `.agent/scripts/` (isentados de `SURFACE_IGNORED_DIRS`)** e mantendo `workspace/kb/THREAT_MODEL.md` nativo do Mantis; valida vacinas reais por `TM-*`, bloqueia *Test Tampering* (`.skip`/`.only` e esvaziamento de asserções), audita `.mcp.json` e regras contra caracteres Unicode Bidi/Stealth e pacotes não fixados, executa *Doc-Gardening* 0-token + detecção de diagramas desatualizados (`<!-- aegis-diagram-sources: ... -->`), roda o sensor reativo `hallmark-ui-sensor.mjs` em superfícies UI e executa mutação diferencial em worktree isolado (`os.tmpdir()`, `Buffer` `CRLF`-safe, `.git/aegis-mutation-cache.json`).
- **Orçamento de Contexto & *Progressive Disclosure*:** `checkRuleFilesBudget` impõe teto `< 22 KB` sobre regras ativas e `bin/lib/skill-sync.mjs` (`consolidateSkillHubs`) comprime **82 *skills* em 15 hubs idempotentes (-81,7% na superfície de descoberta raiz)**.
