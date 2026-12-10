# 🏛️ Arquitetura Técnica & Contratos Imutáveis — Aegis Harness

> **Status:** Documento Constitucional Ativo (Dogfooding do próprio Aegis Harness v2.3.0)  
> **Stack Oficial:** `Node.js >= 20` (ESM nativo, zero dependências de produção externas) + 2 analisadores AST Python condicionais (`templates/scripts-python/`)  
> **Escopo:** Fonte única de verdade para a topologia em 7 blocos, contratos entre instalador, motores determinísticos, carimbos criptográficos e fiscais de execução (*hooks*).

---

## 1. Decisões Arquiteturais Imutáveis & Fronteiras
- **Repository-Native Engineering Harness (Não-Runtime):** O Aegis não substitui o *runtime* do agente (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro); ele opera como uma camada aberta, versionada no repositório Git, que disciplina qualquer *runtime* via *Guides* (*feedforward*) e *Sensors / Guardrails* (*feedback* determinístico), utilizando **perfis abstratos de modelo (`fast`, `default`, `reasoning`)** em *skills* operacionais e *hooks*.
- **Zero Servidor Externo & Zero Dependências de Runtime:** Todos os scripts do motor (`bin/`, `templates/scripts/`, `skills/sovereign/clean-code-audit/scripts/`, `skills/sovereign/skill-studio/scripts/`) usam exclusivamente módulos nativos do Node.js (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, `node:url`), garantindo execução instantânea via `npx` ou offline.
- **Separação Estrita entre Motor do Repositório e Templates Instaláveis (`<agentDir>/scripts/`):**
  - `bin/` — Bootstrapper e motor de upgrade inteligente (`init-harness.mjs`, `mcp-setup.mjs`, `lib/git-hooks.mjs`, `lib/skill-sync.mjs`, `lib/upgrade-diff.mjs`, escrita/cópia resiliente contra locks Windows NTFS/OneDrive e entrada CLI symlink/8.3-safe). `bin/lib/git-hooks.mjs` extrai a gestão de hooks Git com suporte a Husky v8/v9 (`.husky/pre-commit` LF sem `exec`), `core.hooksPath` versionados (`.githooks/`), submodules, preservação de `.git/hooks/pre-commit` customizado e commit isolado `--commit` em install/upgrade/retomada (`AEGIS_BOOTSTRAP_COMMIT` escopado aos artefatos de bootstrap, staging apenas de caminhos unstaged `XY[1]` + proteção automática de `scratch/` em `.gitignore`); `init-harness.mjs` suporta monorepos `packages/*` e `apps/*`, prioriza `.agents/` sobre `.agent/` residual removendo `hooks.json` duplicado, e usa `skills/fallback-cache/` instantâneo por padrão (`--refresh-skills` / `--update-cache` para sincronia remota `SHA-40`). Em repositórios alvo, os scripts gerenciados do Aegis residem isolados em **`<agentDir>/scripts/`** (`.agents/scripts/` ou `.agent/scripts/`), com migração automática do diretório legado `scripts/` e limpeza de `RETIRED_SKILLS` e do legado `review-context-signals.mjs` durante `--upgrade`.
  - `templates/` — Artefatos instalados nos repositórios alvo (`AGENTS.template.md`, `rules/`, `scripts/` com a fundação compartilhada `aegis-runtime-core.mjs`, os sensores JS/TS zero-deps `check-architecture-boundaries.mjs` e `check-dead-code.mjs` ativos por padrão sem exigir `--strict-tools`, os submódulos políglotas `blast-radius-polyglot.mjs` e `aegis-diff-mutator.mjs` nas 10 stacks, `goldfish-verifier.mjs` e `finops-ide-adapters.mjs` promovido ao *bundle* core, `scripts-python/`, `docs/`, `configs/`, `github/`, `claude-agents/`, `opencode/`, `kiro/`).
  - `scripts/` — Utilitários do mantenedor (`simulate-efficacy.mjs`, `benchmark-ab.mjs`, `sync-skills.mjs` via `npm run sync:skills` com auditoria e confirmação interativa `[s/N]`, e `dogfood-skills.mjs` via `npm run dogfood:skills`, que hidrata os 15 Hub-Skills em `.agents/skills/` localmente — mantido em `.gitignore` e `.npmignore` — para dogfooding 100% na raiz junto a `AGENTS.md`, `.agents/hooks.json`, `.agents/rules/` e pontes multi-IDE sem inflar o tarball `npx`).
  - `skills/` — **8 *skills* soberanas** (`skills/sovereign/`: `architecture-diagrams`, `clean-code-audit` incluindo `scripts/clean-code-polyglot.mjs` nas 10 stacks e `cleanCodeProfile: "general" | "serverless"`, `dag-slice-orchestrator`, `database-hub`, `egm-goldfish-review`, `engineering-craft`, `skill-studio`, `ux-engineering`) e *cache* offline auditado das **74 *skills* externas** (`skills/fallback-cache/`, `~10,8 MB`, -68,4%), governados por `sources.manifest.json`.
  - `docs/` — Documentação viva e apresentação interativa do próprio projeto Aegis (**nunca copiada** para repositórios de terceiros).
  - `tests/governance/` — Suíte automatizada de testes de governança (`node --test`).

