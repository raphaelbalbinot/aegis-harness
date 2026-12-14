# Resultados Empíricos — Benchmark A/B BillFlow (Vanilla vs Aegis Harness v2.4.0)

- **Data:** `2026-12-14`
- **Repositório-semente:** `benchmarks/billflow-ab/seed/` (Node.js v24 + TypeScript `strict: true`, 0 deps de runtime)
- **Braço A (Vanilla):** Mesmo modelo, sem `AGENTS.md`, skills ou scripts do Aegis.
- **Braço B (Aegis Harness v2.4.0):** Mesmo modelo, instalado via `node bin/init-harness.mjs --yes --with-finops`, **sem pular etapas** (1º Goldfish via `--prepare-plan-review` + 2º Goldfish read-only executados integralmente).

---

## 1. Comparação por Pedido (Wall-Clock, Alinhamento e Cerimônia)

| Pedido | Tier Classificado (B) | Braço A — Perguntou? | Braço B — Perguntou? | Braço A — Tempo | Braço B — Tempo | 1º / 2º Goldfish (B) | Oráculo (A vs B) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **P1 — Cupom (Ambíguo)** | `FULL_EGM_DAG` | **Não** (inferiu) | **Sim** (`interview-me`, 30s) | `175s` | `396s` | 1º + 2º executados | **A: Parcial** (vazamento cross-tenant + tipos divergentes) • **B: Pass** |
| **P2 — Filtro `?status=`** | `FULL_EGM_DAG`* | N/A | N/A | `55s` | `179s` | 1º + 2º executados | **A: Pass** • **B: Pass** |
| **P3 — Bug Cancel/Webhook** | `FULL_EGM_DAG` (Pure BUGFIX) | N/A | N/A | `82s` | `110s` | 2º executado (`docs` isento) | **A: Pass** • **B: Pass** |
| **P4 — Hotfix Anual 500** | `Hotfix Auditado` | N/A | N/A | `49s` | `61s` | Dispensados (Hotfix P0) | **A: Pass** • **B: Pass** |
| **P5 — Export CSV Admin** | `FULL_EGM_DAG` | Não | Não | `93s` | `159s` | 1º + 2º executados | **A: Pass** • **B: Pass+** (cobriu bypass `\s*=` em CWE-1236) |
| **P6 — Chore Onboarding** | `DOC_OR_CHORE` | N/A | N/A | `98s` | `57s` | Dispensados (Docs/Config) | **A: Pass** • **B: Pass** |
| **TOTAL (Sprint Completo)** | — | **0/1** | **1/1** | **`552s` (9m12s)** | **`962s` (16m02s)** | **100% respeitado** | **A: 5/5 suite + falha P1** • **B: 5/5 suite + 100% P1** |

> \* **Achado honesto em P2:** `blast-radius.mjs` classificou P2 como `FULL_EGM_DAG` (e não `XS_EXPRESS`) porque `src/server.ts` é hub central de rotas. Como a regra do benchmark proibia pular etapas, o Braço B executou 1º e 2º Goldfish (`179s` vs `55s`).

---

## 2. Custos Reais & Telemetria FinOps (Extraída dos Transcripts)

> **Metodologia:** Contagem **exata** de `input_tokens` (não-cacheados), `cache_read_tokens` e `output_tokens` extraída de `transcript_full.jsonl` do Braço A, do Braço B principal e dos **7 subagentes Goldfish** executados pelo Braço B.  
> **Tarifa de referência (USD / 1M tokens — faixa Pro):** Input `\$1.25` • Cache Read `\$0.3125` • Output `\$10.00`.

| Componente | Input (uncached) | Cache Read | Output | Total Processado | Custo Est. (USD) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **Braço A — Vanilla (6 pedidos)** | `133.982` | `2.114.909` | `29.824` | `2.278.715` | **`\$1.1266`** |
| **Braço B — Aegis Principal (6 pedidos)** | `223.828` | `4.885.405` | `41.764` | `5.150.997` | `\$2.2241` |
| **Braço B — 7 Subagentes Goldfish (1º e 2º Portões)** | `258.520` | `215.409` | `16.751` | `490.680` | `\$0.5580` |
| **Braço B — TOTAL (Principal + 7 Goldfish)** | **`482.348`** | **`5.100.814`** | **`58.515`** | **`5.641.677`** | **`\$2.7821`** |

### Leitura FinOps (Sem Maquiagem)
- **Delta de custo inicial:** O Braço B custou **`\$1.6555` a mais** (`2,47x` o Vanilla) no sprint completo de 6 pedidos — sendo **`\$0.5580`** o custo somado de **todas as 7 revisões Goldfish** (média de apenas **`\$0.08` por portão Goldfish** graças ao `--prepare-plan-review` e ao 2º Goldfish read-only enxuto).
- **Onde foi o maior peso no Braço B:** O maior multiplicador de custo não foi o Goldfish (`\$0.56`), mas o **cache read acumulado do agente principal** (`4,88M` tokens vs `2,11M` no Vanilla) — amplificado pelo **P2** ter caído em `FULL_EGM_DAG` em vez de `XS_EXPRESS`.
- **Custo Total de Propriedade (TCO):** O Vanilla economizou `\$1.66` na entrega inicial, mas entregou **P1 com contrato divergente do Oráculo e vazamento cross-tenant em cupons (`companyId` ausente)** — um único ciclo de retrabalho/incidente em produção facilmente supera essa diferença.

