# 🔍 Regras Modulares — Anti-Guessing, Ferramentas & Pesquisa Externa

Carregue este módulo ao investigar bugs, fazer refatorações estruturais/cross-module ou consultar documentação externa.

1. **Anti-Guessing (5 Fases de Debugging):** nunca remende no chute. Em bugs ou falhas, siga: (1) isolar sintoma vs. causa; (2) formular `≥ 2` hipóteses concorrentes; (3) coletar evidência factual (leitura/AST/runtime, sem editar); (4) checar `blast-radius`; (5) convergir em BDD/TDD.
2. **Ferramenta na Camada Certa:** use `ast-grep` para refatorações estruturais e `knip` para código morto quando disponíveis na stack; para UI/DOM/Console/Network, siga `.agents/rules/web-frontend.md` (`chrome-devtools-mcp`).
3. **Empacotamento de Contexto (`Repomix`):** acione `npx repomix --compress` apenas sob demanda em fatias macro, refatorações cross-module ou novos domínios (nunca a cada turno).
4. **Pesquisa Externa & Trava de Confrontação:** ao consultar documentação externa (via `search_web` ou MCP de busca equivalente) com termos exatos de versão, **confronte obrigatoriamente** com as skills/docs locais; havendo divergência, **pare e pergunte ao usuário** antes de adotar a versão da web.
5. **Pesquisa Profunda Multi-Agente (`deep-research`):** para levantamentos amplos, comparações arquiteturais, ADRs complexos ou decisões que exijam múltiplas fontes primárias antes do `PLAN`, acione a skill `deep-research` sob demanda (não use para consultas simples de um único fato).
