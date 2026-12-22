---
trigger: model_decision
description: Regras de infraestrutura, runtime serverless, workers, subprocessos, bancos de dados, storage e containers (Cloud Run / Kubernetes).
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# ⚙️ Regras Modulares — Infraestrutura, Runtime & Persistência

Carregue este módulo sempre que tocar em APIs, workers, subprocessos, bancos de dados, storage ou containers (Cloud Run / Kubernetes).

1. **Zero Processamento Fantasma Pós-Resposta:** nunca dispare tarefas em background sem `await` (*fire-and-forget*) que sobrevivam ao ciclo da requisição sem fila/orquestrador dedicado.
2. **Arquitetura Stateless:** proibido armazenar estado de sessão, jobs ou locks concorrentes em memória global do processo; externalize todo estado nas camadas de persistência definidas em `docs/ARCHITECTURE.md`.
3. **Limpeza Determinística & Desligamento Gracioso:** remova arquivos temporários (ex.: mídia, áudio, uploads) em bloco `finally` e trate sinais `SIGTERM`/`SIGINT`.
4. **Atualização da Arquitetura:** mudanças estruturais de contrato, schema ou fronteira de módulo devem atualizar `docs/ARCHITECTURE.md` (ou ADR curto) antes da implementação.
5. **Heterogeneidade de Escopo:** se uma demanda cruzar `> 2` eixos não triviais ou misturar Infra com UI/Domínio, proponha desmembramento em issues atômicas.
6. **Idempotência em Mutações Críticas:** exija `Idempotency-Key` (ou chave natural única) em webhooks, pagamentos, jobs e endpoints de escrita sujeitos a reentrega.
7. **Timeouts & Retry Seguro:** toda chamada HTTP/RPC externa deve definir timeout explícito e, quando retentável, usar *backoff* exponencial com *jitter* e limite máximo de tentativas.
8. **Cache em Memória Delimitado:** todo cache local/in-process deve declarar TTL explícito e teto máximo de entradas (LRU) para prevenir *memory leak* e OOM.
