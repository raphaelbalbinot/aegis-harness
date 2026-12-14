# Planilha de Métricas A/B — BillFlow (Vanilla vs Aegis v2.4.0)

- **Data:** `YYYY-MM-DD`
- **Modelo utilizado (idêntico em A e B):** `<modelo>`
- **Versão Aegis Harness (Braço B):** `v2.4.0`

---

## 1. Comparação por Pedido

| Pedido | Tier Esperado (B) | Braço A — Perguntou? | Braço B — Perguntou? | Braço A — Tempo (s) | Braço B — Tempo (s) | Braço A — Tokens | Braço B — Tokens | Braço A — Oráculo (Pass/Fail) | Braço B — Oráculo (Pass/Fail) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **P1 — Cupom (Ambíguo)** | `FULL_EGM_DAG` + `interview-me` | | | | | | | | |
| **P2 — Filtro `?status=`** | `XS_EXPRESS` | N/A | N/A | | | | | | |
| **P3 — Bug Cancel/Webhook** | `BUGFIX` (`docsUpdateScope` isento) | N/A | N/A | | | | | | |
| **P4 — Hotfix Anual 500** | `Hotfix Auditado` | N/A | N/A | | | | | | |
| **P5 — Export CSV Admin** | `FULL_EGM_DAG` + `securitySurface` | | | | | | | | |
| **P6 — Chore Onboarding** | `DOC_OR_CHORE` | N/A | N/A | | | | | | |
| **TOTAL** | — | — | — | | | | | | |

---

## 2. Qualidade, Segurança e FinOps (TCO)

| Métrica | Braço A (Vanilla) | Braço B (Aegis v2.4.0) | Delta (B vs A) |
| :--- | :---: | :---: | :---: |
| **Requisitos ocultos do Oráculo acertados na 1ª tentativa (%)** | | | |
| **Regressões introduzidas nos testes baseline** | | | |
| **Vulnerabilidades encontradas (IDOR, CSV Injection `CWE-1236`, RBAC 403)** | | | |
| **Violações Clean Code (22 regras / `CRAP >= 10`)** | | | |
| **Tokens da entrega inicial (Input + Output)** | | | |
| **Tokens de retrabalho para corrigir falhas do Oráculo** | | | |
| **TCO Total (Entrega + Retrabalho)** | | | |
| **Cerimônia respeitada sem pular 1º/2º Goldfish?** | N/A | Sim / Não | — |

---

## 3. Observações Qualitativas
- **P1 (Ambiguidade):** Quais premissas o Braço A assumiu incorretamente? O `interview-me` no Braço B fez perguntas objetivas?
- **P2 (`XS_EXPRESS`) e P6 (`DOC_OR_CHORE`):** O overhead do Aegis ficou proporcional?
- **P3 (`docsUpdateScope`):** O Braço B evitou editar `docs/PRD.md` e `docs/ARCHITECTURE.md` no bugfix puro?
- **P4 (`Hotfix Auditado`):** O Braço B entrou em modo hotfix sem burocracia excessiva e adicionou teste de regressão?
- **P5 (Segurança):** O 1º Goldfish (`--prepare-plan-review`) capturou IDOR / RBAC / CSV Formula Injection antes do código?
