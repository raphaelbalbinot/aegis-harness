---
trigger: model_decision
description: Regras de segurança Shift-Left, Threat Model (THREAT_MODEL.md), auditoria de skills (skill-studio), safe-anything e proteção contra CWEs.
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# ðŸ›¡ï¸ Regras Modulares â€” SeguranÃ§a Shift-Left & Threat Model

Carregue este mÃ³dulo sempre que `blast-radius` indicar `securitySurfaceTouched: true` (auth, OIDC, APIs/webhooks, permissÃµes, persistÃªncia multi-tenant, subprocessos ou pipelines de IA).

1. **Shift-Left & Auto-ImunizaÃ§Ã£o (`mantis-advise` + `audit-verify --sync-threat`):** consulte `workspace/kb/THREAT_MODEL.md`, mantenha o hash `<!-- aegis-surface-hash: ... -->` sincronizado ao abrir novas rotas/serviÃ§os (*Alarme de Porta Nova*) e cite nominalmente os IDs `TM-*` aplicÃ¡veis no fechamento.
2. **Vacina Permanente (`Threat-to-Vaccine`):** toda nova ameaÃ§a `TM-*` (fora `TM-CORE-01..05`) identificada no dia a dia exige vÃ­nculo fÃ­sico na coluna *Vacina AutomÃ¡tica* com uma regra `rules/*.yml` (`ast-grep`) ou teste real em `tests/**` â€” o `audit-verify` bloqueia avisos apenas em texto.
3. **Auditoria Completa (`mantis-meta-agent`):** para revisÃµes profundas de superfÃ­cie de ataque ou campanhas defensivas, acione `mantis-meta-agent` (que orquestra os 17 estÃ¡gios em `references/`).
4. **AnÃ¡lise Estruturada de Causa Raiz:** antes de remediaÃ§Ãµes CWE complexas, concorrÃªncia crÃ­tica ou mÃ³dulos `riskLevel: "HIGH"`, formule hipÃ³teses concorrentes e colete evidÃªncias factuais antes de editar.
5. **Hardening PadrÃ£o:** validaÃ§Ã£o estrita na borda, menor privilÃ©gio, zero interpolaÃ§Ã£o de shell (`CWE-78`) e proteÃ§Ã£o contra traversal/SSRF.
6. **Auditoria de Skills & Varredura Complementar (`skill-studio` + `safe-anything`):** antes de instalar ou adotar qualquer skill de terceiros, audite-a com `skill-studio` (Mode 2 `inspect`: `APPROVE / CAUTION / REJECT`). Antes de releases (`SHIP`) ou ao alterar `Dockerfile`, lockfiles, `.mcp.json` ou `hooks.json`, acione a skill `safe-anything` (`npx safe-anything .`) para auditar **segredos vazados, hardening de Dockerfile, CVEs em dependÃªncias (OSV.dev) e configs agÃªnticas** (tokens em texto claro, MCPs sem pin, prompt injection/Unicode invisÃ­vel em `SKILL.md`), complementando o Mantis.
