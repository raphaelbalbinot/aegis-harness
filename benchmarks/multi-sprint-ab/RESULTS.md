# Resultados do Benchmark Multi-Sprint com Amnésia Controlada (TCO Real — Rodada `Helium v3`)

> **Condição de Controle Científico (Maçã-com-Maçã — Tabela Atual de Preços):**
> - **Data da Rodada Oficial Atual:** 2026-12-19 (`Helium v3`, commit `7337576` + regra do 2º Goldfish pelo Elefante)
> - **Modelo Principal (ambos os braços):** **Gemini 4 Neon (Low)** (`gemini-4-neon-low`)
> - **Tarifas aplicadas (idênticas nos dois braços):** `gemini-4-neon-low` (`$3.00/1M` in · `$0.15/1M` cache [95% off] · `$15.00/1M` out) e `gemini-helium-medium` (`$1.50/1M` in · `$0.075/1M` cache [95% off] · `$7.50/1M` out).
> - **Arquitetura do Teste:** 3 Sprints executados em **6 sessões completamente isoladas** (3 agentes Vanilla `A1 → A2 → A3` vs. 3 agentes Aegis `B1 → B2 → B3`), com **amnésia controlada** entre sprints (cada sessão só enxerga o repositório em disco), seguido de **1 rodada real de remediação de drifts (`A-Remediation`)** no Braço A para medir o TCO equitativo.
> - **Estratégia do Harness (Braço B — `Helium v3`):** Elefante focado em `PLAN + 2º Goldfish + COMMIT`, Dual-Slot quente `builderFlash` (`gemini-helium-medium`, teto `100K`) + `builderInherit` (`gemini-4-neon-low`, teto `80K`), Tríade Viva `docs/` contínua e **100% dos Portões Goldfish em `Neon`** (0 bloqueios).

---

## 1. Placar Consolidado por Épico (3 Sprints + Remediação Real)

| Pilar / Métrica | Braço A — Vanilla (3 Sprints) | Braço A + Remediação Real | **Braço B — Aegis (`Helium v3`, 1ª Passada)** | Delta Real (`B` vs. `A+Rem`) |
| :--- | :---: | :---: | :---: | :---: |
| **1. Corretude (`oracle.test.mjs`)** | **5 / 5 PASS** | **5 / 5 PASS** | **5 / 5 PASS** | Empate (100%) |
| **2. Custo Total de API / Épico (USD)** | ~`$1.43` *(42t)* | **~`$1.97`** *(54t)* | **`$4.3452`** *(74t Elefante, 11 filhos)* | **2,2×** (`+$2.38` · ~`$0.79`/sprint) |
| **2. Latência Total de Máquina (Wall-Clock)** | `499s` (`8m19s`) | **`696s` (`11m36s`)** | **`1.564s` (`26m04s`)** | **2,25×** (`+14m28s`) |
| **3. Entropia — Clean Code (22 Regras)** | 12 desvios | **1 desvio residual (`R6`)** | **0 desvios** *(15 arquivos)* | **Aegis 100% limpo** |
| **3. Cobertura de Testes Internos** | `19 / 19 PASS` | `36 / 36 PASS` | **`32 / 32 PASS`** | Alta cobertura desde a 1ª passada |
| **4. Memória Institucional / SDD (`docs/`)** | 0 documentos | 3 documentos *(retroativos)* | **4 documentos vivos** *(contínuos)* | **Aegis contínuo** |
| **Revisão Independente Zero-Contexto** | 0 | 0 | **1º + 2º Goldfish em `Neon`** *(0 bloqueios)* | **Exclusivo Aegis** |

> **Composição do custo no Braço B (`Helium v3`):** `$3.6123` em `gemini-4-neon-low` (`657k` in · `4,31M` cache · `66,3k` out — ~83% do total) + `$0.7329` em `gemini-helium-medium` (`215k` in · `1,83M` cache · `36,5k` out — ~17% do total).

---

## 2. Evolução de Custo e Latência por Sprint (Tabela Atual)

