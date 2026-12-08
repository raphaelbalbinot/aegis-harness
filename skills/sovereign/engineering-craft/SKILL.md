---
name: engineering-craft
description: Unified engineering craft hub: modular design, throwaway prototyping, agent steering files, structural AST search (ast-grep), and property/mutation testing. Load only the specific reference in references/ matching the active Aegis phase.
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
| **Maintenance / Health** — Architectural deepening survey | `references/improve-codebase-architecture/SKILL.md` (`HTML-REPORT.md`) | On demand (or 1-line suggestion on recurring hotspots) |
| **Post-`SHIP`** — Agent environment & guardrail retrospective | `references/retro.md` | On demand (or 1-line offer after sessions with friction) |
| **Meta-Governance** — Writing `AGENTS.md`, rules & skills | `references/writing-for-agents/SKILL.md` (`SKILL-MECHANICS.md`) | Automatic when editing steering files or skills |

## Aegis Guardrails (Mandatory Overrides)

1. **Glossary & Domain Docs (`GLOSSARY.md` -> `docs/DIRETRIZES_DOMINIO.md`):** Never create a parallel `GLOSSARY.md` at the repository root. Read and update **Section 2 (Glossário da Linguagem Ubíqua)** of `docs/DIRETRIZES_DOMINIO.md` (and `docs/ARCHITECTURE.md` for ADRs/architectural decisions). **Never officialize or write a new/renamed domain term into the glossary without explicit user confirmation first.**
2. **Prototype Isolation (`prototype`):** Save standalone logic/HTML prototypes in `scratch/prototypes/<topic>.html` (permitted pre-plan, outside `main`, no TDD/Clean Code conflict). For in-app UI route prototypes, use a throwaway branch `prototype/<topic>` and **never** merge throwaway code into `main` — capture only the validated decision into `implementation_plan.md` and build production code via `PLAN -> BUILD (TDD)`.
3. **FinOps & Surgical Scope (`improve-codebase-architecture` & `retro`):** Never execute either skill autonomously during an active feature cycle. Only run them on explicit user request, or offer a concise 1-line suggestion at the end of a cycle when real friction or recurring file hotspots warrant it.
