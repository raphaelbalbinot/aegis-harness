<div align="center">

# 🛡️ Aegis Harness

**Deterministic guardrails, cold adversarial reviews, and polyglot skills that turn AI coding agents into auditable senior engineers.**

[![Node >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](#quick-start)
[![Multi-Agent](https://img.shields.io/badge/Agents-8%2B%20IDEs%20%26%20CLIs-orange)](#works-with-your-ai-agent)
[![Skills](https://img.shields.io/badge/Agent%20Skills-81%20in%2015%20Hubs-blue)](#under-the-hood-7-blocks-in-your-repo)
[![Tests](https://img.shields.io/badge/Governance%20Tests-45%20passing-brightgreen)](#verify-it-yourself-zero-api-cost)
[![Dogfooding](https://img.shields.io/badge/Dogfooding-Self--governed%20by%20Aegis-success)](#verify-it-yourself-zero-api-cost)

[Quick Start](#-quick-start-30-seconds) · [How It Works](#-how-it-works-the-6-stage-cycle) · [Under the Hood](#-under-the-hood-7-blocks-in-your-repo) · [Verify It Yourself](#-verify-it-yourself-zero-api-cost) · [Interactive Slides](#-interactive-presentation) · [🇧🇷 Português](README.pt-BR.md)

</div>

---

> *"A frontier LLM is a high-output probabilistic engine with no native brakes. An **Engineering Harness** does not throttle the model — it channels 100% of that raw power inside deterministic rails where hallucinations, regressions, and technical debt are physically blocked."*
> — Inspired by **Addy Osmani** (*AI-Assisted Engineering*) & **Anthropic Engineering** (*Building Effective Agents*)

## Why Aegis?

Passive `.cursorrules` and prompt packs feel fast on **Day 1** and collapse by **Day 7**: agents forget instructions in long sessions, approve their own bugs (*self-review bias*), edit files outside scope, and commit untested code.

**Aegis Harness** is not a prompt pack and not an app-level agent SDK. It is a **repository-native Engineering Harness** with physical `PreToolUse` hooks, cryptographic file sandboxes, zero-context cold auditors, and daily security self-immunization.

| Category | What It Does | Real-World Limit / Role |
| :--- | :--- | :--- |
| **Prompt / Rules Pack** (`.md` files) | Suggests best practices via passive text. | Silently truncated (`> 24 KB`), forgotten in long chats, no physical enforcement, *self-review bias*. |
| **Agent Framework** (LangChain, CrewAI) | Builds AI features/chatbots inside your product. | Does not govern your repository's engineering lifecycle, diffs, AST, or commits. |
| **Aegis Engineering Harness** | **Constitution (`< 22 KB`) + 81 Skills + `PreToolUse` Hooks + Dual Cold Auditor + SHA-256 Sandbox + 12 Deterministic Gates.** | Physically blocks unapproved plans, out-of-scope edits, unverified security surfaces, and unstamped commits across **8+ AI agents**. |

### 📄 Spec-Driven Development (SDD) Without Legacy Hallucinations & Context Bloat

In traditional SDD, every delivery adds a new spec folder inside the repository. Over time, dozens of historical specs inflate the context window (*Context Bloat*) and prevent the AI from distinguishing **current state** from **history** — for instance, after migrating from MariaDB to PostgreSQL, a later feature reads an old spec and generates MariaDB code again.

Aegis solves the core failure modes of SDD by splitting the workflow into **two layers** plus deterministic guardrails:

| Traditional SDD Failure Mode | How Aegis Solves It |
| :--- | :--- |
| **Historical spec accumulation & legacy drift** | **1. Demand History in Issues/Tasks** *(GitHub Issues / GitLab Tasks)*: stays outside permanent repo context; AI reads only the active issue and logs the plan there.<br>**2. Living Source of Truth *in-place* in `docs/`** *(4 files)*: **`PRD.md`** (*what & why*), **`ARCHITECTURE.md`** (*how*), **`DIRETRIZES_DOMINIO.md`** (*domain rules*) and **`FINOPS_HISTORY.md`** (*tokens, cache hit, US\$, defects*) + architectural drift signal in the 2nd *Goldfish*. |
| ***Context Bloat* & attention dilution** | `< 6 KB` root constitution, `< 22 KB` cap on `.agents/rules/`, **81 skills compressed into 15 hubs** (-81.5% discovery surface), and 1 fresh `self` subagent per issue. |
| ***Waterfall* overhead on small tasks** | **Proportionality via `blast-radius`**: small isolated changes use the `XS_EXPRESS` fast-track (no `idea-refine` or multi-wave overhead). |
| ***Silent Pass* & brownfield paralysis** | **Dual Memoryless *Goldfish* Auditors** + 12 deterministic gates, incremental per-module living docs, and brownfield baseline/ratchet support. |

---

## ⚡ Quick Start (30 Seconds)

**Prerequisites:** `Node.js >= 20` + `Git` *(unified Node.js engine for all 10 supported target languages; in Python/polyglot repos, Aegis also installs 2 native Python AST analyzers for architecture boundaries and dead code).*

### Run directly via `npx` (no clone needed)
```bash
# Inside your project folder (run `git init` first on a brand-new repo; add `--commit` on a clean tree to create an isolated bootstrap commit):
npx github:raphaelbalbinot/aegis-harness --target . --agent all --commit

# Upgrade only the engine later (preserves your docs and config):
npx github:raphaelbalbinot/aegis-harness --target . --upgrade
```

### Or clone once locally
```bash
git clone https://github.com/raphaelbalbinot/aegis-harness.git ~/aegis-harness

node ~/aegis-harness/bin/init-harness.mjs --target ../my-project --agent all
```

> **Non-destructive by default:** the installer automatically scaffolds your living documentation (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`, and `workspace/kb/THREAT_MODEL.md`) without overwriting anything you already have.

---

## 🔄 How It Works: The 6-Stage Cycle

Every task flows through a closed loop with deterministic gates and feedback loops — clear for non-specialists, rigorous for senior engineers.

```mermaid
flowchart TD
    S1["01. Ideation<br/>interview-me (95%+)<br/>conditional idea-refine"] --> S2["02. Planning<br/>blast-radius · Gherkin<br/>1st Cold Goldfish"]
    S2 -->|"Confidence < 95% or<br/>Requires human decision"| S1
    S2 -->|"Human Proceed"| S3["03. Sliced Build<br/>DAG Waves · TDD<br/>SHA-256 Sandbox"]
    S3 --> S4["04. Automated Gates<br/>12 Gates · 22 Clean Code<br/>Mantis Daily Vaccine"]
    S4 -->|"Any gate fails"| S3
    S4 --> S5["05. Cold Audit<br/>review.mjs + 2nd Goldfish<br/>Zero chat history"]
    S5 -->|"Rejected"| S3
    S5 -->|"Approved + Stamp"| S6["06. Commit Cycle<br/>Human order · Hook check<br/>Surgical stage · Release"]
```

- **01. Ideation (`DEFINE`):** Zero premature code while debating requirements. Runs `interview-me` until `≥ 95%` clarity, triggers `idea-refine` conditionally (new product/UX features or explicit exploration — off for bugfixes/refactors), and updates living docs.
- **02. Implementation Planning (`PLAN`):** Enforces **1 Issue = 1 Cycle** (never batch multiple epic issues into one commit). Runs `blast-radius` (`XS_EXPRESS` vs. `FULL_EGM_DAG` + `mantis-advise` if security surface is touched), locks files (`plan-collision`), requires `Confidence Gate ≥ 95%`, **1:1 BDD Gherkin per slice** (`BDD-01..N`), and a mandatory **DAG Wave Mermaid diagram + `Onda | depends_on` table** on multi-slice plans (`≥ 2` slices). Passes the draft to the **1st Cold Goldfish (zero chat history)**, mirrors the consolidated plan onto the GitHub/GitLab issue, and blocks submission on any `❓ Requer decisão humana`.
- **03. Isolated Sliced Build (`BUILD`):** Breaks approved plans into disjoint parallel DAG waves guarded by a **SHA-256 whitelist sandbox** (`snapshot-slice` / `verify-slice --revert-unauthorized`). Follows `Red → Green → Refactor` TDD with automatic **Retry Escalation** to a stronger model after 2 failures.
- **04. Deterministic Validation (`VERIFY`):** `audit-verify.mjs` (shell-free, `CWE-78` safe) runs **12 gates in parallel by default** (use `"parallelGates": false` in `harness.config.json` or `--serial` if gates share a local port/DB) — covering lockfile, AST, architecture boundaries, dead code, typecheck/tests, **22 Clean Code rules** with `CRAP < 10` and self-remediating `→ Como corrigir:` hints — plus **Mantis Auto-Immunization** (`aegis-surface-hash` + `TM-*` vaccines), **0-token Doc-Gardening** (broken link detection on touched docs), **anti-*Test Tampering* & `.mcp.json`/Unicode Bidi security (`ASI04`)**, and **transparent risk-driven differential mutation** on critical/security/domain code. Any failure loops back to Stage 03.
- **05. Cold Audit (`REVIEW`):** The author never approves their own diff. `review.mjs` builds a clean dossier (Gherkin clauses + `BDD-ID` test matrix, diff + compressed signature index on large PRs, `TM-*` threats & vaccines, `80%–99%` mutation survivors, AST/CRAP telemetry, deterministic **`ORPHAN_PRODUCTION_EXPORT`** test-only detector, and mandatory **UI Smoke** check when UI files change) for the **2nd Cold Goldfish**. Generating the dossier alone no longer unlocks commits: `review.mjs --verify-goldfish <subagent-id>` verifies the cold transcript (`transcript_full.jsonl` / `--verdict-file`), blocks fast-tier reviewers, preserves `verifiedBlobs`, and mints **`goldfishApprovedAt`** in `.git/aegis-gate-stamp.json`.
- **06. Commit Cycle (`SHIP`):** Zero proactive commits on standalone issues. When authorized (or per-issue inside an authorized epic queue via `.agents/rules/issue-workflow.md`), `aegis-hook-guard` verifies cryptographic blobs and `goldfishApprovedAt`, enforces surgical staging (no `git add .` / `git commit -a` / `--no-verify`), releases the lock, auto-closes the GitHub/GitLab issue (and parent epic when last sub-issue closes), and advances via **Orchestrator Mode** (**1 fresh `self` subagent per issue**, zero manual `/compact` — falling back to `/compact` only when running directly on the main thread).

---

## 🧪 Verify It Yourself (Zero API Cost)

You don't have to take our word for it. Run the deterministic adversarial simulator right now — **0 API keys, 0 LLM cost, 7 real attacks physically blocked**:

```bash
node scripts/simulate-efficacy.mjs
```

```text
🛡️  AEGIS HARNESS v2 — EFFICACY SCORECARD (DETERMINISTIC SIMULATION)
✅ 1. Universal Dual Goldfish Gate (I-01 on XS_EXPRESS)
✅ 2. Spec & Blob Drift — Cryptographic Anti-Tamper Commit Guard (GF-01)
✅ 3. Security Surface — FULL_EGM_DAG + mantis-advise Advisory
✅ 4. Multi-IDE Block on `git commit -a` and `--no-verify` (F-06)
✅ 5. Context Bloat Guard (> 22 KB Rule Budget Enforcement)
✅ 6. Idempotent Hub-Skill Consolidation (Zero Loss, Less Noise)
✅ 7. Mantis Auto-Immunization — New Door Alarm & Permanent Vaccine
📊 Result: 7/7 adversarial scenarios mitigated
```

Also included:
- **Governance Test Suite (51 tests):** `npm test`
- **Live LLM A/B Benchmark (Without Aegis vs. With Aegis v2):** `GEMINI_API_KEY="your-key" node scripts/benchmark-ab.mjs`

---

## 🧱 Under the Hood: 7 Blocks in Your Repo

No external server, no SaaS lock-in, no black box — just versioned files and lightweight local scripts that enforce each other:

```mermaid
flowchart TD
    B1["1. Constitution<br/>AGENTS.md (< 6 KB) + .agents/rules/ (100% on-demand: model_decision/glob)"] -->|"reads & updates"| B2["2. Living Docs<br/>PRD, Architecture, FinOps History, Threat Model"]
    B1 -->|"triggers"| B3["3. Aegis Core Skills (5)<br/>Goldfish, DAG, Clean Code, Skill Studio, Database Hub"]
    B1 -->|"triggers on demand"| B4["4. Ecosystem Skills (70)<br/>Addy Osmani, Mantis, Archify, Hallmark, DemoLab, DB/ORM & Anthropic"]

    B2 & B3 & B4 -->|"drive & feed"| B5["5. Deterministic Engines<br/>blast-radius, audit-verify, review"]
    B5 -->|"writes proofs & hashes"| B6["6. State & Stamps<br/>.git/active-plans + gate-stamp"]
    B6 -->|"verified by"| B7["7. Execution Guards<br/>hooks.json + aegis-hook-guard"]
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

*(Full audit trail, open multi-provider/self-hosted pricing catalog in `configs/finops-pricing.json` with monthly LiteLLM sync & generative media tracking, and deterministic `.git/hooks/post-commit` commit-delta recording via `.git/aegis-finops-pending.json` in [`docs/FINOPS_HISTORY.md`](./docs/FINOPS_HISTORY.md) and Slides 14–15 of the interactive deck.)*

---

## 🤝 Works With Your AI Agent & Stack

Powered by **Section 0 (Universal Multi-Agent Routing)** in `AGENTS.md` and a unified **Node.js polyglot engine** (plus 2 conditional Python AST analyzers for Python projects), Aegis runs natively across **8+ coding agents** and **10 languages** (`TypeScript/JS`, `Python`, `PHP`, `Go`, `Rust`, `Java`, `Kotlin`, `C#/.NET`, `Flutter/Dart`, `Swift`) with **additive stack auto-sync** for evolving monorepos:

| AI Agent / IDE | Install Flag | Constitution & Guardrail Integration |
| :--- | :--- | :--- |
| **Google Antigravity / Gemini CLI** | `--agent antigravity` | `AGENTS.md` + `.agents/rules/` + native `PreToolUse` hook (`.agents/hooks.json`) + `invoke_subagent`. |
| **OpenCode (CLI / TUI)** | `--agent opencode` | `AGENTS.md` + native `.opencode/plugins/aegis-hook-guard.mjs` (`tool.execute.before`) + subagents. |
| **GitHub Copilot, Windsurf, Amazon Q, Cline, Roo** | `--agent all` | `AGENTS.md` + universal `.git/hooks/pre-commit` (`aegis-hook-guard --pre-commit`). |
| **AWS Kiro** | `--agent kiro` | `AGENTS.md` + `.kiro/steering/aegis.md` + Multi-OS deterministic scripts. |
| **Anthropic Claude Code** | `--agent claude` | `CLAUDE.md` (`@AGENTS.md`) + `PreToolUse` hook (`.claude/settings.json`) + `.claude/agents/`. |
| **OpenAI Codex CLI & Web** | `--agent codex` | `AGENTS.md` + `codex exec --sandbox read-only` (Goldfish) + `--full-auto` (DAG slices). |
| **Cursor** | `--agent cursor` | `AGENTS.md` + `.cursor/hooks.json` (`beforeShellExecution` guard). |

---

## 📚 Deep-Dive Reference

<details>
<summary><strong>1. Catalog of 81 Agent Skills in 15 Idempotent Hubs (Upstream + Offline Fallback)</strong></summary>

- **Engineering (26 skills — `addyosmani/agent-skills` → Hub `using-agent-skills`):** `interview-me`, `idea-refine`, `doubt-driven-development`, `spec-driven-development`, `test-driven-development`, `code-review-and-quality`, `accessibility-engineering`, `security-and-hardening`, etc.
- **Web Quality (6 skills — `addyosmani/web-quality-skills` → Hub `web-quality-audit`):** `accessibility`, `core-web-vitals`, `performance`, `seo`, `best-practices`.
- **Modern Web (2 skills — `GoogleChrome/modern-web-guidance`):** `modern-web-guidance`, `chrome-extensions`.
- **Living Architecture (2 skills — `tt-a1i/archify` v3.3 → Hub `archify`):** `archify`, `archify-pr`.
- **Defensive Security (19 skills — `google/mantis` → Hubs `mantis-meta-agent` + `mantis-advise`):** 15-stage pipeline + Shift-Left advisory.
- **Design Engineering (1 skill — `nutlope/hallmark` v2.0):** `hallmark`.
- **Multi-Agent Research (1 skill — `google-gemini/demolab`):** `deep-research` (parallel subagent research with primary-source verification and cited synthesis).
- **Aegis Sovereign Core (6 skills — `skills/sovereign/`):** `egm-goldfish-review`, `dag-slice-orchestrator`, `clean-code-audit` (22 rules + `CRAP < 10`), `skill-studio` (`anthropics/skills` `skill-creator` with *Compare-First* + Line 0 deterministic `validate-skill.mjs` + automatic NVIDIA SkillSpector & 10-axis semantic audit), `database-hub` (consolidating official first-party skills: `timescale/pg-aiguide` PostgreSQL, `mariadb/skills`, `planetscale/database-skills` MySQL, `prisma/skills`, `firebase/agent-skills`), `engineering-craft` (consolidating 5 MIT skills from `mattpocock/skills`: `codebase-design`, `improve-codebase-architecture`, `prototype`, `retro`, `writing-for-agents`).
- **Supply Chain & Agent Security (1 skill — upstream + offline fallback):** `safe-anything` (secrets, Dockerfiles, OSV.dev CVEs, and `.mcp.json`/`hooks.json` audit).

All upstream skills are pinned by SHA-40 commit in `sources.manifest.json` with an embedded offline cache (`skills/fallback-cache/`) for corporate/air-gapped networks.

</details>

<details>
<summary><strong>2. Recommended Model Tiers & Free-Tier Rotation Notes</strong></summary>

| Cycle Phase | Recommended Model Profile | Examples |
| :--- | :--- | :--- |
| **`DEFINE` / `PLAN` & 1st/2nd Goldfish** | **Reasoning / Frontier** (`Model: "pro"` — on Antigravity, use `"pro"` only if verified as `Carbon`, otherwise `"inherit"`) | Gemini 4 Carbon/Neon, Claude Opus/Sonnet, GPT-5/o3, DeepSeek-R1 |
| **`BUILD` (Main Session or DAG Slices)** | **Tiered Fast / Mid-tier** (`flash_lite`/`flash` for well-mapped `XS`/`S` slices, `inherit` for `M`, Retry Escalation to Tier 3) | Gemini 3.8 Flash / 4 Neon, Claude Haiku/Sonnet, Codex-mini/default |
| **`AUDIT` (`blast-radius`, `audit-verify`, `scan-clean-code`)** | **0 tokens (100% local deterministic)** | Node.js / Python scripts in `scripts/` |

**Free-tier / multi-model routers (OpenRouter, LiteLLM, Ollama):** deterministic guardrails (`aegis-hook-guard`, `.git/hooks/pre-commit`, `audit-verify`, `ast-grep`, `CRAP < 10`, SHA-256 sandbox) stay 100% enforced regardless of model. Rotate fast/free models freely in `BUILD`, but keep a strong reasoning model pinned for `PLAN` and `goldfish-auditor`.

</details>

<details>
<summary><strong>3. Install Modes: Default vs. <code>--upgrade</code> vs. <code>--force</code></strong></summary>

| Mode | Updates | Preserves Untouched |
| :--- | :--- | :--- |
| **Default (no flag)** | Only missing files. | Everything already in your repo. |
| **`--upgrade` *(recommended)*** | Engine (`scripts/`, `.agents/skills/`, hooks, IDE bridges); preserves customized `AGENTS.md` and `.agents/rules/*.md` and writes a section diff to `scratch/upgrade-diff-report.md`. | `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`, `workspace/kb/THREAT_MODEL.md`, `harness.config.json`, customized `AGENTS.md` / `.agents/rules/*.md`. |
| **`--upgrade --interactive`** | Same as `--upgrade`, prompting interactively per customized Markdown file (`[A]dd missing sections`, `[S]overwrite`, `[M]keep local`). | Any file where you choose to keep local customizations. |
| **`--commit` *(opt-in)*** | Creates an isolated bootstrap/upgrade commit **only** if the Git working tree was clean beforehand (surgical staging, zero `--no-verify`). | Any dirty working tree or custom pre-commit hook (never forces commits). |
| **`--force`** | Overwrites 100% of harness files. | Nothing (use on clean `git status`). |

</details>

---

## 🎞️ Interactive Presentation

Want to present Aegis Harness to your team or leadership? The repo includes a **16-slide widescreen web presentation** (in English and Portuguese) built with **Hallmark (Kiln dark/light theme)** featuring progressive-zoom SVG diagrams for 2-layer SDD, all 6 cycle stages, the 7-block architecture, FinOps ROI benchmarks, and a live Hands-On slide:

- **Live slides (English):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html](https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html)
- **Live slides (Português):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/](https://raphaelbalbinot.github.io/aegis-harness/presentation/)
- **FinOps & ROI Benchmarks:** [`docs/FINOPS_HISTORY.md`](docs/FINOPS_HISTORY.md).
- **Further reading:** [walkinglabs/learn-harness-engineering](https://github.com/walkinglabs/learn-harness-engineering) for the theoretical foundations of Harness Engineering.

---

<div align="center">
If Aegis Harness helps keep your AI-assisted codebase clean and auditable, consider giving the repo a ⭐!
</div>