| Fase / Sprint | Braço A — Latência | Braço A — Custo *(reprecificado)* | Braço B (`Helium v3`) — Latência | Braço B (`Helium v3`) — Custo |
| :--- | :---: | :---: | :---: | :---: |
| **Sprint 1 (P1 — Cupons + Recorrência)** | `207s` (`3m27s`) | ~`$0.61` (18t) | `586s` (`9m46s`) | `$1.6104` (25t Elefante, 4 filhos) |
| **Sprint 2 (P2 + P3 — Amnésia + MRR)** | `162s` (`2m42s`) | ~`$0.49` (14t) | `603s` (`10m03s`) | `$1.7418` (25t Elefante, 5 filhos) |
| **Sprint 3 (P4 + P5 + P6 — Hotfix + CSV + Docs)** | `130s` (`2m10s`) | ~`$0.33` (10t) | `375s` (`6m15s`) | `$0.9930` (24t Elefante, 2 filhos) |
| **Subtotal 3 Sprints** | **`499s` (`8m19s`)** | **~`$1.43` (42t)** | **`1.564s` (`26m04s`)** | **`$4.3452` (74t Elefante, 11 filhos)** |
| **Remediação Real de Drifts (`A-Remediation`)** | `+197s` (`3m17s`) | +~`$0.54` (12t) | `0s` | `$0.0000` |
| **TCO REAL EQUITATIVO (Épico)** | **`696s` (`11m36s`)** | **~`$1.97` (54t)** | **`1.564s` (`26m04s`)** | **`$4.3452` (74t Elefante, 11 filhos)** |

---

## 3. O "Custo Escondido" e o Regime Operacional: 1 Issue Síncrona vs. Planejamento em Épicos

Em **fatura pura de API e tempo de máquina**, o Braço B (`Helium v3`) custa `+$2.38` extras no épico inteiro (`~$0.79`/sprint) e leva `+14m28s` a mais que o Vanilla + Remediação. Contudo, a análise de TCO real expõe um **regime operacional decisivo** (independente de faixa salarial ou moeda):

1. **Modo Síncrono (1 issue por vez, desenvolvedor aguardando a tela):** se o engenheiro fica bloqueado esperando o agente concluir uma issue isolada, a latência extra de máquina (`+14m28s` no épico) converte-se em tempo humano ocioso e troca de contexto — corroendo rapidamente o ganho do harness.
2. **Modo Assíncrono (Planejamento em Épicos):** o **humano participa ativamente de todo o planejamento** (alinhamento de requisitos, *Confidence Gate* ≥ 95%, decomposição do épico em issues coesas e decisões arquiteturais), delega a execução de `BUILD + VERIFY` em segundo plano — liberando-se para outra atividade de alto valor enquanto o agente executa o épico sob trilhos determinísticos — e **ao final revisa e aprova o que foi implementado**.
3. **Curva Paramétrica de *Break-Even* (sem fixar salário):** como o diferencial de API é mínimo (`+$2.38` por épico de 3 sprints), para **qualquer** valor-hora realista de engenharia o ponto de equilíbrio ocorre assim que o harness poupa poucos minutos de triagem, *code review* manual, caça a desvios residuais (`[R6]`) e reconstrução retroativa de documentação sob amnésia.

---

## 4. Transparência Metodológica & Diretriz de Adoção

* **Por que a medição de API ainda favorece o Vanilla:** (a) na rodada `A-Remediation`, o Vanilla recebeu pronta a lista exata dos 12 desvios gerada pelo próprio *scanner* do Aegis (omitindo o tempo humano de descoberta); (b) mesmo assim, sem gate determinístico, fechou com **1 desvio residual (`[R6]`)**; (c) documentação viva contínua (`docs/`) evita perda de memória institucional entre sessões com amnésia; e (d) o Braço A não possui revisão adversarial independente Zero-Contexto (`Goldfish` em `Neon`).
* **Quando usar o Aegis Harness:** projetos de produção, multi-sprint, multi-dev ou com superfícies críticas de negócio/segurança operados em **ciclos de épicos** com planejamento humano ativo e execução assíncrona.
* **Quando NÃO usar:** protótipos descartáveis, scripts pontuais ou sessões síncronas curtas onde a latência imediata é a única prioridade.
