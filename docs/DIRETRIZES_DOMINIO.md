# 🎨 Diretrizes de Domínio, Invariantes & Linguagem Ubíqua — Aegis Harness

> **Status:** Documento Constitucional Ativo (Dogfooding do próprio Aegis Harness v2.1.0)  
> **Escopo:** Codifica os princípios inegociáveis, a Linguagem Ubíqua (DDD) e as rubricas de qualidade que governam a evolução do próprio **Aegis Engineering Harness**.

---

## 1. Princípios Inegociáveis do Domínio
- **Trilhos Determinísticos Acima de Sugestões Textuais:** Toda regra crítica de segurança, escopo ou auditoria deve possuir um fiscal executável em código (`Sensors` / `Guardrails`), nunca depender apenas de obediência voluntária do LLM ao *prompt*.
- **Transparência Operacional para o Desenvolvedor:** O ciclo de seis etapas é conduzido pelo agente de forma transparente; o humano interage apenas nos pontos de decisão de alto valor (alinhamento de requisitos, aprovação do plano e ordem expressa de *commit*).
- **Independência de Auditoria (Zero *Self-Review Bias*):** Quem escreve o código (*Elefante*) jamais aprova o próprio plano ou *diff*; toda aprovação exige subagente *Goldfish* sem memória compartilhada e verificação de *transcript* real (`--verify-goldfish`).
- **Não-Destrutividade & Respeito ao Repositório Alvo:** `--upgrade` nunca sobrescreve documentação viva (`docs/`), modelo de ameaças (`THREAT_MODEL.md`) ou regras customizadas do projeto; o instalador jamais modifica variáveis globais do sistema operacional do usuário.
- **Governança Síncrona Orientada a Ciclo (FinOps-First):** Toda validação determinística custa **0 *tokens*** e executa sob demanda no ciclo da *issue* (sem agentes ociosos em *background* consumindo API).

---

