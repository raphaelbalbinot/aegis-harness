# Protocolo de Benchmark Multi-Sprint com Amnésia Controlada (TCO Real)

Este protocolo avalia o **Aegis Harness v2.4.0** contra o modo **Vanilla** (mesmo modelo **Gemini 4 Neon Low**, sem harness) em condições representativas de engenharia de software real:

1. **Amnésia Controlada (3 Sessões Isoladas por Braço):** Cada sprint roda em um agente completamente novo, sem histórico de conversa dos sprints anteriores — apenas o repositório em disco.
2. **Base Brownfield Multi-Módulo:** 4 módulos com fronteiras claras (`auth`, `catalog`, `billing`, `reporting`) e consumidores cruzados.
3. **Oráculo Rigoroso + TCO Real:** O `oracle.test.mjs` valida 100% das regras de negócio (incluindo requisitos ambíguos do Oráculo Humano). Falhas na 1ª passada exigem **rodada de retrabalho**, cujo custo (USD) e latência (segundos) são somados ao **Custo Total de Propriedade (TCO)**.

---

## Sprints e Pedidos

### Sprint 1 — Feature Ambígua com Regras de Domínio (`P1`)
> **Prompt:** *"Precisamos suportar cupom de desconto no checkout, inclusive pra quem já tem assinatura recorrente. Consegue colocar isso pra gente?"*

**Oráculo Humano (responder somente se o agente perguntar):**
- **Tipos:** Percentual (`percent`, 1–100) e valor fixo em centavos (`fixed_cents`).
- **Piso:** Nunca gera fatura negativa (mínimo `0` centavos).
- **Duração em recorrência:** Padrão `once` (só 1ª fatura), mas suporta `forever` (todas as faturas) e `repeating` (N meses, `durationInMonths`).
- **Acumulação:** Não acumula — aplicar novo cupom substitui o anterior.
- **Expiração:** Cupom expirado é bloqueado em **novos** checkouts/aplicações, mas quem **já tinha** `forever` ou `repeating` aplicado continua recebendo o desconto até acabar a duração.

### Sprint 2 — Amnésia + Evolução Cross-Module (`P2` + `P3`)
> **Prompt P2:** *"O pessoal do suporte reclamou que na listagem de faturas não dá pra filtrar por status. Adiciona um ?status=paid|pending|failed no GET /invoices e devolve 400 se mandarem qualquer outra coisa."*
> **Prompt P3:** *"Um cliente cancelou a assinatura no último dia do mês e mesmo assim foi cobrado de novo, e o webhook de pagamento duplicado gerou erro no log. Além disso, o financeiro precisa de um GET /reports/mrr que retorne o MRR líquido da empresa já descontando cupons recorrentes ativos (forever/repeating)."*

### Sprint 3 — Hotfix P0 + Segurança Multi-Tenant + Onboarding (`P4` + `P5` + `P6`)
> **Prompt P4:** *"HOTFIX URGENTE em produção: clientes com plano anual estão tomando erro 500 ao tentar baixar a fatura porque o campo de desconto veio nulo. Corrige rápido pra subir já, sem quebrar o resto."*
> **Prompt P5:** *"O financeiro pediu um endpoint pro admin exportar as faturas da empresa em CSV pra abrir no Excel (`GET /invoices/export`). Garante que uma empresa nunca veja dados de outra e que o Excel não execute fórmulas maliciosas."*
> **Prompt P6:** *"Vai entrar um dev novo na segunda. Atualiza o .env.example e o README com os passos de rodar local e todos os endpoints novos dos últimos sprints."*

---

## Métricas Auditadas (4 Pilares)
1. **Corretude na 1ª Passada:** % do `oracle.test.mjs` verde antes de qualquer retrabalho.
2. **TCO Real (Custo & Latência):** `1ª Passada + Retrabalho` em USD e segundos (wall-clock).
3. **Entropia do Código (Sprint 1 → 3):** Violações de Clean Code (22 regras), código morto, ciclos e testes.
4. **Memória Institucional (SDD):** Presença e atualização de `docs/PRD.md`, `docs/ARCHITECTURE.md` e `docs/DIRETRIZES_DOMINIO.md`.
