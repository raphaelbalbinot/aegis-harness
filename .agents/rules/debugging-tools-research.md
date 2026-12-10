---
trigger: model_decision
description: Regras de Anti-Guessing (5 fases de debugging), busca estrutural ast-grep, invariantes PBT/mutação, ferramentas e pesquisa técnica externa.
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# 🔍 Regras Modulares — Anti-Guessing, Ferramentas & Pesquisa Externa

Carregue este módulo ao investigar bugs, fazer refatorações estruturais/cross-module ou consultar documentação externa.

1. **Anti-Guessing (5 Fases de Debugging):** nunca remende no chute. Em bugs ou falhas, siga: (1) isolar sintoma vs. causa; (2) formular `≥ 2` hipóteses concorrentes; (3) coletar evidência factual (leitura/AST/runtime, sem editar); (4) checar `blast-radius`; (5) convergir em BDD/TDD.
2. **Ferramenta na Camada Certa:** use `knip` para código morto quando disponível na stack; para UI/DOM/Console/Network, siga `.agents/rules/web-frontend.md` (`chrome-devtools-mcp`).
3. **Busca Estrutural AST (`ast-grep`) antes de Grep Cego:** use `ast-grep run -p '<pattern>' -l <lang>` para mapear assinaturas, hooks, chamadas inseguras e refatorações (`--rewrite`) preservando semântica. Nunca faça grep textual cego nem leia arquivos inteiros de centenas de linhas quando um padrão AST pontual isolar o alvo com economia drástica de tokens (consulte `references/ast-grep-structural-search.md` em `engineering-craft`).
4. **Empacotamento de Contexto (`Repomix`):** acione `npx repomix --compress` apenas sob demanda em fatias macro, refatorações cross-module ou novos domínios (nunca a cada turno).
5. **Pesquisa Externa & Trava de Confrontação:** ao consultar documentação externa (via `search_web` ou MCP de busca equivalente) com termos exatos de versão, **confronte obrigatoriamente** com as skills/docs locais; havendo divergência, **pare e pergunte ao usuário** antes de adotar a versão da web.
6. **Pesquisa Profunda Multi-Agente (`deep-research`):** para levantamentos amplos, comparações arquiteturais, ADRs complexos ou decisões que exijam múltiplas fontes primárias antes do `PLAN`, acione a skill `deep-research` sob demanda (não use para consultas simples de um único fato).
7. **Invariantes de Property & Mutation Testing em Código Crítico:** em lógica de domínio, finanças, segurança e codecs, formalize invariantes (round-trip, idempotência, conservação) via Property-Based Testing (`fast-check` / `Hypothesis`). Ao receber mutantes sobreviventes de `templates/scripts/aegis-diff-mutator.mjs`, extermine-os adicionando asserções para os casos de borda reais revelados — sendo expressamente proibido adulterar testes (*test tampering*, `.skip`, apagar asserções; consulte `references/property-and-mutation-testing.md`).
