---
trigger: model_decision
description: Regras de pipelines de IA, LLMs, prompts, context caching seguro e telemetria FinOps.
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# ðŸ¤– Regras Modulares â€” IA, LLMs & FinOps

Carregue este mÃ³dulo sempre que tocar em pipelines de IA, prompts, context caching ou telemetria de custo.

1. **Context Caching Seguro:** gerencie caches explÃ­citos de LLMs exclusivamente no backend, com TTL curto dinÃ¢mico e desalocaÃ§Ã£o garantida em bloco `try ... finally`.
2. **SegregaÃ§Ã£o de Telemetria (`production` vs. `dev_and_test`):** quando rastrear custos/tokens, segregue `invoice_total`, `production`, `failed_and_retries` e `dev_and_test` com flag `is_test_account`.
3. **PrevenÃ§Ã£o de Prompt Injection (`CWE-74`):** separe estritamente instruÃ§Ãµes de sistema de dados fornecidos pelo usuÃ¡rio e valide saÃ­das estruturadas com schema estrito (Zod/Pydantic).
4. **EficiÃªncia de InferÃªncia:** evite chamadas redundantes de LLM para tarefas que cÃ³digo determinÃ­stico (regex, parser, AST) resolve com precisÃ£o.
