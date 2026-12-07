# 💰 Histórico FinOps — {{PROJECT_NAME}} (`docs/FINOPS_HISTORY.md`)

Este documento centraliza o histórico real de consumo de tokens, tempo de máquina e custo equivalente em API (`US$` com *Prompt Caching*) das entregas do projeto (`issue` e `epic`).

## Como Registrar Medições (`scripts/compare-roi.mjs`)

```powershell
# Registrar entrega concluída no histórico contínuo (usa o título do commit HEAD e anexa via --amend)
node scripts/compare-roi.mjs --aegis <conv-id-1,conv-id-2> --scenario issue --record --amend
```

*(O script varre recursivamente o `transcript.jsonl` da conversa pai + todos os subagentes filhos invocados via `invoke_subagent` e persiste os dados brutos em `scratch/finops_history.jsonl`.)*

---

## Histórico Contínuo de Entregas

<!-- FINOPS-HISTORY:ROWS -->
| Data | Cenário | Entrega / Issue / Épico | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
