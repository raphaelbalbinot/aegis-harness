---
trigger: model_decision
description: Regras de Anti-Guessing (5 fases de debugging), ferramentas AST/dead-code (ast-grep, knip, Repomix) e pesquisa técnica externa.
---

<!-- aegis:managed — NÃO edite diretamente; grave customizações do projeto e /learn em .agents/rules/project-*.md -->
# ðŸ” Regras Modulares â€” Anti-Guessing, Ferramentas & Pesquisa Externa

Carregue este mÃ³dulo ao investigar bugs, fazer refatoraÃ§Ãµes estruturais/cross-module ou consultar documentaÃ§Ã£o externa.

1. **Anti-Guessing (5 Fases de Debugging):** nunca remende no chute. Em bugs ou falhas, siga: (1) isolar sintoma vs. causa; (2) formular `â‰¥ 2` hipÃ³teses concorrentes; (3) coletar evidÃªncia factual (leitura/AST/runtime, sem editar); (4) checar `blast-radius`; (5) convergir em BDD/TDD.
2. **Ferramenta na Camada Certa:** use `ast-grep` para refatoraÃ§Ãµes estruturais e `knip` para cÃ³digo morto quando disponÃ­veis na stack; para UI/DOM/Console/Network, siga `.agents/rules/web-frontend.md` (`chrome-devtools-mcp`).
3. **Empacotamento de Contexto (`Repomix`):** acione `npx repomix --compress` apenas sob demanda em fatias macro, refatoraÃ§Ãµes cross-module ou novos domÃ­nios (nunca a cada turno).
4. **Pesquisa Externa & Trava de ConfrontaÃ§Ã£o:** ao consultar documentaÃ§Ã£o externa (via `search_web` ou MCP de busca equivalente) com termos exatos de versÃ£o, **confronte obrigatoriamente** com as skills/docs locais; havendo divergÃªncia, **pare e pergunte ao usuÃ¡rio** antes de adotar a versÃ£o da web.
5. **Pesquisa Profunda Multi-Agente (`deep-research`):** para levantamentos amplos, comparaÃ§Ãµes arquiteturais, ADRs complexos ou decisÃµes que exijam mÃºltiplas fontes primÃ¡rias antes do `PLAN`, acione a skill `deep-research` sob demanda (nÃ£o use para consultas simples de um Ãºnico fato).