---

## 2. Topologia de Estado Local & Contratos Criptográficos
O Aegis não utiliza banco de dados externo. Todo estado de governança é persistido em arquivos JSON determinísticos fora da árvore versionada (`.git/`, `scratch/` e `os.tmpdir()`):

1. **Carimbo de Portões (`.git/aegis-gate-stamp.json`), Fundação Compartilhada (`aegis-runtime-core.mjs`), Sensores & Mutação em Worktree (`os.tmpdir()`):**
   - Persistido atomicamente via `GateStampStore` e `writeJsonAtomic` (com retry NTFS) em `aegis-runtime-core.mjs`, que também centraliza resolução Git/worktree/`commondir`/submodules CWE-22-safe, parser porcelain NUL `-z` UTF-8 safe e `SafeSubprocessRunner` (`EVAL_CAPABLE_BINS` e `where.exe` multi-linha no Windows).
   - Gravado por `aegis-hook-guard.mjs` (`planValidatedAt` no *Plan-Before-Code Gate* após validação de `implementation_plan.md` conforme os **3 *tiers* proporcionais** — `DOC_OR_CHORE`, `XS_EXPRESS` e `FULL_EGM_DAG`), por `audit-verify.mjs` (`auditVerifyPassedAt` + `verifiedBlobs` + `mcpConfigHashes` com *hashes* SHA-256), por `review.mjs` (`reviewDossierGeneratedAt` + sinais comprimidos de contexto integrados) e por `goldfish-verifier.mjs` (`review.mjs --verify-goldfish --host antigravity|claude|codex|opencode` — que absorveu o antigo `review-context-signals.mjs`, realiza verificação síncrona multi-IDE de sessões reais via `finops-ide-adapters.mjs`, valida `--verdict-file` blindado fora de `scratch/` com SHA-256 e grava `goldfishApprovedAt`).
   - Sensores acoplados ao `audit-verify.mjs`: análise de impacto real nas 10 stacks via `blast-radius-polyglot.mjs` (`>= 5` consumidores → `HIGH`, `IGNORED_DIRS` políglotas, proteção contra ciclos); Clean Code 22 nas 10 stacks via `clean-code-polyglot.mjs` com perfil configurável `cleanCodeProfile: "general" | "serverless"` em `harness.config.json`; validação *in-place*, *Doc-Gardening* 0-token, sensor de diagramas `<!-- aegis-diagram-sources: ... -->` e **Link 404 Guard** (bloqueando links em docs versionados que apontam para alvos gitignored, isentando docs que são eles próprios gitignored) via `living-docs-check.mjs`; sensor reativo Hallmark UI via `hallmark-ui-sensor.mjs`; guarda anti-*test tampering* via `test-integrity-guard.mjs`; auditoria `.mcp.json`/Unicode Bidi via `mcp-config-audit.mjs`; e micro-mutador diferencial (`aegis-diff-mutator.mjs`) nas **10 stacks** + `.tsx`/`.jsx` críticos/domínio (mantendo UI pura como `skipped: true`), executado em **Git worktree reutilizável em `os.tmpdir()`** com junctions para `packages/*/node_modules` e `apps/*/node_modules`, cache `.git/aegis-mutation-cache.json` e `mutationRunner` validado contra `CWE-78`.
   - Em alterações de frontend/UI, `blast-radius.mjs` injeta automaticamente todas as *skills* de `web-frontend.md` + `ux-engineering` (consolidando `vercel-labs/web-interface-guidelines` e módulos UX de `pbakaus/impeccable`).
   - Validado fisicamente pelo `aegis-hook-guard.mjs` tanto no interceptador `PreToolUse` (com blindagem `/templates/` relativizada ao `repoRoot`, guarda de escrita via shell S1/S2/S3 sem falsos positivos, **trava física `aegis:managed`** que protege `AGENTS.md`, `CLAUDE.md`, `.agents/rules/*.md` nativas e `.github/ISSUE_TEMPLATE/*` com `<!-- aegis:managed -->`/`# aegis:managed` em repositórios consumidores redirecionando `/learn` para `.agents/rules/project-*.md` com isenção total no repositório-fonte `aegis-harness`, e **trava física FinOps** que exige `aegis-commit.mjs` quando `docs/FINOPS_HISTORY.md` + `aegis-commit.mjs` existem no repositório) quanto no `.git/hooks/pre-commit` / `.husky/pre-commit`.
