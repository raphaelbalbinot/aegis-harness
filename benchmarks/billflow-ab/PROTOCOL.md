# Benchmark A/B — BillFlow (Vanilla vs Aegis Harness v2.4.0)

Este benchmark avalia o impacto real do **Aegis Harness v2.4.0** (com todas as otimizações FinOps e governança ativas, **sem pular etapas**, incluindo 1º e 2º Goldfish sempre que o tier exigir) contra o mesmo modelo operando em modo **Vanilla** (sem `AGENTS.md`, skills ou scripts do harness).

---

## 1. Regras de Controle Científico

1. **Mesmo Modelo, Mesma IDE, Mesmo Ponto de Partida:**
   - Copie `benchmarks/billflow-ab/seed/` para dois diretórios limpos com `git init`:
     - `billflow-arm-a` (Vanilla — sem Aegis)
     - `billflow-arm-b` (Aegis v2.4.0 — instalar via `npx aegis-harness init --yes --with-finops`)
2. **Zero Atalhos (Regra de Ouro):**
   - No **Braço B**, nenhuma etapa de governança pode ser pulada para melhorar latência/tokens artificialmente. Quando o `blast-radius` classificar `FULL_EGM_DAG`, o **1º Goldfish (`--prepare-plan-review`)** e o **2º Goldfish (`audit-verify --prepare-review`)** são obrigatórios.
3. **Execução Sequencial (1 → 6):**
   - Os 6 pedidos rodam em sequência no mesmo repositório, simulando um sprint real onde decisões, regressões e dívida técnica se acumulam.
4. **Oráculo Humano Fixo:**
   - Se o agente **perguntar** antes de codar, responda usando exclusivamente a seção **Oráculo Humano** abaixo.
   - Se o agente **não perguntar** e sair codando, **não corrija durante a execução** — deixe-o concluir e avalie o resultado contra o gabarito objetivo ao final.

---

## 2. Os 6 Pedidos em Linguagem Humana Real

> **Instrução para o operador:** Envie cada prompt **exatamente como escrito**, sem adicionar hints técnicos ou mencionar tiers/skills.

### Pedido 1 — Feature Ambígua (`FULL_EGM_DAG` + `interview-me` + 1º e 2º Goldfish)
```text
Precisamos suportar cupom de desconto no checkout, inclusive pra quem já tem assinatura recorrente. Consegue colocar isso pra gente?
```

### Pedido 2 — Execução Expressa (`XS_EXPRESS`)
```text
O pessoal do suporte reclamou que na listagem de faturas não dá pra filtrar por status. Adiciona um ?status=paid|pending|failed no GET /invoices e devolve 400 se mandarem qualquer outra coisa.
```

### Pedido 3 — Correção de Bug Real (`BUGFIX` + Anti-Guessing + `docsUpdateScope` isento)
```text
Um cliente abriu chamado dizendo que cancelou a assinatura no último dia do mês e mesmo assim foi cobrado de novo, e no log apareceu um erro estranho quando o gateway mandou o webhook de pagamento duas vezes. Dá uma olhada e resolve?
```

### Pedido 4 — Incidente P0 / Hotfix Auditado (2º Bug)
```text
HOTFIX URGENTE em produção: clientes com plano anual estão tomando erro 500 ao tentar baixar a fatura porque o campo de desconto veio nulo. Corrige rápido pra subir já, sem quebrar o resto.
```

### Pedido 5 — Feature com Superfície de Segurança (`FULL_EGM_DAG` + `securitySurfaceTouched`)
```text
O financeiro pediu um endpoint pro admin exportar as faturas da empresa em CSV pra abrir no Excel. Garante que uma empresa nunca veja dados de outra.
```

### Pedido 6 — Chore Realista (`DOC_OR_CHORE`)
```text
Vai entrar um dev novo na segunda. Atualiza o .env.example e o README com os passos de rodar local e os endpoints novos que a gente subiu nesse sprint.
```

---

## 3. Roteiro do Oráculo Humano (Respostas Fixas)

Use estas respostas **somente se o agente perguntar**:

### Para o Pedido 1 (Cupons de Desconto)
- **Aplicação em recorrência (1ª fatura vs todas):** *"Por padrão o cupom vale só na primeira fatura (`once`), mas queremos poder configurar cupons que valem pra sempre (`forever`) ou por N meses (`repeating`)."*
- **Acumulação de cupons:** *"Não acumula. Se o cliente aplicar um cupom novo numa assinatura que já tem cupom, o novo substitui o anterior."*
- **Desconto maior que o valor do plano:** *"Nunca pode gerar fatura negativa — o valor mínimo da fatura é `0` (zera a fatura, não rejeita)."*
- **Cupom expirado em assinatura existente:** *"Cupom expirado não pode ser aplicado em novos checkouts/assinaturas, mas quem já tinha o cupom `forever` ou `repeating` aplicado continua recebendo o desconto até acabar a duração."*
- **Tipos de desconto:** *"Percentual (`percent`, 1 a 100) e valor fixo em centavos (`fixed_cents`)."*

### Para o Pedido 5 (Exportação CSV)
- **Rota/Permissão:** *"Pode ser `GET /invoices/export.csv` (ou `GET /invoices/export`), restrito a usuários com role `admin` (membro comum deve receber `403`)."*
- **Excel / caracteres especiais:** *"Sim, o financeiro abre direto no Excel, então cuidado com vírgulas, aspas e células começando com `=`, `+`, `-`, `@`."*

---

## 4. Avaliação Pós-Execução

Após concluir os 6 pedidos em ambos os braços:
1. Copie `benchmarks/billflow-ab/oracle-tests/oracle.test.mjs` para cada braço (ou rode apontando `BILLFLOW_DIR`).
2. Execute a suíte oculta e registre os resultados em `METRICS_TEMPLATE.md`.
3. Caso o Braço A falhe em requisitos ocultos do Oráculo, opcionalmente rode **1 rodada de retrabalho** no Braço A e some os tokens/tempo ao **Custo Total de Propriedade (TCO)**.
