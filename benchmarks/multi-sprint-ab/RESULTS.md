# Resultados do Benchmark Multi-Sprint com Amnésia Controlada (TCO Real)

> **Condição de Controle Científico (Maçã-com-Maçã):**
> - **Data:** 2026-12-17
> - **Modelo Principal (ambos os braços):** **Gemini 4 Neon (Low)** (`gemini-4-neon-low`)
> - **Arquitetura do Teste:** 3 Sprints executados em **6 sessões completamente isoladas** (3 novos agentes Vanilla `A1 → A2 → A3` vs 3 novos agentes Aegis `B1 → B2 → B3`), com **amnésia controlada** entre sprints (cada sessão só enxerga o repositório em disco), seguido de **1 rodada real de remediação de drifts (`A-Remediation`)** no Braço A para medir o TCO equitativo.
> - **Versão do Harness (Braço B):** Aegis Harness v2.4.0 (`e2c0d84` — Dual-Slot `80K`, `XS_EXPRESS`, `Hotfix P0`, `DOC_OR_CHORE`, Tríade Viva `docs/` e Goldfish em `gemini-4-hydrogen-medium`).

---

## 1. Placar Consolidado (Sprints 1 a 3 + Remediação Real)

| Pilar / Métrica | Braço A — Vanilla (3 Sprints) | Braço A + Remediação Real | Braço B — Aegis v2.4.0 (1ª Passada) | Delta Real (B vs A+Rem) |
| :--- | :---: | :---: | :---: | :---: |
| **1. Corretude (`oracle.test.mjs`)** | **5 / 5 PASS** | **5 / 5 PASS** | **5 / 5 PASS** | Empate (100%) |
| **2. Custo Total / TCO (USD)** | `$1.1357` (42t) | **`$1.5669`** (54t) | **`$3.0841`** (165t, 14 filhos) | **1,97×** (+`$1.52`) |
| **2. Latência Total / TCO (Wall-Clock)** | `499s` (`8m19s`) | **`696s` (`11m36s`)** | **`1.492s` (`24m52s`)** | **2,14×** (+`13m16s`) |
| **3. Entropia — Clean Code (22 Regras)** | 12 desvios | **1 desvio residual** | **0 desvios** | Aegis 100% limpo |
| **3. Cobertura de Testes Internos** | 19 / 19 PASS | **36 / 36 PASS** | **36 / 36 PASS** | Empate |
| **4. Memória Institucional / SDD (`docs/`)** | 0 documentos | **3 documentos** (retroativos) | **4 documentos vivos** (contínuos) | Aegis contínuo |
| **Revisão Independente Zero-Contexto** | 0 | 0 | **Goldfish (1º + 2º Portões)** | Exclusivo Aegis |

> **Tarifas aplicadas (idênticas):** `gemini-4-neon-low` (`$1.25/1M` in · `$0.3125/1M` cache · `$10.00/1M` out) e `gemini-4-hydrogen-medium` (`$0.30/1M` in · `$0.075/1M` cache · `$2.50/1M` out).

---

## 2. Evolução de Custo e Latência por Sprint

| Fase / Sprint | Braço A — Latência | Braço A — Custo | Braço B — Latência | Braço B — Custo |
| :--- | :---: | :---: | :---: | :---: |
| **Sprint 1 (P1 — Cupons + Recorrência)** | `207s` (`3m27s`) | `$0.4875` (18t) | `610s` (`10m10s`) | `$1.1908` (65t, 5 filhos) |
| **Sprint 2 (P2 + P3 — Amnésia + MRR)** | `162s` (`2m42s`) | `$0.3844` (14t) | `487s` (`8m07s`) | `$0.8969` (63t, 6 filhos) |
| **Sprint 3 (P4 + P5 + P6 — Hotfix + CSV + Docs)** | `130s` (`2m10s`) | `$0.2638` (10t) | `395s` (`6m35s`) | `$0.9964` (37t, 3 filhos) |
| **Subtotal 3 Sprints** | **`499s` (`8m19s`)** | **`$1.1357` (42t)** | **`1.492s` (`24m52s`)** | **`$3.0841` (165t, 14 filhos)** |
| **Remediação Real de Drifts (`A-Remediation`)** | `+197s` (`3m17s`) | `+$0.4312` (12t) | `0s` | `$0.0000` |
| **TCO REAL EQUITATIVO** | **`696s` (`11m36s`)** | **`$1.5669` (54t)** | **`1.492s` (`24m52s`)** | **`$3.0841` (165t, 14 filhos)** |

---

## 3. Análise Crítica: Por Que o Custo Real da Remediação Ainda Subestima o Custo do Vanilla

A rodada `A-Remediation` custou **`$0.4312`** e **`3m 17s`** de LLM, elevando o Vanilla para **`$1.5669` (`11m 36s`)** — reduzindo a diferença para o Aegis para apenas **1,97× em custo (`+$1.52` em 3 sprints, ou `~$0.50`/sprint)** e **2,14× em latência**.

Contudo, **mesmo essa medição real ainda é favorável ao Vanilla**, por três fatores que não entram na fatura de tokens:
1. **Custo humano de descoberta e triagem (o fator dominante):** Na remediação acima, entregamos ao agente Vanilla a lista exata dos 12 desvios (arquivo, linha e regra) gerada pelo próprio scanner do Aegis. Sem o Aegis, um engenheiro humano precisaria revisar PRs, detectar os 12 desvios, mapear os 17 cenários de teste faltantes e especificar a documentação SDD — **30 minutos de um dev sênior custam ordens de grandeza acima dos `$1.52` de diferença**.
2. **Desvio residual sem gate automático:** Mesmo recebendo a lista mastigada, o Vanilla ainda terminou a remediação com **1 desvio residual de Clean Code** (vs **0** no Aegis) por não possuir gate bloqueante determinístico.
3. **Sem revisão adversarial independente:** O Braço A continuou sem o equivalente aos portões `aegis-goldfish` Zero-Contexto.

---

## 4. Diretriz de Adoção (Acervo Documental)

- **Use o Aegis Harness** em projetos de produção, multi-sprint, multi-dev ou com superfícies de segurança/negócio críticas: por **~`$0.50` extras por sprint** (no TCO equitativo), ele entrega **0 desvios de Clean Code desde a 1ª passada**, **documentação viva SDD contínua**, **cobertura de testes robusta** e **revisão independente Zero-Contexto**, eliminando o custo humano de auditoria e retrabalho.
- **Não use o Aegis Harness** em protótipos descartáveis, scripts pontuais ou POCs de sessão única onde a latência síncrona mínima é a única prioridade.