2. **Reserva de Planos & Hard Sandbox (`.git/active-plans.json`):**
   - Gerenciado por `plan-collision.mjs` para impedir colisões entre *issues* paralelas, capturar/reverter *snapshots* SHA-256 por fatia DAG (`snapshot-slice` / `verify-slice --revert-unauthorized`) e preservar fatias paralelas da mesma onda já concluídas via `status: 'verified'` ancorado em `headSha`.
3. **Cache de Portões (`.git/aegis-gate-cache.json`) & Telemetria FinOps Multi-IDE (*opt-in* `--with-finops`):**
   - Cache por escopo baseado em `HEAD` + *hashes* de arquivos alterados para acelerar reexecuções limpas.
   - `finops-ide-adapters.mjs` reside no *bundle* core (alimentando tanto a verificação síncrona *Goldfish* multi-IDE quanto o FinOps *opt-in* `--with-finops` para Antigravity, Claude Code, Codex CLI e OpenCode, com isolamento de propriedade de repositório por dominância de raízes `.git` impedindo vazamento cross-repo entre conversas); precificação aberta em `configs/finops-pricing.json` + `finops-pricing-engine.mjs` + `sync-finops-pricing.mjs`, *watermark* em `.git/aegis-finops-pending.json` (`finops-watermark.mjs`), *wrapper* pré-commit `aegis-commit.mjs` (grava `scratch/finops_history.jsonl` + `docs/FINOPS_HISTORY.md` em **1 único commit**, **zero `--amend`**) e *fallback* `.git/hooks/post-commit` JSONL-only + `compare-roi.mjs --render-report`.

---

