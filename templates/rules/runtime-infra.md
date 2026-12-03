---
trigger: model_decision
description: Regras de infraestrutura, runtime serverless, workers, subprocessos, bancos de dados, storage e containers (Cloud Run / Kubernetes).
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# âš™ï¸ Regras Modulares â€” Infraestrutura, Runtime & PersistÃªncia

Carregue este mÃ³dulo sempre que tocar em APIs, workers, subprocessos, bancos de dados, storage ou containers (Cloud Run / Kubernetes).

1. **Zero Processamento Fantasma PÃ³s-Resposta:** nunca dispare tarefas em background sem `await` (*fire-and-forget*) que sobrevivam ao ciclo da requisiÃ§Ã£o sem fila/orquestrador dedicado.
2. **Arquitetura Stateless:** proibido armazenar estado de sessÃ£o, jobs ou locks concorrentes em memÃ³ria global do processo; externalize todo estado nas camadas de persistÃªncia definidas em `docs/ARCHITECTURE.md`.
3. **Limpeza DeterminÃ­stica & Desligamento Gracioso:** remova arquivos temporÃ¡rios (ex.: mÃ­dia, Ã¡udio, uploads) em bloco `finally` e trate sinais `SIGTERM`/`SIGINT`.
4. **AtualizaÃ§Ã£o da Arquitetura:** mudanÃ§as estruturais de contrato, schema ou fronteira de mÃ³dulo devem atualizar `docs/ARCHITECTURE.md` (ou ADR curto) antes da implementaÃ§Ã£o.
5. **Heterogeneidade de Escopo:** se uma demanda cruzar `> 2` eixos nÃ£o triviais ou misturar Infra com UI/DomÃ­nio, proponha desmembramento em issues atÃ´micas.
