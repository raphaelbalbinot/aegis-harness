---
name: engineering-craft
description: Unified engineering craft hub: automatic on full project/architecture reviews (improve-codebase-architecture), module/interface design in PLAN/BUILD (codebase-design), and pre-commit/SHIP retrospectives (retro, 1-line offer on friction, read-only on skills), plus throwaway prototyping, agent steering files, structural AST search (ast-grep), and property/mutation testing. Use when working on these phases and load ONLY the single reference in references/ matching the active need.
---

# Engineering Craft Hub (`engineering-craft`)

This hub consolidates selected MIT-licensed engineering craft references from [`mattpocock/skills`](https://github.com/mattpocock/skills) alongside sovereign Aegis guides into `references/` with strict upstream isolation and **zero index bloat**.

## Routing Rules (Load Only What Matches the Active Phase)

| Aegis Phase / Need | Reference to Load | Invocation Policy |
| :--- | :--- | :--- |
| **`DEFINE`** — Throwaway logic/UI prototype before planning | `references/prototype/SKILL.md` (`LOGIC.md`, `UI.md`) | Offer proactively when visual/state design is uncertain |
| **`PLAN` & `BUILD`** — Deep modules, interfaces & test seams | `references/codebase-design/SKILL.md` (`DEEPENING.md`, `DESIGN-IT-TWICE.md`) | Automatic when designing interfaces or refactoring coupling |
| **`EXPLORE` & `DEBUG`** — Structural AST search & refactoring | `references/ast-grep-structural-search.md` | Automatic when searching AST patterns or replacing across codebases |
| **`BUILD` & `TEST`** — Property-based testing & mutant extermination | `references/property-and-mutation-testing.md` | Automatic when testing invariants, complex domains, or killing mutants |
| **Full Review / Architecture Health** — Architectural deepening survey | `references/improve-codebase-architecture/SKILL.md` (`HTML-REPORT.md`) | **Automatic** on full project or architecture review requests (1-line suggestion on recurring hotspots during feature cycles); load ONLY this single reference |
| **Pre-Commit (`SHIP`)** — Agent environment & guardrail retrospective | `references/retro.md` | Offer in 1 line before committing when session friction occurred (or on demand); **never edit repository skills** (propose only `.agents/rules/project-*.md`, linters/checks, or project docs) |
| **Meta-Governance** — Writing `AGENTS.md`, rules & skills | `references/writing-for-agents/SKILL.md` (`SKILL-MECHANICS.md`) | Automatic when editing steering files or skills |

## Aegis Guardrails (Mandatory Overrides)

1. **Glossary & Domain Docs (`GLOSSARY.md` -> `docs/DIRETRIZES_DOMINIO.md`):** Never create a parallel `GLOSSARY.md` at the repository root. Read and update **Section 2 (Glossário da Linguagem Ubíqua)** of `docs/DIRETRIZES_DOMINIO.md` (and `docs/ARCHITECTURE.md` for ADRs/architectural decisions). **Never officialize or write a new/renamed domain term into the glossary without explicit user confirmation first.**
2. **Prototype Isolation (`prototype`):** Save standalone logic/HTML prototypes in `scratch/prototypes/<topic>.html` (permitted pre-plan, outside `main`, no TDD/Clean Code conflict). For in-app UI route prototypes, use a throwaway branch `prototype/<topic>` and **never** merge throwaway code into `main` — capture only the validated decision into `implementation_plan.md` and build production code via `PLAN -> BUILD (TDD)`.
3. **FinOps, Surgical Scope & Immutable Repository Skills (`improve-codebase-architecture` & `retro`):** On explicit full-project or architectural review requests, load `references/improve-codebase-architecture/SKILL.md` **automatically** alongside `clean-code-audit` / `egm-goldfish-review` (load ONLY the single needed reference). During an active point-feature cycle (`XS_EXPRESS` or isolated feature issue), never execute `improve-codebase-architecture` autonomously — only offer a concise 1-line suggestion when recurring file hotspots warrant it. In the final phase before committing (`SHIP`), never run `retro` autonomously — only offer a concise 1-line suggestion when session friction occurred (or run on explicit user request), and it **MUST NEVER modify repository skills** (neither `skills/` nor `.agents/skills/` nor `<!-- aegis:managed -->` files) — restrict proposals to `.agents/rules/project-*.md`, deterministic linters/checks, or project docs, always applying **Compare-First** (consolidate new lessons into an existing domain rule file before creating a new `project-*.md` file to protect the `< 22 KB` rule budget).