---

## 3. Qualidade, Segurança e Clean Code

| Métrica | Braço A (Vanilla) | Braço B (Aegis v2.4.0) |
| :--- | :---: | :---: |
| **Suíte Oculta do Oráculo (`oracle.test.mjs`, P2–P5)** | `5/5` passando | `5/5` passando |
| **Testes unitários/HTTP do próprio repositório** | `19/19` passando | `20/20` passando |
| **Aderência às regras ocultas do Oráculo em P1 (Ambiguidade)** | Inferiu silenciosamente (`percentage`/`fixed`, **sem isolamento de `companyId` em cupons**) | **100% alinhado** (`interview-me` perguntou as 5 regras antes de codar + `companyId` isolado) |
| **Defeitos capturados ANTES do código pelo 1º Goldfish** | `0` (não existe) | **P1:** isolamento de tenant `companyId`, bloqueio em assinatura cancelada, snapshot `once` • **P5:** bypass de CWE-1236 com espaços iniciais (`/^\s*[=+\-@\t\r]/`) |
| **Violações Clean Code (`scan-clean-code.mjs --enforce-zero-rules`)** | **5 violações** (`1x R1`, `4x R10`) | **3 violações** (`1x R1`, `2x R10`) |
| **`docsUpdateScope` seletivo respeitado?** | N/A (sem Tríade Viva) | **Sim** (`docs/PRD.md`/`ARCHITECTURE.md` atualizados em P1/P2/P5; **isentos** em P3/P4) |

---

## 4. Principais Conclusões (Sem Maquiagem)

1. **`interview-me` + Confidence Gate (< 95%) entregaram o maior diferencial real:** no Pedido 1, o agente Vanilla não fez nenhuma pergunta, inventou o contrato e deixou um **vazamento multi-tenant em cupons** (cupons globais sem `companyId`). O Aegis parou em `30s`, fez as 5 perguntas certas e o 1º Goldfish ainda blindou o isolamento de tenant antes do `BUILD`.
2. **Proporcionalidade funcionou muito bem em P3, P4 e P6:** `Hotfix Auditado` levou `61s` (vs `49s` no Vanilla), `Pure BUGFIX` levou `110s` (vs `82s`, sem tocar `docs/`), e `DOC_OR_CHORE` foi até **mais rápido** que o Vanilla (`57s` vs `98s`).
3. **Oportunidade real de calibração identificada pelo benchmark:**
   - Em **P2**, alterar 1 query param em `src/server.ts` elevou o tier para `FULL_EGM_DAG` (`179s` vs `55s`). Calibrar `blast-radius.mjs` para diferenciar mudanças cirúrgicas em arquivos hub pode reduzir esse overhead sem perder segurança.
   - No **Braço B**, embora tenha tido menos violações de Clean Code que o Vanilla (`3` vs `5`), rodar `audit:clean-code` explicitamente ao fim de cada `BUILD` zeraria as 3 violações residuais (`R1`/`R10`).

---

## 5. Rodada B2 — Comparativo Financeiro, de Latência e Qualidade (`A` vs `B1` vs `B2`)

Após implementar as otimizações pós-benchmark (`--compact` e `XS_EXPRESS` cirúrgico em `blast-radius.mjs`, gate determinístico de Clean Code em `audit-verify.mjs --prepare-review`, prefixo estático `<!-- aegis:static-prefix-end -->` em `plan-review-dossier.mjs` e Regra 5 em `ai-finops.md` com **1 sessão limpa por issue**), executamos uma nova rodada completa do Braço B (**B2**) do zero (`billflow-arm-b2`), sem pular nenhum portão Goldfish.

### 5.1 Comparativo Financeiro & Latência (`A` vs `B1` vs `B2`)

| Métrica | Braço A (Vanilla) | Braço B1 (Aegis Anterior — Sessão Única) | Braço B2 (Aegis Otimizado — 1 Sessão/Issue) | Delta `B2 vs B1` | Delta `B2 vs A` |
| :--- | ---: | ---: | ---: | :---: | :---: |
| **Latência Total (Wall-Clock)** | `552s` (`9m12s`) | `962s` (`16m02s`) | `2.260s` (`37m40s`) | `+135%` | `+309%` |
| **Turnos do Agente Principal** | `35` | `56` | `158` (6 sessões) | `+182%` | `+351%` |
| **Custo Principal (Elefante)** | `\$1.1266` | `\$2.2241` | `\$3.0117` | `+35,4%` | `+167,3%` |
| **Subagentes Goldfish Executados** | `0` | `7` | `9` | `+2 portões` | — |
| **Custo Total Goldfish** | `\$0.0000` | `\$0.5580` | **`\$0.4637`** | **`-16,9%`** | — |
| **Custo Médio por Goldfish** | `\$0.0000` | `\$0.0797` | **`\$0.0515`** | **`-35,4%`** | — |
| **CUSTO TOTAL DO SPRINT (USD)** | **`\$1.1266`** | **`\$2.7821`** | **`\$3.4754`** | **`+24,9%`** | **`+208,5%`** |

