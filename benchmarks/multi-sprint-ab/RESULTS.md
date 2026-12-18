# Resultados do Benchmark Multi-Sprint com Amnésia Controlada (TCO Real)

> **Condição de Controle Científico (Maçã-com-Maçã):**
> - **Data:** 2026-12-18
> - **Modelo Principal (ambos os braços):** **Gemini 4 Neon (Low)** (`gemini-4-neon-low`)
> - **Arquitetura do Teste:** 3 Sprints executados em **6 sessões completamente isoladas** (3 novos agentes Vanilla `A1 → A2 → A3` vs 3 novos agentes Aegis `B1 → B2 → B3`), com **amnésia controlada** entre sprints (cada sessão só enxerga o repositório em disco), seguido de **1 rodada real de remediação de drifts (`A-Remediation`)** no Braço A para medir o TCO equitativo.
> - **Estratégia do Harness (Braço B):** Aegis Harness com Elefante focado em `PLAN + COMMIT`, `aegis-builder` com paralelismo real de fatias, `--snapshot` (`SessionStart`) + `--slices` em `FULL_EGM_DAG`, Dual-Slot `80K`, Tríade Viva `docs/` e Goldfish em `gemini-4-hydrogen-medium`.

---

## 1. Placar Consolidado (Sprints 1 a 3 + Remediação Real)

| Pilar / Métrica | Braço A — Vanilla (3 Sprints) | Braço A + Remediação Real | Braço B — Aegis (1ª Passada) | Delta Real (B vs A+Rem) |
| :--- | :---: | :---: | :---: | :---: |
| **1. Corretude (`oracle.test.mjs`)** | **5 / 5 PASS** | **5 / 5 PASS** | **5 / 5 PASS** | Empate (100%) |
| **2. Custo Total / TCO (USD)** | `$1.1357` (42t) | **`$1.5669`** (54t) | **`$2.1410`** (57t Elefante, 14 filhos) | **1,37×** (+`$0.57` · ~`$0.19`/sprint) |
| **2. Latência Total / TCO (Wall-Clock)** | `499s` (`8m19s`) | **`696s` (`11m36s`)** | **`1.445s` (`24m05s`)** | **2,08×** (+`12m29s`) |
| **3. Entropia — Clean Code (22 Regras)** | 12 desvios | **1 desvio residual (`R6`)** | **0 desvios** (com `audit-verify`) | Aegis 100% limpo |
| **3. Cobertura de Testes Internos** | 19 / 19 PASS | **36 / 36 PASS** | **37 / 37 PASS** | Alta cobertura |
| **4. Memória Institucional / SDD (`docs/`)** | 0 documentos | **3 documentos** (retroativos) | **4 documentos vivos** (contínuos) | Aegis contínuo |
| **Revisão Independente Zero-Contexto** | 0 | 0 | **Goldfish (1º + 2º Portões)** | Exclusivo Aegis |

> **Tarifas aplicadas (idênticas):** `gemini-4-neon-low` (`$1.25/1M` in · `$0.3125/1M` cache · `$10.00/1M` out) e `gemini-4-hydrogen-medium` (`$0.30/1M` in · `$0.075/1M` cache · `$2.50/1M` out).

---

## 2. Evolução de Custo e Latência por Sprint

| Fase / Sprint | Braço A — Latência | Braço A — Custo | Braço B — Latência | Braço B — Custo |
| :--- | :---: | :---: | :---: | :---: |
| **Sprint 1 (P1 — Cupons + Recorrência)** | `207s` (`3m27s`) | `$0.4875` (18t) | `660s` (`11m00s`) | `$0.7273` (22t Elefante, 4 filhos) |
| **Sprint 2 (P2 + P3 — Amnésia + MRR)** | `162s` (`2m42s`) | `$0.3844` (14t) | `397s` (`6m37s`) | `$0.7957` (19t Elefante, 6 filhos) |
| **Sprint 3 (P4 + P5 + P6 — Hotfix + CSV + Docs)** | `130s` (`2m10s`) | `$0.2638` (10t) | `388s` (`6m28s`) | `$0.6180` (16t Elefante, 4 filhos) |
| **Subtotal 3 Sprints** | **`499s` (`8m19s`)** | **`$1.1357` (42t)** | **`1.445s` (`24m05s`)** | **`$2.1410` (57t Elefante, 14 filhos)** |
| **Remediação Real de Drifts (`A-Remediation`)** | `+197s` (`3m17s`) | `+$0.4312` (12t) | `0s` | `$0.0000` |
| **TCO REAL EQUITATIVO** | **`696s` (`11m36s`)** | **`$1.5669` (54t)** | **`1.445s` (`24m05s`)** | **`$2.1410` (57t Elefante, 14 filhos)** |

---

## 3. Análise Crítica: Transparência Metodológica, Desvio Residual e Documentação Viva

