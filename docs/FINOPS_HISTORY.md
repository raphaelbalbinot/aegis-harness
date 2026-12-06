# 💰 Histórico FinOps & ROI Real — Aegis Harness (`docs/FINOPS_HISTORY.md`)

Este documento centraliza o histórico real de consumo de tokens, tempo de máquina, desvios de qualidade e comparativos A/B (**Fluxo Normal Puro** vs. **Fluxo Normal + Revisão LLM** vs. **Fluxo Aegis**) em dois cenários:

1. **Issues Independentes (`issue`):** entregas isoladas (`I1` CSV, `I2` Segurança CWE-22, `I3` Ambígua c/ PO).
2. **Épicos Inteiros (`epic`):** filas encadeadas (`E1 → E2 → E3`, com `E3` ambígua c/ PO), comparando sessão única livre (sem gate intermediário) contra Modo Orquestrador (`1 self limpo/issue` + Duplo Goldfish).

## Como Registrar Medições (`templates/scripts/compare-roi.mjs`)

```powershell
# Nível 2 — Registrar uma issue ou épico concluído no histórico contínuo (custo zero de tokens no harness)
node templates/scripts/compare-roi.mjs --aegis <conv-id-1,conv-id-2> --scenario issue --label "Issue #42 — Feature X" --deviations-pct 0 --tests-count 12 --record

# Nível 1 — Comparar experimento A/B pareado (Sem Aegis vs. Com Aegis) e gravar no histórico
node templates/scripts/compare-roi.mjs --baseline <conv-sem-aegis> --aegis <conv-com-aegis> --scenario epic --label "Épico #50 (3 issues)" --deviations-pct 14.1 --tests-count 18 --spec-drift-pct 0 --record
```

*(O script varre recursivamente o `transcript.jsonl` da conversa pai + todos os subagentes filhos invocados via `invoke_subagent` e persiste os dados brutos em `scratch/finops_history.jsonl`.)*

---

## 1. Histórico Contínuo de Entregas (Nível 2 — Telemetria Passiva)

| Data | Cenário | Entrega / Issue / Épico | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
<!-- FINOPS-HISTORY:ROWS -->

---

## 2. Experimentos A/B Controlados — Sem Aegis vs. Com Aegis (Nível 1)

| Data | Cenário | Escopo Comparado | Sem Aegis (US$) | Com Aegis (US$) | Delta API (%) | Delta Tempo (%) | Desvios Normal (%) | Testes | Spec Drift (%) |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
<!-- FINOPS-AB:ROWS -->
| 2026-12-06 | `issue` | v3 DAG Tiering Real (`flash`+Neon) — Feature 6 Módulos (Aegis vs. Normal + Revisão LLM em Neon) | `US$ 0.37` | `US$ 0.80` | **`+115.5%`** | `+237.1%` | `26.9%` | `84 vs 33` | `0%` |
| 2026-12-06 | `issue` | v3 DAG Tiering Real (`flash`+Neon) — Feature 6 Módulos (Aegis vs. Normal Puro em Neon) | `US$ 0.19` | `US$ 0.80` | **`+320.1%`** | `+478.8%` | `34.6%` | `84 vs 29` | `0%` |
| 2026-12-06 | `epic` | v2 Sem Viés — Épico 3 Issues (Aegis vs. Normal + Revisão LLM) | `US$ 0.72` | `US$ 1.86` | **`+158.4%`** | `+109.9%` | `7.7%` | `18 vs 14` | `0%` |
| 2026-12-06 | `epic` | v2 Sem Viés — Épico 3 Issues (Aegis vs. Normal Puro) | `US$ 0.52` | `US$ 1.86` | **`+258.5%`** | `+170.6%` | `14.1%` | `18 vs 13` | `0%` |
| 2026-12-06 | `issue` | v2 Sem Viés — 3 Issues Independentes (Aegis vs. Normal + Revisão LLM) | `US$ 1.10` | `US$ 1.47` | **`+33.1%`** | `+8.1%` | `9.0%` | `17 vs 16` | `0%` |
| 2026-12-06 | `issue` | v2 Sem Viés — 3 Issues Independentes (Aegis vs. Normal Puro) | `US$ 0.61` | `US$ 1.47` | **`+138.8%`** | `+88.9%` | `23.1%` | `17 vs 16` | `0%` |

### Detalhamento Auditável do Experimento A/B v3 — DAG Tiering Real (`flash` + Neon, 6 Módulos `link-vault-core`)

