---
name: ux-engineering
description: Unified UX engineering hub orchestrating interaction guidelines (Vercel Web Interface Guidelines) and UX critique, microcopy, resilience, and onboarding (Impeccable UX) alongside Hallmark visual tokens. Use when auditing or designing web UI interactions, UX copy, empty/error states, accessibility flows, or onboarding experiences.
---

# UX Engineering Hub (`ux-engineering`)

Consolidates interaction ergonomics, UX critique rubrics, microcopy clarity, UI hardening, and onboarding design into `references/` with **zero visual conflict** against `hallmark`.

## Separation of Concerns (Zero Visual Conflict)

- **Visual System (`hallmark`):** Palette, color tokens, typography scale, spacing, radii, elevation, and aesthetic direction remain **exclusively governed by `hallmark`**. Never override Hallmark tokens with competing visual rules.
- **Interaction & UX Craft (`ux-engineering`):** Governs interaction ergonomics, keyboard/form flows, accessibility, microcopy clarity, edge-case hardening, onboarding, and structured UX critique.

## Routing Rules (Load Only What Matches the Active Task)

| UX Need / Phase | Reference to Load | Focus |
| :--- | :--- | :--- |
| **Interaction & Web UI Audit** | `references/web-interface-guidelines/command.md` | Keyboard navigation, focus states, forms, reduced motion, touch targets, layout stability, URL state, web ergonomics. |
| **Structured UX Critique** | `references/impeccable-ux/critique.md` | Holistic UX review (hierarchy, affordance, cognitive load, flow friction) before shipping or refactoring screens. |
| **Critique Scoring Rubric** | `references/impeccable-ux/critique-rubric.md` | Objective rubric classifying UX defects by severity and user impact during audits. |
| **UX Microcopy & Clarity** | `references/impeccable-ux/clarify.md` | Clear labels, actionable error messages, confirmation prompts, and jargon-free interface copy. |
| **UI Resilience & Edge Cases** | `references/impeccable-ux/harden.md` | Text overflow, empty/loading/error states, slow/offline networks, double-clicks, and defensive UI transitions. |
| **First-Run & Onboarding** | `references/impeccable-ux/onboard.md` | Progressive disclosure, zero-state guidance, activation flows, and frictionless first value. |
| **PLAN: User Journey Mapping** | `references/journey-map.md` | Map end-to-end user journeys, stages, pain points, and goals before implementing new interface flows. |
| **PLAN: Cognitive Walkthrough** | `references/cognitive-walkthrough.md` | Step-by-step task walkthrough checking learnability, affordances, and feedback before coding. |
| **BUILD/REVIEW: Nielsen Heuristics** | `references/heuristic-eval.md` | Audit interface flows against Nielsen's 10 Usability Heuristics with 0–4 severity ratings. |
| **BUILD/REVIEW: Cognitive Friction** | `references/cognitive-friction-detector.md` | Detect excessive cognitive load, decision fatigue, ambiguous states, and flow friction. |

## Execution Protocol

1. **Load Minimally:** Open only the reference file(s) required by the active UI/UX task.
2. **Pair with Hallmark:** Keep layout/palette decisions in `hallmark`; apply `ux-engineering` strictly to ergonomics, states, copy, and usability.
3. **Verify in Browser:** Validate desktop + mobile viewports, keyboard focus, empty/error states, and `0` console errors via DevTools or E2E tests.
4. **Report Format:** Cite `file:line`, severity (`CRITICAL`/`HIGH`/`MEDIUM`/`LOW`), user impact, and minimal fix without altering unrelated tokens.
