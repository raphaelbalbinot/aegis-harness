KB_SNAPSHOT: UNPINNED
<!-- aegis-surface-hash: 17dd1b9ddbff427e -->
# 🛡️ Modelo de Ameaças Vivo (Living Threat Model) — Aegis Harness

- **Projeto:** `aegis-harness`
- **Linguagem Base:** `javascript` (Node.js >= 20 ESM)
- **Stack Detectada:** `Node.js ESM + Python AST Analyzers`

## Deployment Intent
Intent: PRODUCTION

## Fronteiras de Confiança (Trust Boundaries)
- **TB-01 (Agente LLM -> Repositório Git & Hooks):** Agentes probabilísticos tentando burlar portões (`--no-verify`, `git commit -a`, edição fora da fatia DAG ou autoaprovação sem auditor a frio).
- **TB-02 (Motor Determinístico -> Subprocessos do SO):** Execução de comandos de portões em `harness.config.json` sem interpolação de *shell* (`CWE-78`).
- **TB-03 (Instalador -> Cadeia de Suprimentos de Skills *Upstream*):** Sincronização de 74 *skills* externas (`sources.manifest.json`) com fixação `SHA-40`, *fallback* offline compacto (`~10,8 MB`) e auditoria via `skill-studio`.
- **TB-04 (Constituição & Regras -> Janela de Contexto):** Proteção contra *Context Rot* e *Prompt Injection* indireto em `.agents/rules/` (`< 22 KB`).

## Atores de Ameaça (Threat Actors)
- **TA-01:** Agente autônomo em sessão longa sofrendo *Context Rot*, *self-review bias* ou agência excessiva (`OWASP ASI02 / ASI08`).
- **TA-02:** Dependência ou *skill* *upstream* comprometida tentando injetar instruções maliciosas, persistência oculta ou chamadas de rede não autorizadas (`OWASP ASI04`).
- **TA-03:** Comando malformado ou entrada não confiável em `harness.config.json` / argumentos CLI tentando injeção de comandos no *host* (`CWE-78`).

## Ativos de Alto Risco (Risk Tiers)
- **`CRITICAL`:** `templates/scripts/aegis-runtime-core.mjs`, `templates/scripts/aegis-modules.mjs`, `templates/scripts/aegis-doctor.mjs`, `templates/scripts/aegis-hook-guard.mjs`, `templates/scripts/audit-verify.mjs`, `templates/scripts/aegis-gate-runner.mjs`, `templates/scripts/review.mjs`, `templates/scripts/goldfish-verifier.mjs`, `templates/scripts/plan-collision.mjs`, `templates/scripts/plan-review-dossier.mjs`, `templates/scripts/aegis-diff-mutator.mjs`, `bin/init-harness.mjs`, `bin/lib/git-hooks.mjs`, `bin/lib/skill-sync.mjs`, `<agentDir>/scripts/` e `sources.manifest.json`.
- **`STANDARD`:** `templates/AGENTS.template.md`, `templates/rules/*.md`, `skills/sovereign/*` e `templates/scripts/compare-roi.mjs`.
- **`LOW_CRITICALITY`:** `docs/presentation/*`, `README*.md` e *fixtures* de teste.

## Controles de Segurança & Mitigações (Mantis Living Threat Model)

> **Auto-Imunização Mantis (`Threat-to-Vaccine`):** Controles base `TM-CORE-01..05` usam motores `builtin:*`. Toda nova ameaça (`TM-*`) vincula-se fisicamente a um teste real em `tests/governance/` validado por `audit-verify.mjs`.