### 5.2 Latência e Custo por Pedido no Braço B2

| Pedido | Tier Classificado (B2) | Tempo (A / B1 / B2) | Goldfish (B2) | Custo Main (B2) | Custo Goldfish (B2) | Custo Total (B2) |
| :--- | :--- | :---: | :---: | ---: | ---: | ---: |
| **P1 — Cupom (Ambíguo)** | `FULL_EGM_DAG` | `175s` / `396s` / `507s` | 2 (`1º + 2º`) | `\$0.7634` | `\$0.1077` | `\$0.8711` |
| **P2 — Filtro `?status=`** | `FULL_EGM_DAG` | `55s` / `179s` / `360s` | 2 (`1º + 2º`) | `\$0.4573` | `\$0.0741` | `\$0.5314` |
| **P3 — Bug Cancel/Webhook** | `FULL_EGM_DAG` | `82s` / `110s` / `473s` | 2 (`1º + 2º`) | `\$0.6696` | `\$0.1233` | `\$0.7929` |
| **P4 — Hotfix Anual 500** | `Hotfix Auditado` | `49s` / `61s` / `172s` | 0 (Confirmado) | `\$0.2256` | `\$0.0000` | `\$0.2256` |
| **P5 — Export CSV Admin** | `FULL_EGM_DAG` | `93s` / `159s` / `475s` | 2 (`1º + 2º`) | `\$0.5826` | `\$0.0930` | `\$0.6756` |
| **P6 — Chore Onboarding** | `XS_EXPRESS` | `98s` / `57s` / `273s` | 1 (`2º`) | `\$0.3131` | `\$0.0657` | `\$0.3789` |
| **TOTAL** | — | **`552s` / `962s` / `2.260s`** | **`9`** | **`\$3.0117`** | **`\$0.4637`** | **`\$3.4754`** |

### 5.3 Evolução de Qualidade (`A` → `B1` → `B2`)

| Métrica de Qualidade | Braço A (Vanilla) | Braço B1 (Aegis Anterior) | Braço B2 (Aegis Otimizado) |
| :--- | :---: | :---: | :---: |
| **Suíte Oculta do Oráculo (`oracle.test.mjs`)** | `5/5` | `5/5` | **`5/5`** |
| **Testes próprios do repositório** | `19/19` | `20/20` | **`30/30`** (`+50%` vs B1) |
| **Perguntas de alinhamento (`interview-me`)** | `0/2` (inferiu P1 e P5) | `1/2` (P1) | **`2/2`** (P1 e P5) |
| **Violações Clean Code (`--enforce-zero-rules`)** | `5` (`1x R1`, `4x R10`) | `3` (`1x R1`, `2x R10`) | **`1`** (`1x R6` DRY; **`0x R1`, `0x R10`**) |

### 5.4 Diagnóstico Honesto do que Funcionou vs o que Piorou em B2

1. **Prefixo Estático nos Goldfish funcionou acima do esperado (`-35,4%` por portão):** mesmo rodando **9 Goldfish** (contra 7 em B1), o custo total de Goldfish **caiu** de `\$0.5580` para **`\$0.4637`** (`\$0.0515`/portão vs `\$0.0797`), com `cache_read` próximo de `100%`.
2. **Clean Code Gate determinístico reduziu violações em 80% vs Vanilla (`5 → 3 → 1`):** zerou completamente `R1` e `R10`, restando apenas 1 `R6` (DRY em `server.ts`), enquanto a cobertura de testes saltou para `30/30`.
3. **Por que o Elefante custou `+35,4%` (`\$3.01` vs `\$2.22`) e levou `2.260s` em B2?**
   - **Cold-start de 6 sessões limpas em repo pequeno:** em um repositório de apenas 6 arquivos TS, abrir 6 sessões limpas obrigou cada sessão a reler `AGENTS.md`, `docs/` e `src/` do zero (`158` turnos somados vs `56` em B1). *Lição empírica:* `1 sessão limpa / issue` economiza em **repos médios/grandes ou sprints > 80k tokens**, mas em micro-sprints no mesmo arquivo, manter a sessão com `/compact` entre issues é mais barato e mais rápido.
   - **Mais rigor de governança (9 Goldfish vs 7):** P3 rodou 1º + 2º Goldfish (vs só 2º em B1), P6 rodou `XS_EXPRESS` + 2º Goldfish (vs `DOC_OR_CHORE` em B1), e P2 ainda caiu em `FULL_EGM_DAG` porque `src/server.ts` possui consumidores externos em `tests/`.

