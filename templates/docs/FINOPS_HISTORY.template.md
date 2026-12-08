# 💰 Histórico FinOps — {{PROJECT_NAME}} (`docs/FINOPS_HISTORY.md`)

Este documento centraliza o histórico real de consumo de tokens, tempo de máquina e custo equivalente em API (`US$` com *Prompt Caching*) das entregas do projeto (`issue` e `epic`).

## Como Registrar Medições (`.agents/scripts/aegis-commit.mjs` & `.agents/scripts/compare-roi.mjs`)

- **Pré-commit recomendado (`--with-finops`, sem reescrita de `HEAD`):** execute o commit autorizado via `node .agents/scripts/aegis-commit.mjs -m "<mensagem>"`. O wrapper contabiliza exclusivamente o delta de passos (`commit_n-1 → commit_n`) via *watermark* em `.git/aegis-finops-pending.json`, grava a telemetria bruta em `scratch/finops_history.jsonl`, renderiza a linha em `docs/FINOPS_HISTORY.md`, inclui o arquivo no staging e executa um único `git commit` limpo.
- **Fallback automático pós-commit (somente JSONL):** caso `git commit` seja invocado diretamente, o hook `.git/hooks/post-commit` executa `node .agents/scripts/compare-roi.mjs --post-commit --no-auto-sync` gravando apenas em `scratch/finops_history.jsonl` sem alterar o commit `HEAD`.
- **Renderização sob demanda / A/B:**

```powershell
# Re-renderizar a tabela docs/FINOPS_HISTORY.md a partir de scratch/finops_history.jsonl
node .agents/scripts/compare-roi.mjs --render-report

# Registrar entrega manual ou comparativo A/B no histórico contínuo
node .agents/scripts/compare-roi.mjs --aegis <conv-id-1,conv-id-2> --scenario issue --record
```

*(O motor varre recursivamente o `transcript.jsonl` da conversa pai + todos os subagentes filhos invocados via `invoke_subagent`, aplica precificação multi-provedor via `configs/finops-pricing.json` e persiste os dados brutos em `scratch/finops_history.jsonl`.)*

---

## Histórico Contínuo de Entregas

<!-- FINOPS-HISTORY:ROWS -->
| Data | Cenário | Entrega / Issue / Épico | Chamadas | Subagentes | Input Novo | Cache Hit % | Output | Custo Real (US$) | Defeitos | Tempo (s) | Desvios (%) | Testes |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
