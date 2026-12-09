# 🎨 Diretrizes de Domínio, Invariantes & Linguagem Ubíqua — Aegis Harness

> **Status:** Documento Constitucional Ativo (Dogfooding do próprio Aegis Harness v2.3.0)  
> **Escopo:** Codifica os princípios inegociáveis, a Linguagem Ubíqua (DDD) e as rubricas de qualidade que governam a evolução do próprio **Aegis Engineering Harness**.

---

## 1. Princípios Inegociáveis do Domínio
- **Trilhos Determinísticos Acima de Sugestões Textuais:** Toda regra crítica de segurança, escopo ou auditoria deve possuir um fiscal executável em código (`Sensors` / `Guardrails`), nunca depender apenas de obediência voluntária do LLM ao *prompt*.
- **Transparência Operacional para o Desenvolvedor:** O ciclo de seis etapas é conduzido pelo agente de forma transparente; o humano interage apenas nos pontos de decisão de alto valor (alinhamento de requisitos, aprovação do plano e ordem expressa de *commit*).
- **Independência de Auditoria Proporcional (Zero *Self-Review Bias* em Código):** A cerimônia escala em **3 *tiers* proporcionais** conforme o risco medido por `blast-radius.mjs`:
  1. **`DOC_OR_CHORE`** (alterações exclusivas em documentação/regras): exige apenas `audit-verify.mjs`, sem 1º nem 2º *Goldfish*;
  2. **`XS_EXPRESS`** (`≤ 3` arquivos de produção, risco `LOW`, `securitySurfaceTouched: false`, 1 eixo): exige BDD Gherkin universal + TDD + `audit-verify.mjs` + **2º *Goldfish*** independente (dispensando 1º *Goldfish* e semáforo de 2 etapas);
  3. **`FULL_EGM_DAG`** (escopo multi-módulo ou superfície sensível): exige **Duplo Portão *Goldfish*** completo (1º e 2º *Goldfish*) + BDD 1:1 + grafo DAG.
  Em toda mudança de código de produção (`XS_EXPRESS` e `FULL_EGM_DAG`), quem escreve o código (*Elefante*) jamais aprova o próprio *diff*; toda aprovação exige subagente *Goldfish* sem memória compartilhada, perfil abstrato `reasoning` e verificação síncrona multi-IDE de sessão real (`--verify-goldfish --host antigravity|claude|codex|opencode` via `goldfish-verifier.mjs` + `finops-ide-adapters.mjs`, com `--verdict-file` blindado fora de `scratch/` e ancorado por SHA-256).
- **Não-Destrutividade & Respeito ao Repositório Alvo:** `--upgrade` migra os scripts gerenciados para `<agentDir>/scripts/`, gerencia hooks via `bin/lib/git-hooks.mjs` (com suporte a Husky v8/v9 `.husky/pre-commit` LF sem `exec`, submodules e preservação de `.git/hooks/pre-commit` customizado), suporta monorepos `packages/*`/`apps/*`, remove `RETIRED_SKILLS` e `review-context-signals.mjs` aposentado, e nunca sobrescreve documentação viva (`docs/`), modelo de ameaças (`THREAT_MODEL.md`) ou regras customizadas do projeto; o instalador jamais modifica variáveis globais do sistema operacional do usuário.
- **Governança Síncrona Orientada a Ciclo (FinOps-First):** Toda validação determinística custa **0 *tokens*** e executa sob demanda no ciclo da *issue* (sem agentes ociosos em *background* consumindo API); telemetria FinOps multi-IDE é *opt-in* via `--with-finops`.

---

