# 💰 Histórico FinOps — {{PROJECT_NAME}} (`docs/FINOPS_HISTORY.md`)

Este documento centraliza o histórico real de consumo de tokens, tempo de máquina e custo equivalente em API (`US$` com *Prompt Caching*) das entregas do projeto (`issue` e `epic`).

## Como Registrar Medições (`scripts/compare-roi.mjs`)

- **Automático pós-commit (padrão):** o hook `.git/hooks/post-commit` executa `node scripts/compare-roi.mjs --post-commit --no-auto-sync` após cada commit, contabilizando exclusivamente o delta de passos (`commit_n-1 → commit_n`) via *watermark* em `.git/aegis-finops-pending.json`.
- **Manual / A/B:**

```powershell
# Registrar entrega manual ou comparativo A/B no histórico contínuo
node scripts/compare-roi.mjs --aegis <conv-id-1,conv-id-2> --scenario issue --record
```

*(O script varre recursivamente o `transcript.jsonl` da conversa pai + todos os subagentes filhos invocados via `invoke_subagent`, aplica precificação multi-provedor via `configs/finops-pricing.json` e persiste os dados brutos em `scratch/finops_history.jsonl`.)*

---

## Histórico Contínuo de Entregas

<!-- FINOPS-HISTORY:ROWS -->
| Data | Cenário | Entrega / Issue / Épico | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
