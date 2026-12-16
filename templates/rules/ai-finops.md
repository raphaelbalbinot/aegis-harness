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
4. **Eficiência de Inferência & Zero Releitura:** evite chamadas redundantes de LLM para tarefas que código determinístico (regex, parser, AST) resolve com precisão; nunca releia arquivos inalterados já abertos na mesma sessão (exceto os listados em `changedSinceLastRun` ou editados externamente).
5. **Prefixo Estático, Dual-Slot `80K` & Encerramento Unificado:** mantenha blocos estáticos idênticos no topo dos prompts (`<!-- aegis:static-prefix-end -->`, regras, `ARCHITECTURE.md`, `THREAT_MODEL.md`) e dados dinâmicos (`issueId`, `HEAD`, diff/plano, `changedSinceLastRun`) sempre **após** o bloco estático; use `blast-radius.mjs --json --compact`, molde enxuto `aegis-builder` (`--hub-index`) reutilizado até `contextLimitTokens` (`80K` via `rotateSessionRecommended` em `aegis-commit.mjs` ou `/compact`), `aegis-goldfish` zero-contexto (sempre `invoke_subagent`, nunca `send_message`) e encerramento direto `audit-verify.mjs --prepare-review` (*fail-fast*, sem `npm test`/`audit:clean-code` avulsos redundantes antes) seguido de `aegis-commit.mjs --verify-goldfish <id>` para cortar peso base (`-41%`) e evitar crescimento quadrático $O(N^2)$ de `cache_read`.
