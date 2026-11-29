# 🛡️ Regras Modulares — Segurança Shift-Left & Threat Model

Carregue este módulo sempre que `blast-radius` indicar `securitySurfaceTouched: true` (auth, OIDC, APIs/webhooks, permissões, persistência multi-tenant, subprocessos ou pipelines de IA).

1. **Shift-Left & Auto-Imunização (`mantis-advise` + `audit-verify --sync-threat`):** consulte `workspace/kb/THREAT_MODEL.md`, mantenha o hash `<!-- aegis-surface-hash: ... -->` sincronizado ao abrir novas rotas/serviços (*Alarme de Porta Nova*) e cite nominalmente os IDs `TM-*` aplicáveis no fechamento.
2. **Vacina Permanente (`Threat-to-Vaccine`):** toda nova ameaça `TM-*` (fora `TM-CORE-01..05`) identificada no dia a dia exige vínculo físico na coluna *Vacina Automática* com uma regra `rules/*.yml` (`ast-grep`) ou teste real em `tests/**` — o `audit-verify` bloqueia avisos apenas em texto.
3. **Auditoria Completa (`mantis-meta-agent`):** para revisões profundas de superfície de ataque ou campanhas defensivas, acione `mantis-meta-agent` (que orquestra os 17 estágios em `references/`).
4. **Análise Estruturada de Causa Raiz:** antes de remediações CWE complexas, concorrência crítica ou módulos `riskLevel: "HIGH"`, formule hipóteses concorrentes e colete evidências factuais antes de editar.
5. **Hardening Padrão:** validação estrita na borda, menor privilégio, zero interpolação de shell (`CWE-78`) e proteção contra traversal/SSRF.
