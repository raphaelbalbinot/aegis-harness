---
name: architecture-diagrams
description: Sovereign guide for living architecture diagrams using Mermaid/C4 in docs/ARCHITECTURE.md, standalone HTML+SVG decks styled with gemini-frontend-design for presentations, Excalidraw JSON for editable workshops, and aegis-diagram-sources staleness anchors checked by living-docs-check.mjs. Use when documenting, updating, or presenting system architecture, flows, or data models.
---

# Architecture Diagrams (`architecture-diagrams`)

Standard workflow for versioned, diff-friendly, non-drifting architecture diagrams across Aegis Harness projects.

## Format Selection Matrix

| Use Case | Canonical Format | Target Location | Why |
| :--- | :--- | :--- | :--- |
| **Living Architecture, Flows, Sequences, ERDs** | **Mermaid** (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, C4 subgraphs) | `docs/ARCHITECTURE.md` (in-place) | Plain text, Git-diffable, native GitHub/IDE rendering, zero build toolchain. |
| **Executive Presentations & Explainers** | **Standalone HTML + Inline SVG** styled via `gemini-frontend-design` | `docs/presentation/` or `scratch/` | Sharp visual hierarchy, dual-theme support, offline-safe single file. |
| **Editable Whiteboard Workshops** | **Excalidraw JSON** (`*.excalidraw`) | `docs/diagrams/*.excalidraw` | Open JSON schema editable directly in Excalidraw/VS Code without lock-in. |

## Mandatory Staleness Anchor (`aegis-diagram-sources`)

Every architectural diagram in `docs/ARCHITECTURE.md` MUST declare its tracked source paths using the HTML comment anchor checked deterministically by `living-docs-check.mjs`:

```markdown
<!-- aegis-diagram-sources: src/api/, src/core/, src/storage/ -->
```

1. **Placement:** Put `<!-- aegis-diagram-sources: path1/, path2/ -->` directly above the fenced `mermaid` block it tracks.
2. **Repo-Relative Paths Only:** List comma-separated directories (ending in `/`) or files whose structural changes invalidate the diagram. Never use local absolute paths.
3. **Update In-Place on Drift:** When `living-docs-check.mjs` flags a stale diagram, inspect the code diff and update the existing diagram in-place (never append duplicate "v2" diagrams).

## Authoring Guardrails

- **C4 Granularity:** Separate Context (L1), Container (L2), and Component (L3) views; keep diagrams `<= 15` nodes.
- **Parser-Safe Mermaid:** Quote labels containing parentheses, brackets, colons, or slashes — e.g. `api["API Gateway (Node.js)"]` — and avoid raw HTML tags.
- **Evidence-Backed & Ubiquitous Language:** Every node/edge must map to real files/contracts in the repository using canonical terms from `docs/DIRETRIZES_DOMINIO.md`.
- **HTML+SVG & Excalidraw:** Reuse `gemini-frontend-design` design tokens (`tokens.css` / `base.css`), embed inline `<svg viewBox="...">` with `<title>`/`<desc>` and zero CDN dependencies; keep Excalidraw exports formatted with valid `type: "excalidraw"` JSON.