| ID | Risco / CWE | Impacto | Controle Mitigador Obrigatório | Vacina Automática (Guardrail / Teste) |
| :--- | :--- | :--- | :--- | :--- |
| TM-CORE-01 | CWE-284 / OWASP ASI02: Agência Excessiva e Burla de Portões | Crítico | Interceptação física `PreToolUse` + `.git/hooks/pre-commit` exigindo carimbos criptográficos. | `builtin:aegis-hook-guard` |
| TM-CORE-02 | CWE-78 / CWE-88: Injeção de Comandos em Subprocessos | Crítico | Execução estrita via `spawn`/`execFile`/`execFileSync` sem *shell* (`aegis-gate-runner.mjs` / `audit-verify.mjs`), lista branca `ALLOWED_BINS` e encerramento seguro de árvore de processos no watchdog. | `builtin:audit-verify` |
| TM-CORE-03 | CWE-22: Path Traversal e Edição Fora de Escopo | Crítico | *Hard Sandbox* SHA-256 por fatia DAG e canonicalização de caminhos. | `builtin:aegis-hook-guard` |
| TM-CORE-04 | CWE-74 / OWASP ASI01: Prompt Injection e *Context Bloat* | Alto | Teto constitucional `< 22 KB` e auditoria em duas linhas (`skill-studio`). | `builtin:scan-clean-code` |
| TM-CORE-05 | CWE-400 / OWASP LLM10: Consumo Irrestrito de Recursos/API | Alto | Portões determinísticos locais (0 *tokens*) e telemetria FinOps recursiva. | `builtin:ast-grep` |
| TM-01 | OWASP ASI08 / GF-01: *Spec & Blob Drift* e Teatro de 2º Goldfish | Crítico | Validação de *blobs* SHA-256 e *transcript* real em `review.mjs --verify-goldfish`. | `tests/governance/aegis-hook-guard.test.mjs` |
| TM-02 | CWE-78 / Mantis F-01: Injeção de *Shell* e `eval` Inline em Portões | Crítico | Bloqueio de metacaracteres, `-e`/`--eval`/`-c` e executáveis fora de `ALLOWED_BINS`. | `tests/governance/review-multiplatform.test.mjs` |
| TM-03 | OWASP ASI04: Porta Nova sem Revisão e Vacina Textual Falsa | Alto | Validação de `aegis-surface-hash` e exigência de artefato real com asserção por `TM-*`. | `tests/governance/threat-surface-vaccine.test.mjs` |
| TM-04 | OWASP ASI01/ASI04 & CWE-918: Tool Poisoning/Unicode Stealth em MCP, SSRF e Test Tampering | Crítico | Auditoria determinística de `.mcp.json`/Unicode Bidi (`mcp-config-audit`), guarda anti-*test tampering* e validação HTTPS anti-SSRF. | `tests/governance/deterministic-sensors.test.mjs` |
| TM-05 | CWE-22 / CWE-78 / OWASP ASI02: Path Traversal em Submodules, Bypass `/templates/`, Escrita via Shell (S1/S2/S3) e Bypass de Veredito em `scratch/` | Crítico | Resolução CWE-22-safe de Git/worktree/submodules (`aegis-runtime-core.mjs`), blindagem `/templates/` relativizada ao `repoRoot` + guarda de escrita via shell S1/S2/S3 (`aegis-hook-guard.mjs`) e verificação síncrona multi-IDE com `--verdict-file` fora de `scratch/` ancorado em SHA-256 (`goldfish-verifier.mjs`). | `tests/governance/aegis-hook-guard.test.mjs` |
| TM-06 | CWE-78 / CWE-94 / OWASP ASI02 & ASI04: Bypass de `eval`/Escrita via PowerShell (`-Command`/`-EncodedCommand`/`New-Item`), `deno eval` / `bun -e` e Adulteração Silenciosa de Superfície | Crítico | Bloqueio determinístico de flags de avaliação/escrita em PowerShell, Deno e Bun (`aegis-runtime-core.mjs` / `aegis-hook-guard.mjs`) e monitoramento de integridade `aegis-surface-hash` sobre `bin/`, `templates/scripts/`, `.opencode/plugins/`, `.husky/`, `.githooks/` e `.mcp.json` (excluindo `fallback-cache`). | `tests/governance/threat-surface-vaccine.test.mjs` |
| TM-07 | CWE-22 / OWASP ASI02: Mascaramento Case-Insensitive de Arquivos Existentes e Path Traversal via `--new` no `blast-radius.mjs` | Crítico | Avaliação virtual de arquivos novos planejados (`--new` / `plannedNewFile: true`) com anti-mascaramento case-insensitive em grafo/`HEAD`/disco (Windows/macOS/Linux), proibição de `.git/`, segmentos NTFS e escape por symlink (`validateSafeRepoRelativePath`) com falha fail-closed sem gravação de carimbo. | `tests/governance/blast-radius-tier.test.mjs` |
| TM-08 | CWE-78 / CWE-284 / OWASP ASI02: Abuso de Modo Observação (`enforcement: "warn"`) para Bypass de Guardrails, Injeção CWE-78 ou Falsificação de Carimbos | Crítico | Resolução fail-closed (`resolveEnforcementMode` → `"enforce"` em valores inválidos), manutenção de bloqueios absolutos (`F-07` guardrails/`harness.config.json`, `aegis:managed`, `ENV_BYPASS_CMD_RE`, `--no-verify`/`-a` sem short-circuit em comandos compostos e `CWE-78` em `audit-verify.mjs`) e proibição de gravar `planValidatedAt`/`auditVerifyPassedAt` quando há desvios em modo `warn`. | `tests/governance/dx-warn-and-doctor.test.mjs` |
| TM-09 | CWE-494 / OWASP ASI04: Supply-Chain Poisoning em CI/CD, Vazamento de Artefatos Privados/Caminhos Pessoais no Tarball npm e Falha Silenciosa em Pipelines Corporativos | Alto | Fixação estrita por `SHA-40` em `.github/workflows/{ci,publish-npm,sync-finops-pricing}.yml`, matriz multi-OS (`ubuntu-latest` + `windows-latest`), allowlist `files` no `package.json` validada via `npm pack --dry-run --json`, publicação com `--provenance` (`id-token: write`) + gatilho único `release: [published]`, e `templates/gitlab/.gitlab-ci.yml` fail-closed com `image: node:22` (sem scripts remotos pipe-to-shell). | `tests/governance/ci-gitlab-and-npm-release.test.mjs` |
| TM-10 | CWE-284 / OWASP ASI02: Auto-Burla via Hotfix Emergencial, Modo Observação (`warn`) Temporário ou Forja de JSONL para Degradação de Schema da IDE | Alto | Proteção de `.git/aegis-{hotfix-token,warn-override,onboarding}.json`, `aegis-overrides.mjs` e `aegis-commit.mjs` em `PROTECTED_GUARDRAIL_SUFFIXES`; hotfix de uso único (`renameSync`→`unlinkSync` pós-commit), ancorado em `HEAD` (proibido em `UNBORN`), TTL 15 min, sanitização `[\r\n]`, bloqueio explícito de guardrails `F-07`/`aegis:managed` tanto no `--pre-commit` quanto *in-process* em `runAegisCommit` (`findBlockedHotfixFile` com canonicalização e inspeção de arquivos pré-staged no índice Git, independente de `.git/hooks/pre-commit`), trailer `Aegis-Hotfix-Bypass:` + `scratch/aegis-audit-trail.jsonl` + issue de pós-auditoria; `warn` temporário com `expiresAt <= 90d` e bloqueio em `AEGIS_SUBAGENT`/`AEGIS_NON_INTERACTIVE` (risco residual da Opção A via chat mitigado por auditoria visível e `operational-modes.md` bloqueando `/goal`); degradação de schema exigindo `>= 2` objetos JSON válidos sem `flash/mini/REPROVADO` + `--verdict-file` SHA-256 fora de `scratch/` e opção `goldfish.strictSchema: true`. | `tests/governance/overrides-and-onboarding.test.mjs` |
| TM-11 | CWE-22 / CWE-73 / CWE-200: Escape de `scratch/` via `--out`/Symlink ou Exfiltração de Segredos via `--plan`/Alvos no Dossiê do 1º Goldfish (`plan-review-dossier.mjs`) | Alto | Restrição estrita de `--out` a `<repoRoot>/scratch/*.md` com rejeição de *symlinks*/*dangling symlinks* via `lstatSync` e ancestral `realpathSync.native` dentro de `scratch/`, gravação atômica `.tmp` + `renameSync` com `try/finally`, restrição de `--plan` a `.md`/`.markdown` em raízes confiáveis e redação pós-`realpath` de arquivos sensíveis/binários/`.git/` com validação fail-closed pré-carimbo. | `tests/governance/finops-latency-opt.test.mjs` |