## 2. Glossário da Linguagem Ubíqua (DDD Ubiquitous Language)
| Termo Canônico Oficial | Significado no Domínio do Aegis | Termos Legados / Evitar |
| :--- | :--- | :--- |
| **Engineering Harness** *(Repository-Native)* | Camada determinística versionada no repositório Git que governa agentes de IA por meio de *Guides*, *Sensors* e *Guardrails*. | *Prompt pack*, *rules pack*, *chatbot framework* |
| **Agente Elefante** | Sessão principal do agente que acumula o contexto completo de ideação, planejamento e construção da *issue*. | *Main chat*, *session agent* |
| **Auditor Goldfish** | Subagente independente instanciado com **memória zero** para auditar planos (1º Portão — 4 Eixos `P1..P4`) e *diffs* (2º Portão — 4 Eixos expandidos de BDD/higiene, wiring/Glossário/Acervo Documental, segurança defensiva `CWE-78/918/284`/Prototype Pollution e simulação mental `CRAP < 10`) em paridade multi-IDE. | *Self-review*, *revisor inline* |
| **Hard Sandbox SHA-256** | Mecanismo criptográfico (`snapshot-slice` / `verify-slice`) que bloqueia e reverte edições fora da fatia DAG autorizada. | *Soft scope*, *instrução de escopo* |
| **Consolidação Hub-Skill** | Topologia hierárquica idempotente que comprime 81 *Agent Skills* em 15 hubs sob *Progressive Disclosure* (-81,5% na superfície raiz). | *Catálogo plano de plugins* |
| **Alarme de Porta Nova** | Verificação determinística via `aegis-surface-hash` que bloqueia alterações em superfícies sensíveis sem revisão de `THREAT_MODEL.md`. | *Checklist manual de segurança* |
| **Vacina Permanente** | Artefato executável (`rules/*.yml` `ast-grep` ou teste real em `tests/**`) vinculado obrigatoriamente a cada nova ameaça `TM-*`. | *Aviso textual de mitigação* |
| **Skill Studio (`skill-studio`)** | Hub soberano de criação (`skill-creator` com diretriz *Compare-First*) e auditoria em três linhas (Linha 0 determinística `validate-skill.mjs` + `SkillSpector` + revisão semântica em 10 eixos) de *skills*. | `skill-inspector` *(aposentado)* |
| **Sub-Skill Consolidada** | *Skill* empacotada dentro de `references/` de um hub canônico (em arquivo único `.md` ou subpasta com irmãos `.md`). | *estágio solto*, *plugin avulso* |
| **Ratchet de Baseline (`--baseline`)** | Modo do `audit-verify` que congela a dívida estática atual em `.aegis-baseline.json` para bloquear regressões em legados (nunca isenta testes). | *whitelist*, *ignore list* |
| **Carimbo de Portão** | Selo criptográfico em `.git/aegis-gate-stamp.json` emitido por `audit-verify` e `review --verify-goldfish` que libera o `pre-commit`. | *flag de bypass*, *cache de commit* |
| **Smart Upgrade** | Atualização via `--upgrade` que renova o motor preservando rules/docs customizados e emitindo `scratch/upgrade-diff-report.md`. | *reinstalação*, *overwrite* |
| **Tríade Constitucional** | Conjunto dos 3 documentos vivos de estado atual (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`) mantidos *in-place*. | *wiki*, *spec estática* |
| **Acervo Documental** | Conjunto completo da documentação viva e de vitrine do projeto: `README.md`, `README.pt-BR.md`, `docs/` (incluindo a Tríade Constitucional, arquivos raiz que atuam como índices/apontadores para subpastas temáticas quando particionados como `docs/prd/`, `docs/presentation/{index,en}.html`, `docs/FINOPS_HISTORY.md`, `docs/TCC_AEGIS_HARNESS_ABNT.md`) e `workspace/kb/THREAT_MODEL.md` (Mantis). | *docs soltos*, *documentação dispersa* |
| **Watermark FinOps** | Marcador de estado local em `.git/aegis-finops-pending.json` que registra o último `step_index` contabilizado por conversa para que `.git/hooks/post-commit` grave apenas o delta exato entre commits (`commit_n-1 → commit_n`). | *custo por conversa inteira*, *registro manual* |
| **Fatia DAG (*Slice*)** | Unidade atômica e testável do grafo de dependências no `implementation_plan.md`, com BDD 1:1 e onda de execução definida. | *subtarefa solta* |

---

## 3. Rubricas de Qualidade & Contratos de Evolução do Próprio Aegis
- **Fidelidade Estrutural 1:1:** Todo arquivo, hub, regra ou script citado em `README.md`, `README.pt-BR.md`, `docs/presentation/{index,en}.html` ou `templates/` deve corresponder ao caminho e contagem reais no código-fonte (`bin/init-harness.mjs` e `sources.manifest.json`).
- **Tolerância Zero de Qualidade no Código do Motor:**
  - `npm run audit:clean-code` (`--enforce-zero-rules`): **0 violações** nas 22 regras de *Clean Code* (incluindo `R15 ≤ 3` parâmetros posicionais, `CRAP < 10` e instruções `→ Como corrigir:` auto-remediáveis).
  - `npm test`: **100%** da suíte de governança verde (`tests/governance/*.test.mjs`), zero *Test Tampering* (`.skip`/`.only`), integridade de links do Acervo Documental (*Doc-Gardening* 0-token), segurança `.mcp.json`/Unicode Bidi (`ASI04`) e mutação diferencial transparente (`≥ 80%` / `0` sobreviventes em segurança).
  - `node scripts/simulate-efficacy.mjs`: **9/9** cenários adversariais mitigados.
  - Apresentação interativa (`docs/presentation/`): paridade bilíngue (`index.html` e `en.html`), 0 cores hex literais em SVGs (apenas tokens `var(--...)`) e 0 emojis como ícones.
- **Skills Soberanas do Núcleo (`skills/sovereign/`):** `egm-goldfish-review`, `dag-slice-orchestrator`, `clean-code-audit`, `skill-studio`, `database-hub` e `engineering-craft`.
