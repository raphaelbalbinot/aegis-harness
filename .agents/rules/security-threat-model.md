---
trigger: model_decision
description: Regras de segurança Shift-Left, Threat Model (THREAT_MODEL.md), auditoria de skills (skill-studio), safe-anything e proteção contra CWEs.
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 🛡️ Regras Modulares — Segurança Shift-Left & Threat Model

Carregue este módulo sempre que `templates/scripts/blast-radius.mjs` indicar `securitySurfaceTouched: true` (auth, OIDC, APIs/webhooks, permissões, persistência multi-tenant, subprocessos ou pipelines de IA).

1. **Shift-Left & Auto-Imunização (`mantis-advise` + `audit-verify --sync-threat`):** consulte `workspace/kb/THREAT_MODEL.md`, mantenha o hash `<!-- aegis-surface-hash: ... -->` sincronizado ao abrir novas rotas/serviços (*Alarme de Porta Nova*) e cite nominalmente os IDs `TM-*` aplicáveis no fechamento.
2. **Vacina Permanente (`Threat-to-Vaccine`):** toda nova ameaça `TM-*` (fora `TM-CORE-01..05`) identificada no dia a dia exige vínculo físico na coluna *Vacina Automática* com uma regra `rules/*.yml` (`ast-grep`) ou teste real em `tests/**` — o `audit-verify` bloqueia avisos apenas em texto.
3. **Auditoria Completa (`mantis-meta-agent`):** para revisões profundas de superfície de ataque ou campanhas defensivas, acione `mantis-meta-agent` (que orquestra os 17 estágios em `references/`).
4. **Análise Estruturada de Causa Raiz:** antes de remediações CWE complexas, concorrência crítica ou módulos `riskLevel: "HIGH"`, formule hipóteses concorrentes e colete evidências factuais antes de editar.
5. **Hardening Padrão:** validação estrita na borda, menor privilégio, zero interpolação de shell (`CWE-78`) e proteção contra traversal/SSRF.
6. **Auditoria de Skills & Varredura Complementar (`skill-studio` + `safe-anything`):** antes de instalar ou adotar qualquer skill de terceiros, audite-a com `skill-studio` (Mode 2 `inspect`: `APPROVE / CAUTION / REJECT`). Antes de releases (`SHIP`) ou ao alterar `Dockerfile`, lockfiles, `.mcp.json` ou `hooks.json`, acione a skill `safe-anything` (`npx safe-anything .`) para auditar **segredos vazados, hardening de Dockerfile, CVEs em dependências (OSV.dev) e configs agênticas** (tokens em texto claro, MCPs sem pin, prompt injection/Unicode invisível em `SKILL.md`), complementando o Mantis.
