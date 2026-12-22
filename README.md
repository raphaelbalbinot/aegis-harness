<div align="center">

# 🛡️ Aegis Harness

**Deterministic guardrails, cold adversarial reviews, and polyglot skills that turn AI coding agents into auditable senior engineers.**

[![Version](https://img.shields.io/badge/Version-v2.4.0-informational)](#quick-start-30-seconds)
[![Node >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](#quick-start-30-seconds)
[![Multi-Agent](https://img.shields.io/badge/Agents-4%20Tier%201%20Hosts-orange)](#works-with-your-ai-agent--stack)
[![Skills](https://img.shields.io/badge/Agent%20Skills-82%20in%2015%20Hubs-blue)](#under-the-hood-7-blocks-in-your-repo)
[![Tests](https://img.shields.io/badge/Governance%20Tests-35%20suites%20%C2%B7%20272%20passing-brightgreen)](#verify-it-yourself-zero-api-cost)
[![Dogfooding](https://img.shields.io/badge/Dogfooding-Self--governed%20by%20Aegis-success)](#verify-it-yourself-zero-api-cost)

[Quick Start](#-quick-start-30-seconds) · [How It Works](#-how-it-works-the-6-stage-cycle) · [Under the Hood](#-under-the-hood-7-blocks-in-your-repo) · [Verify It Yourself](#-verify-it-yourself-zero-api-cost) · [Interactive Slides](#-interactive-presentation) · [🇧🇷 Português](README.pt-BR.md)

</div>

---

> *"A frontier LLM is a high-output probabilistic engine with no native brakes. An **Engineering Harness** does not throttle the model — it channels 100% of that raw power inside deterministic rails where hallucinations, regressions, and technical debt are physically blocked."*
> — Inspired by **Addy Osmani** (*AI-Assisted Engineering*) & **Anthropic Engineering** (*Building Effective Agents*)

## Why Aegis?

Passive `.cursorrules` and prompt packs feel fast on **Day 1** and collapse by **Day 7**: agents forget instructions in long sessions, approve their own bugs (*self-review bias*), edit files outside scope, and commit untested code.

**Aegis Harness v2.4.0** is not a prompt pack and not an app-level agent SDK. It is a **repository-native Engineering Harness** built on a deep shared runtime (`aegis-runtime-core.mjs`), deep 10-stack polyglot analysis, physical `PreToolUse` & Husky v8/v9 hooks, monorepo (`packages/*`/`apps/*`) support, multi-OS CI (`ubuntu-latest` + `windows-latest`) & corporate GitLab CI templates, cryptographic file sandboxes, proportional 3-tier ceremony, synchronous multi-IDE cold auditors, and daily security self-immunization.

| Category | What It Does | Real-World Limit / Role |
| :--- | :--- | :--- |
| **Prompt / Rules Pack** (`.md` files) | Suggests best practices via passive text. | Silently truncated (`> 24 KB`), forgotten in long chats, no physical enforcement, *self-review bias*. |
| **Agent Framework** (LangChain, CrewAI) | Builds AI features/chatbots inside your product. | Does not govern your repository's engineering lifecycle, diffs, AST, or commits. |
| **Aegis Engineering Harness** | **Constitution (`< 22 KB`) + 82 Skills in 15 Hubs + `PreToolUse` Hooks + Proportional Cold Auditor + SHA-256 Sandbox + Mandatory Mantis + Opt-in Sensors.** | Physically blocks unapproved plans, out-of-scope edits, unverified security surfaces, and unstamped commits across **4 Tier 1 AI hosts**. |

### 📄 Spec-Driven Development (SDD) Without Legacy Hallucinations & Context Bloat

In traditional SDD, every delivery adds a new spec folder inside the repository. Over time, dozens of historical specs inflate the context window (*Context Bloat*) and prevent the AI from distinguishing **current state** from **history** — for instance, after migrating from MariaDB to PostgreSQL, a later feature reads an old spec and generates MariaDB code again.

Aegis solves the core failure modes of SDD by splitting the workflow into **two layers** plus deterministic guardrails:

| Traditional SDD Failure Mode | How Aegis Solves It |
| :--- | :--- |
| **Historical spec accumulation & legacy drift** | **1. Demand History in Issues/Tasks** *(GitHub Issues / GitLab Tasks)*: stays outside permanent repo context; AI reads only the active issue and logs the plan there.<br>**2. Living Source of Truth *in-place* in `docs/`** *(4 files)*: **`PRD.md`** (*what & why*), **`ARCHITECTURE.md`** (*how*, with 0-token `<!-- aegis-diagram-sources: ... -->` staleness checks), **`DIRETRIZES_DOMINIO.md`** (*domain rules*) and **`FINOPS_HISTORY.md`** (*opt-in `--with-finops` ROI ledger*) + architectural drift signal in the 2nd *Goldfish*. |
| ***Context Bloat* & attention dilution** | `< 6 KB` root constitution, `< 22 KB` cap on `.agents/rules/`, **82 skills compressed into 15 hubs** (-81.7% discovery surface, `~10.8 MB` compact offline cache), and 1 fresh `self` subagent per issue. |
| ***Waterfall* overhead on small tasks** | **3 real proportional tiers via `blast-radius`**: **`DOC_OR_CHORE`** (docs/rules only → `audit-verify` only, no Goldfish), **`XS_EXPRESS`** (`≤ 3` prod files, `LOW` risk, no security surface, 1 axis → universal Gherkin + TDD + `audit-verify` + 2nd Goldfish, skipping 1st Goldfish & 2-step semaphore), and **`FULL_EGM_DAG`** (full Dual Goldfish + 1:1 BDD + DAG). |
| ***Silent Pass* & brownfield paralysis** | **Memoryless *Goldfish* Auditors** + 12 deterministic gates, incremental per-module living docs, and brownfield baseline/ratchet support. |

---

## ⚡ Quick Start (30 Seconds)

**Prerequisites:** `Node.js >= 20` + `Git` *(unified Node.js engine installed cleanly inside `<agentDir>/scripts/` — `.agents/scripts/` or `.agent/scripts/` — for all 10 supported target languages; in Python/polyglot repos, Aegis also installs 2 native Python AST analyzers for architecture boundaries and dead code).*

### Run directly via `npx` (versioned npm package — no clone needed)
```bash
# Inside your project folder (run `git init` first on a brand-new repo; add `--commit` on a clean tree to create an isolated bootstrap commit; optional opt-in modules: `--with-finops`, `--with-mutation`, `--with-living-docs`, `--with-gitlab-ci`):
npx -y aegis-engineering-harness@latest --target . --agent all --commit

# Or pin an immutable release version:
npx -y aegis-engineering-harness@2.4.0 --target . --agent all --commit

# Upgrade the engine and skills later with an automatic isolated commit (auto-migrates legacy `scripts/` -> `<agentDir>/scripts/`, cleans retired skills, and preserves your docs and config):
npx -y aegis-engineering-harness@latest --target . --upgrade --commit
```

### Or clone once locally
```bash
git clone https://github.com/raphaelbalbinot/aegis-harness.git ~/aegis-harness

node ~/aegis-harness/bin/init-harness.mjs --target ../my-project --agent all
```

> **Non-destructive by default:** the installer scaffolds your living documentation (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`, and `workspace/kb/THREAT_MODEL.md`) without overwriting anything you already have, and isolates Aegis-managed scripts under `<agentDir>/scripts/`.

---

## 🔄 How It Works: The 6-Stage Cycle

Every task flows through a closed loop with deterministic gates and feedback loops — clear for non-specialists, rigorous for senior engineers.

```mermaid
flowchart TD
    S1["01. Ideation<br/>interview-me (95%+)<br/>conditional idea-refine"] --> S2["02. Planning<br/>blast-radius (3 Tiers) · Gherkin<br/>1st Goldfish (FULL_EGM_DAG)"]
    S2 -->|"Confidence < 95% or<br/>Requires human decision"| S1
    S2 -->|"Human Proceed"| S3["03. Sliced Build<br/>DAG Waves · TDD<br/>SHA-256 Sandbox"]
    S3 --> S4["04. Automated Gates<br/>12 Gates · 22 Clean Code<br/>Mantis · UI Sensor · Worktree Mutator"]
    S4 -->|"Any gate fails"| S3
    S4 --> S5["05. Cold Audit<br/>review.mjs + 2nd Goldfish<br/>Zero chat history"]
    S5 -->|"Rejected"| S3
    S5 -->|"Approved + Stamp"| S6["06. Commit Cycle<br/>Human order · Hook check<br/>aegis-commit (opt-in FinOps) · Release"]
```

- **01. Ideation (`DEFINE`):** Zero premature code while debating requirements. Runs `interview-me` until `≥ 95%` clarity, triggers `idea-refine` conditionally (new product/UX features or explicit exploration — off for bugfixes/refactors), and updates living docs.
- **02. Implementation Planning (`PLAN`):** Enforces **1 Issue = 1 Cycle** (never batch multiple epic issues into one commit). Runs `blast-radius` + `blast-radius-polyglot.mjs` (zero-deps dependency/symbol/test graph across all **10 stacks**, `>= 5` consumers → `HIGH`, cycle protection, plus `--new` / `plannedNewFile: true` virtual evaluation for planned new files with case-insensitive anti-masking and fail-closed `CWE-22` guard that registers `evaluatedFiles` for `--pre-commit`) across **3 real proportional tiers** — **`DOC_OR_CHORE`**, **`XS_EXPRESS`**, or **`FULL_EGM_DAG`**. Automatically injects `mantis-advise` on security surfaces and all `web-frontend.md` skills + **`ux-engineering`** on frontend/UI changes, locks files (`plan-collision` in `.git/active-plans.json`), requires `Confidence Gate ≥ 95%`, and blocks submission on any `❓ Requer decisão humana`.
- **03. Isolated Sliced Build (`BUILD`):** Breaks approved plans into disjoint parallel DAG waves guarded by a **SHA-256 whitelist sandbox** (`snapshot-slice` / `verify-slice --revert-unauthorized`, preserving parallel slices in the same wave via `status: 'verified'` anchored on `headSha`). Follows `Red → Green → Refactor` TDD with abstract model profiles (`fast`, `default`, `reasoning`) and automatic **Retry Escalation** after 2 failures.
- **04. Deterministic Validation (`VERIFY`):** `<agentDir>/scripts/audit-verify.mjs` + `audit-sensors.mjs` + `aegis-gate-runner.mjs` (backed by `aegis-runtime-core.mjs` & `aegis-modules.mjs` — `SafeSubprocessRunner` shell-free `CWE-78`-safe, `writeJsonAtomic` NTFS-retry, NUL `-z` UTF-8 porcelain parser, monorepo `packages/*`/`apps/*` support) runs in **Fail-Fast Waves** (**Wave 0** in-process sensors `< 1s` → **Wave 1** fast static gates in parallel → **Wave 2** heavy test suites serialized exclusively, with `--serial` / `"parallelGates": false` supported), streaming `spawn` with an **Activity Heartbeat Watchdog** (`IDLE_TIMEOUT` `120s` / `HARD_TIMEOUT` `900s` per-gate configurable, Multi-OS process-tree cleanup) and historical median `[WARN]` regression tracking in `.git/aegis-gate-cache.json`. **Polyglot Clarity (Layer 0 vs. Layer 1):** zero-deps regex analyzers (`check-architecture-boundaries.mjs`, `check-dead-code.mjs`, `clean-code-polyglot.mjs`, `blast-radius-polyglot.mjs`) act as **Layer 0 (fast lexical fallback)** and automatically promote to **Layer 1 (real AST / native tools)** via `npx ast-grep scan`, `npx knip`, `npx depcruise`, or Python AST analyzers whenever present. Always enforces the **Mandatory Core + Mantis** (lockfile, boundaries, dead code, typecheck/tests, 22 Clean Code rules `CRAP < 10`, **Mantis Auto-Immunization** `aegis-surface-hash` + `TM-*` vaccines, anti-*Test Tampering* & anti-*mock-faking*/tautology guard, **Prescriptive Living Lessons** `aegis-lessons.mjs` / `docs/LESSONS.md`, `.mcp.json`/Unicode Bidi `ASI04`, and **UI Design Sensor** `ui-design-sensor.mjs`), plus **opt-in modules** (`harness.config.json` `modules` or `--with-*`): **Runtime Health Probes** (`runtime-health-probe.mjs` via `healthProbes` in `harness.config.json`, loopback-only Anti-SSRF `CWE-918` / `CWE-78`, skipped in `0 ms` when unset), **Living Docs & Link 404 Guard** (`--with-living-docs`) and **10-stack isolated worktree differential mutation** (`--with-mutation`). Any failure loops back to Stage 03.
- **05. Cold Audit (`REVIEW`):** The author never approves their own production diff (`XS_EXPRESS` and `FULL_EGM_DAG`). `review.mjs` builds a clean dossier (Gherkin clauses + `BDD-ID` test matrix, diff + compressed signature index on large PRs, `TM-*` threats & vaccines, `80%–99%` mutation survivors, AST/CRAP telemetry, deterministic **`ORPHAN_PRODUCTION_EXPORT`** test-only detector, and mandatory **UI Smoke** check when UI files change) for the **2nd Cold Goldfish** (`reasoning` profile). `goldfish-verifier.mjs` (`review.mjs --verify-goldfish --host antigravity|claude|codex|opencode`) performs **synchronous multi-IDE real-session verification** via `finops-ide-adapters.mjs` (promoted to core bundle), validates `--verdict-file` outside `scratch/` with SHA-256, blocks fast-tier reviewers, preserves `verifiedBlobs`, and mints **`goldfishApprovedAt`** in `.git/aegis-gate-stamp.json`.
- **06. Commit Cycle (`SHIP`):** Zero proactive commits on standalone issues. When authorized (or per-issue inside an authorized epic queue via `.agents/rules/issue-workflow.md`), `aegis-hook-guard` (integrated with `.git/hooks/pre-commit` and Husky v8/v9 `.husky/pre-commit` via `bin/lib/git-hooks.mjs`, with `/templates/` relativized to `repoRoot` and shell-write guard S1/S2/S3) verifies cryptographic blobs and `goldfishApprovedAt`, enforces surgical staging (no `git add .` / `git commit -a` / `--no-verify`), and in `--with-finops` repos **`aegis-commit.mjs`** records JSONL + `docs/FINOPS_HISTORY.md` in **1 single commit (zero `--amend`)** with a `post-commit` JSONL-only fallback + `compare-roi.mjs --render-report`. Releases the lock, auto-closes the GitHub/GitLab issue, and advances via **Orchestrator Mode** (**1 fresh `self` subagent per issue**).

---

## 🧪 Verify It Yourself (Zero API Cost)

You don't have to take our word for it. Run the deterministic adversarial simulator right now — **0 API keys, 0 LLM cost, 9 real attacks physically blocked**:

```bash
node scripts/simulate-efficacy.mjs
```

```text
🛡️  AEGIS HARNESS v2.4 — SCORECARD DE EFICÁCIA (SIMULAÇÃO DETERMINÍSTICA)
✅ 1. Proporcionalidade XS_EXPRESS (Gherkin + 2º Goldfish sem 1º Goldfish)
✅ 2. Spec & Blob Drift — Anti-Burla Criptográfico no Commit (GF-01)
✅ 3. Superfície de Segurança — FULL_EGM_DAG + mantis-advise + 1º Goldfish (GF-01)
✅ 4. Bloqueio Multi-IDE de `git commit -a` e `--no-verify` (F-06)
✅ 5. Proteção Contra Context Bloat (> 22 KB nas Rules)
✅ 6. Consolidação Hub-Skill Idempotente (0 Perdas, Menos Ruído)
✅ 7. Auto-Imunização Mantis — Alarme de Porta Nova & Vacina Permanente
✅ 8. Plan-Before-Code Gate — Bloqueio de Código Sem Plano Validado
✅ 9. Tríade Viva In-Place — Bloqueio Anti-Tripona em docs/
📊 Resultado: 9/9 cenários adversariais mitigados
```

Also included:
- **Governance Test Suite (28 files, 35 suites, 272 tests):** `npm test`
- **Audited Upstream Skill Sync (with interactive security gate):** `npm run sync:skills`
- **Live LLM A/B Benchmark (Without Aegis vs. With Aegis v2):** `GEMINI_API_KEY="<YOUR_KEY>" node scripts/benchmark-ab.mjs`
- **Empirical Multi-Sprint A/B Benchmark with Controlled Amnesia (`benchmarks/multi-sprint-ab/`):** 3 isolated sprints (6 clean sessions, `Gemini 4 Neon Low`) comparing `Vanilla` (+ real drift remediation) vs. `Aegis` — `5/5` hidden oracle, `0` Clean Code deviations (vs. `12` in Vanilla / `1` residual `[R6]` even after remediation), `4` living SDD docs (`docs/`), and `\$2.77` (`23m36s`) vs. `\$1.57` (`11m36s`) Vanilla + Remediation (~`\$0.40`/sprint extra API cost) — see [`benchmarks/multi-sprint-ab/RESULTS.md`](benchmarks/multi-sprint-ab/RESULTS.md)

---

## 🧱 Under the Hood: 7 Blocks in Your Repo

No external server, no SaaS lock-in, no black box — just versioned files and lightweight local scripts that enforce each other:

```mermaid
flowchart TD
    B1["1. Constitution<br/>AGENTS.md (< 6 KB) + .agents/rules/ (< 22 KB, on-demand)"] -->|"reads & updates"| B2["2. Living Docs & Diagrams<br/>PRD, Architecture, FinOps, Threat Model"]
    B1 -->|"triggers"| B3["3. Sovereign Skills (8)<br/>Goldfish, DAG, Clean Code, Skill Studio, DB Hub, Craft, UX Eng, Diagrams"]
    B1 -->|"triggers on demand"| B4["4. Ecosystem Skills (74 in 15 Hubs)<br/>Osmani, Mantis, Gemini Frontend Design, Vercel/Impeccable, DemoLab, DB/ORM & Anthropic"]

    B2 & B3 & B4 -->|"drive & feed"| B5["5. Deterministic Engines (&lt;agentDir&gt;/scripts/)<br/>aegis-runtime-core, blast-radius-polyglot, audit-verify, goldfish-verifier, aegis-commit"]
    B5 -->|"writes proofs & hashes"| B6["6. State, Stamps & Worktree<br/>.git/active-plans.json, gate-stamp, os.tmpdir() worktree + mutation-cache"]
    B6 -->|"verified by"| B7["7. Execution Guards<br/>hooks.json + Husky v8/v9 & pre-commit + aegis-hook-guard"]
    B1 -.->|"defines physical locks"| B7
```

### 📊 Empirical A/B ROI: Normal Flow vs. Aegis Flow (`docs/FINOPS_HISTORY.md`)

Measured across isolated worktrees using `scripts/compare-roi.mjs` (recursive `transcript.jsonl` telemetry across parent + child subagents) and an identical blind External Judge (automated tests + Clean Code 22-rule gate):

| Scenario | Deviations (Normal Pure / +LLM Review) | Test Coverage | Machine Time (vs. Pure / +LLM Review) | API Cost (vs. Pure / +LLM Review) |
| :--- | :---: | :---: | :---: | :---: |
| **Independent Issues (`v2`, 100% Neon)** | **`0%` vs `23.1%` / `9.0%`** | **`+6.3%`** | `+88.9%` / **`+8.1%`** | `+138.8%` / **`+33.1%`** |
| **Chained Epic (`v2`, 100% Neon)** | **`0%` vs `14.1%` / `7.7%`** | **`+38.5%` / `+28.6%`** | `+170.6%` / `+109.9%` | `+258.5%` / `+158.4%` |
| **6-Module Feature (`v3`, DAG `flash`+Neon vs. Neon)** | **`0%` vs `34.6%` / `26.9%`** | **`+189.7%` / `+154.5%`** | `+478.8%` / `+237.1%` | `+320.1%` / `+115.5%` |
| **DAG Calibration `v4` (`flash` declarative vs. Neon 1:1)** | **`0%` both** | `8 vs 7` (`V4-A`) / `73 vs 24` (`V4-C`) | `+149.5%` (`V4-A`) / `+276%` (`V4-C`) | **`-36.9%` to `-41.3%`** *(declarative/≤4 files)* / `+135.2%` *(10-mod DAG vs. Single Session)* |

*(Opt-in multi-IDE FinOps via `--with-finops`: adapters for Antigravity, Claude Code, Codex CLI, and OpenCode in `finops-ide-adapters.mjs` — also used in the core bundle for synchronous multi-IDE Goldfish verification — open multi-provider/self-hosted pricing catalog in `configs/finops-pricing.json`, single-commit pre-commit wrapper `aegis-commit.mjs` with zero `--amend`, and `post-commit` JSONL-only fallback + `compare-roi.mjs --render-report`. Ledger template in [`templates/docs/FINOPS_HISTORY.template.md`](./templates/docs/FINOPS_HISTORY.template.md) and Slides 14–15 of the interactive deck.)*

---

## 🤝 Works With Your AI Agent & Stack

Powered by **Section 0 (Universal Multi-Agent Routing)** in `AGENTS.md`, `aegis-runtime-core.mjs`, and **2-layer 10-stack polyglot analyzers** (**Layer 0:** fast zero-deps regex fallback in `blast-radius-polyglot.mjs`, `clean-code-polyglot.mjs`, `check-architecture-boundaries.mjs`, `check-dead-code.mjs`; **Layer 1:** automatic promotion to real AST via `ast-grep`, `knip`, `dependency-cruiser`, and 2 conditional Python AST analyzers), Aegis provides full official Tier 1 support for **4 coding agents**, **Husky v8/v9**, **monorepos (`packages/*`/`apps/*`)**, and **10 languages** (`TypeScript/JS`, `Python`, `PHP`, `Go`, `Rust`, `Java`, `Kotlin`, `C#/.NET`, `Flutter/Dart`, `Swift`) with **additive stack auto-sync**:

| Official Tier 1 Host | Install Flag | Constitution & Guardrail Integration |
| :--- | :--- | :--- |
| **Google Antigravity / Gemini CLI** | `--agent antigravity` | `AGENTS.md` + `.agents/rules/` + `.agents/scripts/` + native `PreToolUse` hook (`.agents/hooks.json`) + `invoke_subagent`. |
| **Anthropic Claude Code** | `--agent claude` | `CLAUDE.md` (`@AGENTS.md`) + `PreToolUse` hook (`.claude/settings.json`) + `.claude/agents/`. |
| **OpenAI Codex CLI & Web** | `--agent codex` | `AGENTS.md` + `codex exec --sandbox read-only` (Goldfish) + `--full-auto` (DAG slices). |
| **OpenCode (CLI / TUI)** | `--agent opencode` | `AGENTS.md` + native `.opencode/plugins/aegis-hook-guard.mjs` (`tool.execute.before`) + subagents. |

---

## 📚 Deep-Dive Reference

<details>
<summary><strong>1. Catalog of 82 Agent Skills in 15 Idempotent Hubs (Upstream + ~10.8 MB Offline Fallback)</strong></summary>

- **Engineering (26 skills — `addyosmani/agent-skills` → Hub `using-agent-skills`):** `interview-me`, `idea-refine`, `doubt-driven-development`, `spec-driven-development`, `test-driven-development`, `code-review-and-quality`, `accessibility-engineering`, `security-and-hardening`, etc.
- **Web Quality (6 skills — `addyosmani/web-quality-skills` → Hub `web-quality-audit`):** `accessibility`, `core-web-vitals`, `performance`, `seo`, `best-practices`.
- **Modern Web (1 skill — `GoogleChrome/modern-web-guidance`):** `modern-web-guidance`.
- **Defensive Security (19 skills — `google/mantis` → Hubs `mantis-meta-agent` + `mantis-advise`):** 15-stage pipeline + Shift-Left advisory.
- **Design Engineering (1 skill — built-in):** `gemini-frontend-design` (paired with always-on deterministic `ui-design-sensor.mjs` in `audit-verify.mjs`).
- **Multi-Agent Research (1 skill — `google-gemini/demolab`):** `deep-research` (parallel subagent research with primary-source verification and cited synthesis).
- **Aegis Sovereign Core (8 skills — `skills/sovereign/`):**
  - `egm-goldfish-review` (proportional 3-tier cold audit),
  - `dag-slice-orchestrator` (DAG waves + SHA-256 Hard Sandbox + abstract model profiles),
  - `clean-code-audit` (22 rules + `CRAP < 10`),
  - `skill-studio` (`anthropics/skills` `skill-creator` with *Compare-First* + Line 0 `validate-skill.mjs` + NVIDIA SkillSpector & 10-axis semantic audit),
  - `database-hub` (consolidating 11 official first-party skills: `timescale/pg-aiguide` PostgreSQL, `mariadb/skills`, `planetscale/database-skills` MySQL, `prisma/skills`, `firebase/agent-skills`),
  - `engineering-craft` (consolidating 5 MIT skills from `mattpocock/skills`: `codebase-design`, `improve-codebase-architecture`, `prototype`, `retro`, `writing-for-agents`),
  - `ux-engineering` (consolidating `vercel-labs/web-interface-guidelines` MIT + `pbakaus/impeccable` UX reference modules Apache-2.0, auto-injected by `blast-radius.mjs` on UI changes),
  - `architecture-diagrams` (lightweight micro-skill for Mermaid/C4, HTML+SVG, and Excalidraw JSON paired with the 0-token `<!-- aegis-diagram-sources: ... -->` staleness sensor).
- **Supply Chain & Agent Security (1 skill — upstream + offline fallback):** `safe-anything` (secrets, Dockerfiles, OSV.dev CVEs, and `.mcp.json`/`hooks.json` audit).

All **74 external skills** are pinned by SHA-40 commit in `sources.manifest.json` with a compact embedded offline cache (`skills/fallback-cache/`, reduced from `~34.1 MB` to **`~10.8 MB`**, -68.4%) for corporate/air-gapped networks.

</details>

<details>
<summary><strong>2. Abstract Model Profiles & Free-Tier Rotation Notes</strong></summary>

Aegis v2.4.0 uses **abstract model profiles (`fast`, `default`, `reasoning`)** across operational skills and hooks instead of hardcoded transient model IDs:

| Cycle Phase | Abstract Profile | Role / Examples |
| :--- | :--- | :--- |
| **`DEFINE` / `PLAN` & 1st/2nd Goldfish** | **`reasoning`** (Frontier reasoning tier — fast-tier reviewers are physically rejected by `--verify-goldfish`) | Gemini frontier reasoning, Claude Opus/Sonnet, GPT-5/o3, DeepSeek-R1 |
| **`BUILD` (Main Session or DAG Slices)** | **`fast` → `default` → `reasoning`** (`fast` for well-mapped `XS`/`S` slices, `default` for `M`, automatic Retry Escalation after 2 failures) | Flash / Haiku / Mini → Sonnet / Default → Reasoning |
| **`AUDIT` (`blast-radius`, `audit-verify`, `scan-clean-code`)** | **0 tokens (100% local deterministic)** | Node.js / Python scripts in `<agentDir>/scripts/` |

**Free-tier / multi-model routers (OpenRouter, LiteLLM, Ollama):** deterministic guardrails (`aegis-hook-guard`, `.git/hooks/pre-commit`, `audit-verify`, `ast-grep`, `CRAP < 10`, SHA-256 sandbox) stay 100% enforced regardless of model. Rotate `fast` models freely in `BUILD`, but keep a `reasoning` profile pinned for `PLAN` and `goldfish-auditor`.

</details>

<details>
<summary><strong>3. Install Modes: Default vs. <code>--upgrade</code> vs. <code>--with-finops</code> vs. <code>--force</code></strong></summary>

| Mode | Updates | Preserves Untouched |
| :--- | :--- | :--- |
| **Default (no flag)** | Only missing files (installs managed scripts into `<agentDir>/scripts/`). | Everything already in your repo. |
| **`--upgrade` *(recommended)*** | Engine (`<agentDir>/scripts/`, `.agents/skills/`, hooks via `bin/lib/git-hooks.mjs` with Husky v8/v9 & custom hook preservation, IDE bridges); auto-migrates legacy `scripts/` → `<agentDir>/scripts/`, removes `RETIRED_SKILLS` and retired `review-context-signals.mjs`, preserves customized `AGENTS.md` and `.agents/rules/*.md`, and writes a section diff to `scratch/upgrade-diff-report.md`. | `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`, `workspace/kb/THREAT_MODEL.md`, `harness.config.json`, customized `AGENTS.md` / `.agents/rules/*.md` / custom `.git/hooks/pre-commit`. |
| **`--upgrade --interactive`** | Same as `--upgrade`, prompting interactively per customized Markdown file (`[A]dd missing sections`, `[S]overwrite`, `[M]keep local`). | Any file where you choose to keep local customizations. |
| **`--with-finops` *(opt-in)*** | Enables multi-IDE FinOps adapters (`finops-ide-adapters.mjs`), single-commit wrapper `aegis-commit.mjs` (zero `--amend`), `post-commit` JSONL fallback, and `docs/FINOPS_HISTORY.md` scaffold (`modules.finops: true`). | Existing repository docs and commits. |
| **`--with-mutation` / `--with-living-docs` *(opt-in)*** | Enables optional sensors in `harness.config.json` (`modules`: `mutation`, `livingDocs`) — off by default while the core engine, `ui-design-sensor.mjs`, and **Mantis** remain mandatory. | Existing repository docs, custom rules, and previously enabled modules on `--upgrade`. |
| **`--commit` *(opt-in)*** | Creates an isolated bootstrap/upgrade commit **only** if the Git working tree was clean beforehand (surgical staging, zero `--no-verify`, auto-ignores `scratch/`, and safely passes Aegis's own pre-commit hook via scoped `AEGIS_BOOTSTRAP_COMMIT`). | Any dirty working tree or custom pre-commit hook (never forces commits). |
| **`--refresh-skills` *(opt-in)*** | Re-fetches and verifies `SHA-40` pinned upstream repositories from GitHub instead of using the bundled `skills/fallback-cache/` snapshot. | Existing repository docs and custom rules. |
| **`doctor` / `status` *(diagnostic)*** | Runs `aegis-doctor.mjs` (`npx aegis-engineering-harness doctor [--json]` or `node .agents/scripts/aegis-doctor.mjs`) — 1-screen health check of Git/Husky hooks, stamps, detected IDE, opt-in modules, enforcement mode, `< 22 KB` rule budget, and exact unblock commands. | Read-only (modifies nothing). |
| **`enforcement: "warn"` *(brownfield)*** | Set `"enforcement": "warn"` in `harness.config.json` (fail-closed default: `"enforce"`) to log `[WARN]` deviations without blocking commits or forging stamps on Day 1, while keeping hard security blocks (`CWE-78`, `F-07` guardrails, `aegis:managed`, `--no-verify`) always enforced. | Hard security guardrails remain 100% active. |
| **`--force`** | Overwrites 100% of harness files. | Nothing (use on clean `git status`). |

</details>

---

## 🎞️ Interactive Presentation

Want to present Aegis Harness to your team or leadership? The repo includes a **16-slide widescreen web presentation** (in English and Portuguese) built with a **Kiln dark/light theme** featuring progressive-zoom SVG diagrams for 2-layer SDD, all 6 cycle stages, the 7-block architecture, FinOps ROI benchmarks, and a live Hands-On slide:

- **Live slides (English):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html](https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html)
- **Live slides (Português):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/](https://raphaelbalbinot.github.io/aegis-harness/presentation/)
- **FinOps & ROI Ledger Template:** [`templates/docs/FINOPS_HISTORY.template.md`](./templates/docs/FINOPS_HISTORY.template.md).
- **Further reading:** [walkinglabs/learn-harness-engineering](https://github.com/walkinglabs/learn-harness-engineering) for the theoretical foundations of Harness Engineering.

---

<div align="center">
If Aegis Harness helps keep your AI-assisted codebase clean and auditable, consider giving the repo a ⭐!
</div>