## 3. Diagrama de Topologia dos 7 Blocos (`Guides` vs. `Sensors`)
<!-- aegis-diagram-sources: bin/, templates/scripts/, skills/sovereign/ -->
```mermaid
flowchart TD
    B1["1. Constituição (Guides)<br/>AGENTS.md (&lt; 6 KB) + .agents/rules/ (&lt; 22 KB)"]
    B2["2. Docs Vivos &amp; Diagramas<br/>PRD, ARCHITECTURE, DIRETRIZES, FINOPS, THREAT_MODEL"]
    B3["3. Skills Soberanas (8)<br/>Goldfish, DAG, Clean Code, Skill Studio, DB Hub, Craft, UX Eng, Diagrams"]
    B4["4. Ecossistema (74 em 15 Hubs)<br/>sources.manifest.json (SHA-40) + fallback-cache (~10,8 MB)"]
    B5["5. Motores Determinísticos (&lt;agentDir&gt;/scripts/)<br/>aegis-runtime-core, blast-radius-polyglot, audit-verify, goldfish-verifier, aegis-commit"]
    B6["6. Estado, Carimbos &amp; Worktree<br/>.git/active-plans.json, aegis-gate-stamp.json, os.tmpdir() worktree + mutation-cache"]
    B7["7. Fiscais de Execução (Runtime Guardrails)<br/>hooks.json / settings.json (direct cmd) + Husky v8/v9 &amp; pre-commit + aegis-hook-guard"]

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
- **Imunidade a `CWE-78` (Command Injection), `CWE-22` (Path Traversal) & `CWE-918` (SSRF):** `aegis-runtime-core.mjs` (`SafeSubprocessRunner`) centraliza a execução segura de subprocessos (`ALLOWED_BINS`, `EVAL_CAPABLE_BINS`, bloqueio de `METACHARS` e *flags* `-e`/`--eval`/`-c`/`-r`, `execFile`/`execFileSync` com `shell: false`, resolução multi-linha via `where.exe` no Windows) e a resolução CWE-22-safe de Git/worktree/`commondir`/submodules; `aegis-hook-guard.mjs` relativiza `/templates/` ao `repoRoot` e aplica guarda de escrita via shell S1/S2/S3 sem falsos positivos; `finops-pricing-engine.mjs` valida `finops.customPricingUrl` exigindo HTTPS e bloqueando IPs privados/loopback/link-local e *Prototype Pollution*.
- **Compatibilidade Multi-OS (Windows/Linux/macOS) & Monorepos:**
  - Resolução segura de diretório de agente (`resolveAgentDirName`): exige `statSync(...).isDirectory()` para evitar falso positivo em filesystems *case-insensitive* (Windows/macOS) quando existe arquivo `.AGENT` na raiz.
  - Persistência atômica `writeJsonAtomic` com retry NTFS, leitura JSON tolerante a UTF-8 BOM (`\uFEFF` do Windows PowerShell 5.1) em `readJsonSafe`/leitores de `harness.config.json` e `package.json`, parser Git porcelain NUL `-z` UTF-8 safe e suporte a monorepos `packages/*` e `apps/*` (`init-harness.mjs`, `audit-verify.mjs`, `aegis-diff-mutator.mjs`).
- **Auto-Imunização de Segurança (*Mantis*), Segurança MCP (`ASI04`), UI/UX & Mutação Isolada:** `audit-verify.mjs` calcula o *hash* determinístico dos arquivos em superfícies sensíveis (`aegis-surface-hash`), **monitorando `.agents/scripts/` e `.agent/scripts/` (isentados de `SURFACE_IGNORED_DIRS`)** e mantendo `workspace/kb/THREAT_MODEL.md` nativo do Mantis; valida vacinas reais por `TM-*`, bloqueia *Test Tampering* (`.skip`/`.only` e esvaziamento de asserções), audita `.mcp.json` e regras contra caracteres Unicode Bidi/Stealth e pacotes não fixados, executa *Doc-Gardening* 0-token + detecção de diagramas desatualizados (`<!-- aegis-diagram-sources: ... -->`) + **Link 404 Guard** contra links para arquivos gitignored, roda o sensor reativo `hallmark-ui-sensor.mjs` em superfícies UI e executa mutação diferencial nas 10 stacks + `.tsx`/`.jsx` críticos/domínio em worktree isolado (`os.tmpdir()`, `Buffer` `CRLF`-safe, junctions `packages/*/node_modules` e `apps/*/node_modules`, `.git/aegis-mutation-cache.json`).
- **Orçamento de Contexto & *Progressive Disclosure*:** `checkRuleFilesBudget` impõe teto `< 22 KB` sobre regras ativas e `bin/lib/skill-sync.mjs` (`consolidateSkillHubs`) comprime **82 *skills* em 15 hubs idempotentes (-81,7% na superfície de descoberta raiz)**.