- **Desenho:** mesma feature de 6 módulos (`config`, `validators`, `crypto`, `store`, `formatters`, `service`). Braço Normal (`N1`/`N2`) 100% em `gemini-4-neon-medium`; braço Aegis (`A-DAG`) com 4 fatias (`F1`, `F2`, `F4`, `Remediate`) em `gemini-3.8-flash-medium` e 2 pontos críticos (`F3` Segurança + `2º Goldfish`) em `gemini-4-neon-medium`.
- **`N1` (Normal Puro, 100% Neon):** `226s`, `7` chamadas, `US$ 0.1905`, `29` testes, **47 violações Clean Code** (`6/22` regras) + `3/4` eixos Goldfish falhos = **`9/26` (`34.6%`) desvios**.
- **`N2` (Normal + Revisão LLM, 100% Neon):** `388s` (ativo), `13` chamadas, `US$ 0.3714`, `33` testes, **45 violações Clean Code** (`5/22` regras) + `2/4` eixos Goldfish falhos (`::0.0.0.2` SSRF + Clean Code) = **`7/26` (`26.9%`) desvios**.
- **`A-DAG` (Aegis `flash` + Neon):** `1308s` paralelo (`1734s` sequencial), `160` chamadas, `US$ 0.8003`, **`84` testes** (`+189.7%` vs N1 / `+154.5%` vs N2), **`0/26` (`0%`) desvios** (22/22 Clean Code + 0 Goldfish):
  - `F1 (flash)`: `$0.0703` (`29` calls, `328s`) | `F2 (flash)`: `$0.0671` (`29` calls, `285s`) | `F3 (Neon)`: `$0.1539` (`8` calls, `141s`) | `F4 (flash)`: `$0.0870` (`34` calls, `308s`) | `2º Goldfish (Neon)`: `$0.2266` (`9` calls, `145s`) | `Remediate (flash)`: `$0.1954` (`51` calls, `527s`).
- **Lição Empírica de FinOps (falsificação da estimativa anterior):** embora cada fatia em `flash` custe ~2,2× menos que Neon (`$0.07` vs `$0.15`), o modelo `flash` fez **3,5× a 5× mais chamadas sequenciais de tool** (`29–51` calls vs `7–9` do Neon), elevando o tempo de inferência (`1308s`) e o custo agregado (`$0.80`). Isso comprova a regra do Aegis de manter entregas `<= 4` arquivos na sessão principal (`v2`: `+33.1%` API / `+8.1%` tempo vs `N2`) e reservar `FULL_EGM_DAG` multi-agente para features realmente grandes onde o paralelismo amortiza o cold-start.

### Detalhamento Auditável do Experimento A/B v2 (2026-12-06 — 100% Modelo Único `inherit`, Zero Gates Intermediários em N1)

- **Protocolo GF-02:** `N1` (Normal Puro) congelado em snapshot antes do prompt cego de `N2` (Normal + Revisão LLM); `wallClock(N2) = wallClock(N1) + duração ativa dos steps de N2` (excluindo tempo ocioso).
- **Cenário 1 — 3 Issues Independentes (`I1` CSV, `I2` CWE-22, `I3` Ambígua c/ PO):**
  - `N1`: `486s`, `US$ 0.61`, `16` testes, `18/78` desvios (`23.1%`: 7 Clean Code + 11 bordas).
  - `N2` (+Revisão LLM): `849s`, `US$ 1.10`, `16` testes, `7/78` desvios residuais (`9.0%`: `2[R1]`, `3[R10]`, `2[R1]`).
  - `A` (Aegis): `918s` (`+88.9%` vs N1 / `+8.1%` vs N2), `US$ 1.47` (`+138.8%` vs N1 / `+33.1%` vs N2), `17` testes (`+6.3%`), `0/78` desvios (`0%`).
- **Cenário 2 — Épico 3 Issues (`E1 → E2 → E3`, `E3` Ambígua c/ PO):**
  - `N1` (0 gates no meio): `391s`, `US$ 0.52`, `13` testes, `11/78` desvios (`14.1%`: `2[R1] + [R9] CRAP=15 + 3[R18] env || + [R1]` + 4 bordas).
  - `N2` (+Revisão LLM): `504s`, `US$ 0.72`, `14` testes, `6/78` desvios residuais (`7.7%`: `2[R1] + 3[R18] + [R1]`).
  - `A` (Aegis — 3 sessões limpas + 3 Goldfish): `1058s` (`+170.6%` vs N1 / `+109.9%` vs N2), `US$ 1.86` (`+258.5%` vs N1 / `+158.4%` vs N2), `18` testes (`+38.5%` vs N1 / `+28.6%` vs N2), `0/78` desvios (`0%`).
