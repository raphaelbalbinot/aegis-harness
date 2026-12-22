---
trigger: glob
globs: "**/*.tsx, **/*.jsx, **/*.css, **/*.scss, **/*.html, **/*.vue, **/*.svelte"
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 🌐 Regras Modulares — Frontend & Qualidade Web

Carregue este módulo sempre que tocar em HTML, CSS, DOM, React/Next/Vue ou JS client-side.

1. **Modern Web Guidance:** consulte padrões modernos da web (`modern-web-guidance`) evitando APIs obsoletas e garantindo zero achados em varreduras de legado.
2. **UX Engineering Obrigatório (`ux-engineering`):** acione o hub `ux-engineering` (`web-interface-guidelines` + `critique`, `clarify`, `onboard`, `harden`) em todo `PLAN`, `BUILD` e `REVIEW` de frontend para garantir ergonomia, clareza de microcopy, estados vazios/erro/onboarding e resiliência visual.
3. **Qualidade Web Integral:** combine `ux-engineering`, `frontend-ui-engineering`, `accessibility-engineering`, `performance-optimization`, `core-web-vitals`, `seo` e `web-quality-audit` conforme o escopo da mudança.
4. **Paridade E2E & Runtime Visual (`chrome-devtools-mcp`):** fluxos críticos de UI devem manter paridade entre suítes E2E automatizadas e inspeção em navegador real (`browser-testing-with-devtools` / `chrome-devtools-mcp`: DOM, Console, Network e evidências visuais em Light e Dark mode).
5. **Design Visual Obrigatório (`gemini-frontend-design` + `ui-design-sensor.mjs`):** acione sempre a skill `gemini-frontend-design` (em conjunto com o sensor determinístico `ui-design-sensor.mjs`) ao criar, desenhar ou redesenhar interfaces, páginas ou componentes visuais.
