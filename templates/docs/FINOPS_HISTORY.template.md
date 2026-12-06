# 💰 Histórico FinOps & ROI Real — {{PROJECT_NAME}} (`docs/FINOPS_HISTORY.md`)

Este documento centraliza o histórico real de consumo de tokens, custo equivalente em API (`US$` com *Prompt Caching*) e comparativos A/B (**Sem Aegis vs. Com Aegis**) em dois cenários:

1. **Issues Independentes (`issue`):** entregas isoladas (`XS_EXPRESS` ou `FULL_EGM_DAG`), medindo custo bruto + retrabalho até passar no mesmo gate externo.
2. **Épicos Inteiros (`epic`):** filas sequenciais de 4–8 issues encadeadas (Modo Orquestrador `1 self limpo/issue`), acompanhando a curva de custo por issue e a ausência de *Context Rot* / regressões cruzadas.

## Como Registrar Medições (`scripts/compare-roi.mjs`)

```powershell
# Nível 2 — Registrar uma issue ou épico concluído no histórico contínuo (custo zero de tokens no harness)
node scripts/compare-roi.mjs --aegis <conv-id-1,conv-id-2> --scenario issue --label "Issue #42 — Feature X" --defects 0 --record

# Nível 1 — Comparar experimento A/B pareado (Sem Aegis vs. Com Aegis) e gravar no histórico
node scripts/compare-roi.mjs --baseline <conv-sem-aegis> --aegis <conv-com-aegis> --scenario epic --label "Épico #50 (5 issues)" --record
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