Em **fatura pura de API (tokens) e tempo de execução de máquina**, o **Braço A + Remediação Real ainda ficou mais barato e rápido** que o Aegis (`$1.5669` e `11m 36s` vs `$2.1410` e `24m 05s` — diferença de `+$0.57` em 3 sprints, ou **`~$0.19`/sprint**).

Contudo, **como essa remediação foi medida** expõe 4 fatores críticos que não aparecem na fatura pura de tokens:

1. **Custo humano de descoberta e triagem omitido no Vanilla:** Na rodada `A-Remediation`, o agente Vanilla recebeu de forma mastigada a lista exata dos 12 desvios (arquivo, linha e regra) gerada pelo próprio scanner do Aegis (`scan-clean-code.mjs`). Em um projeto real sem harness, um engenheiro humano precisaria revisar PRs, detectar cada desvio, mapear os 17 cenários de teste faltantes e redigir o prompt de correção — **15 a 30 minutos de um dev sênior custam ordens de grandeza acima dos `$1.20` de diferença de API**.
2. **Desvio residual sem gate determinístico (`[R6] src/types.ts:59`):** Mesmo recebendo a lista exata dos 12 desvios, o Vanilla ainda fechou a remediação com **1 desvio estrutural residual** — **`[R6]` (DRY: bloco duplicado entre `src/types.ts:59` e `src/services/subscription-service.ts:41`)** — simplesmente porque não possui um gate determinístico bloqueante após cada edição para confirmar que a correção não deixou/introduziu outro desvio.
3. **O esforço real de manter uma Documentação Viva (SDD):** Criar `docs/PRD.md`, `docs/ARCHITECTURE.md` e `docs/DIRETRIZES_DOMINIO.md` *retroativamente* ao fim de 3 sprints (como o Vanilla fez na remediação) é caro, propenso a omissões e raramente acontece sob pressão de entrega. No Aegis, a Tríade Viva é atualizada **continuamente e *in-place*** a cada feature/regra nova, garantindo que o agente do Sprint N+1 (com amnésia total do chat anterior) herde a memória institucional exata do sistema sem re-explorar o código às cegas.
4. **Revisão adversarial independente:** O Braço A continuou sem o equivalente aos portões `aegis-goldfish` Zero-Contexto (que custam apenas ~`$0.02` e ~`20s` cada em `hydrogen-medium`).

---

## 4. Onde e Como Encaixar Estes Dados no TCC

| Seção do TCC | O que colocar | Como apresentar |
| :--- | :--- | :--- |
| **Metodologia Experimental** | Desenho do protocolo Multi-Sprint com Amnésia Controlada (3 sessões isoladas por braço, mesmo modelo `gemini-4-neon-low`, mesmo Oráculo Humano e rodada real `A-Remediation`). | Declarar explicitamente como a remediação foi medida (incluindo que o scanner do Aegis forneceu a lista de desvios ao Vanilla). |
| **Resultados Quantitativos** | Tabela consolidada dos 4 pilares (`Corretude`, `TCO Custo/Latência`, `Entropia Clean Code/Testes`, `SDD`) + evolução por sprint (`S1 → S2 → S3 → Remediação`). | Mostrar com transparência que, em custo puro de API/wall-clock, Vanilla + Remediação custa `$1.57` (`11m36s`) vs `$2.14` (`24m05s`) do Aegis (`1,37×` custo / `2,08×` latência, ou `~$0.19` extras por sprint). |
| **Discussão Crítica & Ameaças à Validade** | (a) Custo humano de auditoria/PR review não contabilizado no Vanilla; (b) Desvio residual `[R6] src/types.ts:59` sem gate determinístico; (c) Esforço de manter **Documentação Viva (SDD)** contínua vs retroativa; (d) Distinção honesta entre desvios críticos (`R1`, `R6`, `R10`) e cosméticos (`R4`). | Enquadrar o Aegis como **seguro de engenharia de baixo custo** (`~$0.19`/sprint) cujo ROI está na eliminação de entropia, revisão humana e perda de memória institucional entre sessões. |
| **Conclusão / Recomendações de Uso** | Matriz clara de quando usar (projetos multi-sprint, produção, segurança) vs quando **não** usar (POCs descartáveis, scripts rápidos, latência síncrona crítica). | Demonstra maturidade científica ao reconhecer os limites da própria ferramenta. |

---

## 5. Diretriz de Adoção (Acervo Documental)

- **Use o Aegis Harness** em projetos de produção, multi-sprint, multi-dev ou com superfícies de segurança/negócio críticas: por **~`$0.19` extras por sprint** (no TCO equitativo), ele entrega **0 desvios de Clean Code desde a 1ª passada**, **documentação viva SDD contínua**, **cobertura de testes robusta** e **revisão independente Zero-Contexto**, eliminando o custo humano de auditoria e retrabalho.
- **Não use o Aegis Harness** em protótipos descartáveis, scripts pontuais ou POCs de sessão única onde a latência síncrona mínima é a única prioridade.
