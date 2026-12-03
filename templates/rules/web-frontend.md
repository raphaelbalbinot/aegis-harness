---
trigger: glob
globs: "**/*.tsx, **/*.jsx, **/*.css, **/*.scss, **/*.html, **/*.vue, **/*.svelte"
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# ðŸŒ Regras Modulares â€” Frontend & Qualidade Web

Carregue este mÃ³dulo sempre que tocar em HTML, CSS, DOM, React/Next/Vue ou JS client-side.

1. **Modern Web Guidance:** consulte padrÃµes modernos da web (`modern-web-guidance`) evitando APIs obsoletas e garantindo zero achados em varreduras de legado.
2. **Qualidade Web Integral:** combine `accessibility`, `core-web-vitals`, `performance`, `seo` e `web-quality-audit` conforme o escopo da mudanÃ§a.
3. **Paridade E2E & Runtime Visual (`chrome-devtools-mcp`):** fluxos crÃ­ticos de UI devem manter paridade entre suÃ­tes E2E automatizadas e inspeÃ§Ã£o em navegador real (`browser-testing-with-devtools` / `chrome-devtools-mcp`: DOM, Console, Network e evidÃªncias visuais em Light e Dark mode).
4. **Uso Sob Demanda da `/hallmark`:** acione `/hallmark` apenas sob pedido explÃ­cito do usuÃ¡rio para pÃ¡ginas *greenfield* ou redesign.