## 2. Glossário da Linguagem Ubíqua (DDD Ubiquitous Language)
| Termo Canônico Oficial | Significado no Domínio do Aegis | Termos Legados / Evitar |
| :--- | :--- | :--- |
| **Engineering Harness** *(Repository-Native)* | Camada determinística versionada no repositório Git que governa agentes de IA por meio de *Guides*, *Sensors* e *Guardrails*. | *Prompt pack*, *rules pack*, *chatbot framework* |
| **Agente Elefante** | Sessão principal do agente que acumula o contexto completo de ideação, planejamento e construção da *issue*. | *Main chat*, *session agent* |
| **Auditor Goldfish** | Subagente independente instanciado com **memória zero** (perfil abstrato `reasoning`) para auditar planos (1º Portão no `FULL_EGM_DAG` — 4 Eixos `P1..P4`) e *diffs* de código (2º Portão universal em `XS_EXPRESS` e `FULL_EGM_DAG` — 4 Eixos expandidos de BDD/higiene, wiring/Glossário/Acervo Documental, segurança defensiva `CWE-78/918/284/22`/Prototype Pollution e simulação mental `CRAP < 10`), com verificação síncrona multi-IDE (`goldfish-verifier.mjs` + `finops-ide-adapters.mjs` para Antigravity, Claude Code, Codex CLI e OpenCode). | *Self-review*, *revisor inline* |
| **Tier de Cerimônia** | Classificação proporcional em 3 níveis (`DOC_OR_CHORE`, `XS_EXPRESS` com Gherkin universal + 2º *Goldfish*, `FULL_EGM_DAG` com Duplo *Goldfish* + DAG) computada por `blast-radius.mjs` + `blast-radius-polyglot.mjs` (grafo real nas 10 stacks, `>= 5` consumidores → `HIGH`). | *Cerimônia única*, *fast-track sem BDD* |
| **Hard Sandbox SHA-256** | Mecanismo criptográfico (`snapshot-slice` / `verify-slice`) em `.git/active-plans.json` que bloqueia e reverte edições fora da fatia DAG autorizada, preservando fatias paralelas já verificadas na mesma onda via `status: 'verified'` ancorado em `headSha`. | *Soft scope*, *instrução de escopo* |
| **Consolidação Hub-Skill** | Topologia hierárquica idempotente (`bin/lib/skill-sync.mjs`) que comprime **82 *Agent Skills* em 15 hubs** sob *Progressive Disclosure* (**-81,7%** na superfície raiz; 8 soberanas + 74 externas com *cache* offline de `~10,8 MB`). | *Catálogo plano de plugins* |
| **Alarme de Porta Nova** | Verificação determinística via `aegis-surface-hash` — monitorando inclusive `.agents/scripts/` e `.agent/scripts/` (isentados de `SURFACE_IGNORED_DIRS`) — que bloqueia alterações em superfícies sensíveis sem revisão de `workspace/kb/THREAT_MODEL.md` (nativo do Mantis). | *Checklist manual de segurança* |
| **Vacina Permanente** | Artefato executável (`rules/*.yml` `ast-grep` ou teste real em `tests/**`) vinculado obrigatoriamente a cada nova ameaça `TM-*`. | *Aviso textual de mitigação* |
| **Skill Studio (`skill-studio`)** | Hub soberano de criação (`skill-creator` com diretriz *Compare-First*) e auditoria em três linhas (Linha 0 determinística `validate-skill.mjs` + `SkillSpector` + revisão semântica em 10 eixos) de *skills*. | `skill-inspector` *(aposentado)* |
| **Sub-Skill Consolidada** | *Skill* empacotada dentro de `references/` de um hub canônico (em arquivo único `.md` ou subpasta com irmãos `.md`). | *estágio solto*, *plugin avulso* |
| **Ratchet de Baseline (`--baseline`)** | Modo do `audit-verify` que congela a dívida estática atual em `.aegis-baseline.json` para bloquear regressões em legados (nunca isenta testes). | *whitelist*, *ignore list* |
| **Carimbo de Portão** | Selo criptográfico em `.git/aegis-gate-stamp.json` gravado atomicamente via `GateStampStore` (`aegis-runtime-core.mjs`, `writeJsonAtomic` com retry NTFS) por `audit-verify` e `goldfish-verifier` (`--verify-goldfish`), validado no `pre-commit` / `.husky/pre-commit`. | *flag de bypass*, *cache de commit* |
| **Smart Upgrade** | Atualização via `--upgrade` que renova o motor em `<agentDir>/scripts/`, integra Husky v8/v9 e hooks customizados via `bin/lib/git-hooks.mjs`, migra `scripts/` legado, limpa `RETIRED_SKILLS` e `review-context-signals.mjs`, preserva rules/docs customizados e emite `scratch/upgrade-diff-report.md`. | *reinstalação*, *overwrite* |
| **Tríade Constitucional** | Conjunto dos 3 documentos vivos de estado atual (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`) mantidos *in-place*. | *wiki*, *spec estática* |
| **Acervo Documental** | Conjunto completo da documentação viva e de vitrine do projeto: `README.md`, `README.pt-BR.md`, `docs/` (incluindo a Tríade Constitucional, diagramas rastreados por `<!-- aegis-diagram-sources: ... -->`, `docs/presentation/{index,en}.html`, `docs/FINOPS_HISTORY.md`, `docs/TCC_AEGIS_HARNESS_ABNT.md`) e `workspace/kb/THREAT_MODEL.md` (Mantis), protegido pelo **Link 404 Guard** (`living-docs-check.mjs`) que bloqueia links de docs versionados para alvos gitignored. | *docs soltos*, *documentação dispersa* |
| **Watermark FinOps** | Marcador de estado local em `.git/aegis-finops-pending.json` integrado aos adaptadores multi-IDE (`finops-ide-adapters.mjs`) e ao *wrapper* pré-commit **`aegis-commit.mjs`** (grava JSONL + `docs/FINOPS_HISTORY.md` em **1 único commit, zero `--amend`**), com *fallback* `.git/hooks/post-commit` JSONL-only + `compare-roi.mjs --render-report` no modo *opt-in* `--with-finops`. | *custo por conversa inteira*, *`git commit --amend` pós-commit* |
| **Fatia DAG (*Slice*)** | Unidade atômica e testável do grafo de dependências no `implementation_plan.md`, com BDD 1:1 e onda de execução definida. | *subtarefa solta* |

---

## 3. Rubricas de Qualidade & Contratos de Evolução do Próprio Aegis
- **Fidelidade Estrutural 1:1:** Todo arquivo, hub, regra ou script citado em `README.md`, `README.pt-BR.md`, `docs/presentation/{index,en}.html` ou `templates/` deve corresponder ao caminho e contagem reais no código-fonte (`bin/init-harness.mjs`, `bin/lib/skill-sync.mjs` e `sources.manifest.json`).
- **Tolerância Zero de Qualidade no Código do Motor:**
  - `npm run audit:clean-code` (`--enforce-zero-rules`): **0 violações** nas 22 regras de *Clean Code* com análise estrutural políglota nas 10 stacks (`clean-code-polyglot.mjs`, perfil `cleanCodeProfile: "general" | "serverless"`, `R15 ≤ 3` parâmetros posicionais, `CRAP < 10` e instruções `→ Como corrigir:` auto-remediáveis).
  - `npm test`: **100%** das suítes de governança verdes (`16` arquivos em `tests/governance/*.test.mjs`, `18` suítes, `150` testes), zero *Test Tampering* (`.skip`/`.only`), integridade de links + **Link 404 Guard** e frescor de diagramas (`<!-- aegis-diagram-sources: ... -->`) no Acervo Documental (*Doc-Gardening* 0-token), sensor reativo Hallmark UI (`hallmark-ui-sensor.mjs`), segurança `.mcp.json`/Unicode Bidi (`ASI04`) e mutação diferencial nas 10 stacks + `.tsx`/`.jsx` críticos/domínio em Git worktree (`os.tmpdir()`, `≥ 80%` / `0` sobreviventes em segurança).
  - `node scripts/simulate-efficacy.mjs`: **9/9** cenários adversariais mitigados.
  - Apresentação interativa (`docs/presentation/`): paridade bilíngue (`index.html` e `en.html`), 0 cores hex literais em SVGs (apenas tokens `var(--...)`) e 0 emojis como ícones.
- **Skills Soberanas do Núcleo (`skills/sovereign/` — 8 *skills*):** `architecture-diagrams`, `clean-code-audit`, `dag-slice-orchestrator`, `database-hub`, `egm-goldfish-review`, `engineering-craft`, `skill-studio` e `ux-engineering`.
