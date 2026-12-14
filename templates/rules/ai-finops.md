---
trigger: model_decision
description: Regras de pipelines de IA, LLMs, prompts, context caching seguro e telemetria FinOps.
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 🤖 Regras Modulares — IA, LLMs & FinOps

Carregue este módulo sempre que tocar em pipelines de IA, prompts, context caching ou telemetria de custo.

1. **Context Caching Seguro:** gerencie caches explícitos de LLMs exclusivamente no backend, com TTL curto dinâmico e desalocação garantida em bloco `try ... finally`.
2. **Segregação de Telemetria (`production` vs. `dev_and_test`):** quando rastrear custos/tokens, segregue `invoice_total`, `production`, `failed_and_retries` e `dev_and_test` com flag `is_test_account`.
3. **Prevenção de Prompt Injection (`CWE-74`):** separe estritamente instruções de sistema de dados fornecidos pelo usuário e valide saídas estruturadas com schema estrito (Zod/Pydantic).
4. **Eficiência de Inferência:** evite chamadas redundantes de LLM para tarefas que código determinístico (regex, parser, AST) resolve com precisão.
5. **Prefixo Estático & Higiene de `cache_read` (Elefante, Slices & Goldfish):** mantenha blocos estáticos idênticos no topo dos prompts (regras, `ARCHITECTURE.md`, `THREAT_MODEL.md`) e posicione dados dinâmicos (`issueId`, `timestamp`, `HEAD`, diff/plano) sempre **após** o bloco estático; use `blast-radius.mjs --json --compact` e sessões limpas por issue (`1 self limpo / issue` ou `/compact`) para evitar crescimento quadrático $O(N^2)$ de `cache_read`.
