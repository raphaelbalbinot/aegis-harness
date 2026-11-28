# 🛡️ Aegis Harness (`aegis-harness`)


> **Pré-Requisitos Obrigatórios:** `Node.js >= 20` OU `Python >= 3.10` + `Git`. Basta apenas um dos runtimes (você pode usar comandos equivalentes `node bin/init-harness.mjs` ou `python bin/init-harness.py`).
> Conta com **60 Agent Skills** consolidadas em **11 Hubs** (incluindo Hallmark v2.0), suporte a matriz políglota (incluindo **PHP**) e opção `--skip-global-duplicates`.

**Adversarial Engineering Governance & Intelligent Skills** — Um *Engineering Harness* determinístico, adversarial, políglota e **100% agnóstico de nuvem e de ferramenta agêntica** para transformar agentes de IA em engenheiros de software seniores auditáveis em qualquer linguagem (TypeScript/Node.js, Python, Go, Rust, Java, C#).

> *"Um LLM de fronteira é um motor probabilístico de altíssima potência, mas sem freios nativos. Sem um **Harness** (arreio, sensores e trilhos determinísticos), ele corre rápido na direção errada. O **Engineering Harness** não reduz a potência do modelo — ele canaliza 100% dessa força bruta para dentro de barreiras físico-matemáticas onde alucinações, regressões e dívida técnica são fisicamente bloqueadas."*  
> — **Síntese da Tese de Engenharia Agêntica** *(inspirada em **Addy Osmani**, "AI-Assisted Engineering / Beyond Vibe Coding", & **Anthropic Engineering**, "Building Effective Agents" / SWE-bench Agent Harness)*

---

## 🏛️ 1. Arquitetura Constitucional *Hub & Spoke* (`< 22 KB` Anti-Truncamento) + A Tríade `docs/`

Para impedir o truncamento silencioso de regras (como o limite físico de `24.000 bytes` por arquivo de regra do Google Antigravity) e manter o repositório enxuto e agnóstico, o `aegis-harness` estrutura a governança sobre o padrão **Hub & Spoke**:

1. **`AGENTS.md` (O Hub Constitucional Universal — `< 16 KB`):**
   - Contém na **Seção 0 (`Universal Multi-Agent Routing`)** a tabela imperativa de carregamento sob demanda de regras modulares por domínio (`.agents/rules/*.md` ou `.agent/rules/*.md`, cada uma com `< 6 KB`), seguida das **20 Leis Inegociáveis**, da árvore de decisão `/using-agent-skills` e dos **7 Core Behaviors**.
   - **Protocolo Semáforo Goldfish (`RequestFeedback: false -> true`) & Fiscal Determinístico (`scripts/aegis-hook-guard.mjs`):**
     - **Obrigatoriedade Universal dos 2 Portões 🐠 Goldfish (`goldfishRequired: true`):** Todo `implementation_plan.md` passa obrigatoriamente pelo **1º Portão 🐠 Goldfish (`Cold Spec Review`)** na Fase `PLAN` e pelo **2º Portão 🐠 Goldfish (`review.mjs` / `review.ps1`)** na Fase `REVIEW`, sem exceção por risco baixo.
     - **Trava Física `PreToolUse` (`.agents/hooks.json`):** O script `scripts/aegis-hook-guard.mjs` bloqueia fisicamente (`decision: "deny"`) qualquer tentativa de exibir o botão *Proceed* (`RequestFeedback: true`) em `implementation_plan.md` antes de a seção `## 🐠 Relatório Cold Spec Review` (`GF-01..N`) existir no plano, e bloqueia qualquer `git commit` se `.git/aegis-gate-stamp.json` não comprovar a execução recente de `audit-verify` e `review.mjs`.
2. **A Tríade Constitucional em `docs/` (`templates/docs/`):**
   - **`docs/PRD.md`**: Constituição do produto, modelo de negócio, jornadas críticas (`RF-01..N`), SLAs e privacidade (LGPD/GDPR).
   - **`docs/ARCHITECTURE.md`**: Decisões técnicas imutáveis da stack detectada, fronteiras de módulos, separação de estado, telemetria nos 3 níveis (`invoice_total`, `production`, `failed_and_retries`, `dev_and_test`) e diagramas vivos sincronizados (`archify`).
   - **`docs/DIRETRIZES_DOMINIO.md`**: Invariantes especialistas do domínio de negócio e glossário oficial da **Linguagem Ubíqua (DDD — Regra 1.19)**.
3. **Modelo de Ameaças Vivo Shift-Left & Auto-Imunização Mantis (`workspace/kb/THREAT_MODEL.md`):**
   - **Alarme de Porta Nova (`<!-- aegis-surface-hash -->` em `< 20ms`):** se a IA abrir uma entrada nova no sistema (rota de API, webhook, login, storage, pipeline de IA em Node, Python, Go ou PHP) sem revisar `workspace/kb/THREAT_MODEL.md` e sincronizar via `audit-verify --sync-threat`, a esteira bloqueia fisicamente a entrega.
   - **Vacina Permanente (`Threat-to-Vaccine` por `TM-*`):** elimina o "post-it passivo" — toda ameaça nova descoberta no dia a dia (`mantis-advise` ou Goldfish) é obrigada a apontar na tabela `| TM-* |` para uma **vacina executável real no disco** (regra sintática `rules/*.yml` do `ast-grep`, teste automatizado em `tests/**` com asserção real ou guardrail em `scripts/*`), impedindo que um erro descoberto 1 vez volte em outra tela.

   | Momento | Quem Atua | O Que Faz em `workspace/kb/THREAT_MODEL.md` |
   | :--- | :--- | :--- |
   | **1. Bootstrap** | `init-harness.{mjs,py}` | Cria o baseline inicial a partir de `THREAT_MODEL.template.md` (`TM-CORE-01..05` com `builtin:*`, fronteiras `TB-*` e atores `TA-*`). |
   | **2. Mantis Nativo** | `mantis-threat-model` (via `mantis-meta-agent`) | Comportamento padrão do `google/mantis` sob demanda: a IA (*Security Architect*) lê a KB (`architecture.md` e `entities/*.md`) e gera/atualiza as ameaças específicas do projeto. |
   | **3. Camada Aegis (*Shift-Left*)** | `blast-radius` + `mantis-advise` + `audit-verify` + `review` | Forçada pelo Aegis no dia a dia: detecta `securitySurfaceTouched`, bloqueia *Porta Nova* (`aegis-surface-hash`), exige *Vacina Permanente* física em todo novo `TM-*` e pré-injeta os controles no 2º Goldfish. |

---

## 🤝 2. Compatibilidade Universal com as 8+ Ferramentas Agênticas do Mercado (Incluindo AWS Kiro & Amazon Q)

Graças à **Seção 0 (Universal Multi-Agent Routing)** no topo do `AGENTS.md` (`< 16 KB`), o `aegis-harness` funciona sem *vendor lock-in* nas principais ferramentas e IDEs agênticas do mercado:

| Ferramenta / IDE Agêntica | Como Lê a Constituição e os Módulos `.agent(s)/rules/*.md` | Como Executa o Duplo Portão 🐠 Goldfish & Guardrails |
| :--- | :--- | :--- |
| **1. Google Antigravity / Gemini CLI** | Lê `AGENTS.md` e descobre automaticamente `.agents/rules/*.md` (ou `.agent/rules/*.md`). | Executa `.agents/hooks.json` (`aegis-hook-guard.mjs` em `PreToolUse`) e despacha subagentes nativos via `invoke_subagent` (`research` e `slice-executor`). |
| **2. AWS Kiro (Amazon Spec-Driven IDE)** | Instalado com `--agent kiro` (ou `--agent all`): lê `AGENTS.md` nativamente e cria `.kiro/steering/aegis.md` (`#[[file:AGENTS.md]]` com `inclusion: always`). | Durante as fases *Requirements / Design / Tasks* do Kiro, executa `node scripts/blast-radius.mjs`, `node scripts/audit-verify.mjs` e `node scripts/review.mjs` (que carimbam `.git/aegis-gate-stamp.json`). |
| **3. Amazon Q Developer (IDE & CLI)** | Lê `AGENTS.md` e `.amazonq/rules/*.md` (basta apontar para `AGENTS.md` e seguir a Seção 0). | Executa `node scripts/audit-verify.mjs`, `node scripts/review.mjs` e `node scripts/aegis-hook-guard.mjs --check-rules`. |
| **4. Anthropic Claude Code** | Instalado com `--agent claude`: gera `CLAUDE.md` (importando `@AGENTS.md`), `.claude/settings.json` e lê os módulos da Seção 0. | Trava física `PreToolUse` via `.claude/settings.json` (`scripts/aegis-hook-guard.mjs`) + subagentes nativos `.claude/agents/goldfish-auditor.md` e `slice-executor.md`. |
| **5. OpenAI Codex CLI & Web** | Lê `AGENTS.md` nativamente na raiz e carrega os módulos da Seção 0 sob demanda. | Despacha `codex exec --sandbox read-only` (para `🐠 Goldfish`) e `codex exec --full-auto` (para fatias DAG). |
| **6. Cursor (Anysphere)** | Instalado com `--agent cursor` (ou `--agent all`): lê `AGENTS.md` nativamente na raiz e cria `.cursor/hooks.json`. | Trava física `beforeShellExecution` em `.cursor/hooks.json` (`scripts/aegis-hook-guard.mjs`) + scripts Multi-OS (`blast-radius`, `plan-collision`, `audit-verify`, `review`). |
| **7. Windsurf (Codeium)** | Lê `AGENTS.md` nativamente na raiz e carrega `.agents/rules/*.md` via Seção 0. | Executa os scripts determinísticos Multi-OS em `scripts/`. |
| **8. OpenCode (CLI / TUI)** | Instalado com `--agent opencode` (ou `--agent all`): lê `AGENTS.md` + `.agents/skills/` nativamente e instala `.opencode/agents/{goldfish-auditor,slice-executor}.md`. | **100% Nativo:** plugin `.opencode/plugins/aegis-hook-guard.mjs` (`tool.execute.before`) valida `implementation_plan.md` (libera `Status: DRAFT`, bloqueia plano final sem `Confidence Gate ≥ 95%` / 1º Goldfish) e bloqueia commits sem carimbo + `.git/hooks/pre-commit`. |
| **9. GitHub Copilot, Cline, Roo Code, Kilo Code & Windsurf / Codex** | Leem `AGENTS.md` nativamente na raiz do repositório. | **Máximo suportado pela ferramenta:** não oferecem hook `PreToolUse` local para interceptar escrita de `implementation_plan.md` em tempo real; a trava física de commit é garantida universalmente por **`.git/hooks/pre-commit`** (`node scripts/aegis-hook-guard.mjs --pre-commit`). |

> **Nota sobre roteadores, forks e ambientes em nuvem:**
> - **Roteadores de API (`OpenRouter`, `Claude Code Router`, `LiteLLM`, `Ollama`):** não precisam de adaptador próprio — usam exatamente o comando do cliente na ponta (ex.: `--agent opencode` com OpenRouter, ou `--agent claude` com Claude Code Router).
> - **Extensões VS Code (`Cline`, `Roo Code`, `Kilo Code`, `GitHub Copilot`):** funcionam com a instalação padrão (`AGENTS.md` + `.git/hooks/pre-commit`).
> - **Ambientes remotos (`AWS Cloud9`, `GitHub Codespaces`, `Dev Containers`):** qualquer CLI agêntica rodando no terminal (OpenCode, Claude Code, Codex, Gemini CLI) herda automaticamente `AGENTS.md`, `scripts/` e `.git/hooks/pre-commit`.

### 🤖 Modelos Recomendados por Fase & Adaptação para Outros Agentes

O `aegis-harness` é **100% agnóstico de provedor/modelo** (Gemini, Claude, GPT/Codex, DeepSeek, Llama/Qwen locais). Para equilibrar qualidade e FinOps:

| Fase do Ciclo | Perfil de Modelo Recomendado | Exemplos |
| :--- | :--- | :--- |
| **`DEFINE` / `PLAN` & 1º/2º 🐠 Goldfish** | **Reasoning / Frontier** (alta capacidade de crítica arquitetural e detecção de *edge cases*; **sempre fixado em `Model: "pro"` / reasoning** para blindagem contra downgrade silencioso) | Gemini 4 Carbon / Argon / Neon, Claude Sonnet/Opus, GPT-5 / o3, DeepSeek-R1 |
| **`BUILD` (Sessão Principal ou Fatias DAG)** | **Fast / Mid-tier** (baixa latência para ciclos curtos de TDD em arquivos delimitados) | Gemini 4 Hydrogen / Flash / Neon, Claude Sonnet/Haiku, GPT-4.1 / Codex-mini |
| **`AUDIT` (`blast-radius`, `audit-verify`, `scan-clean-code`)** | **0 tokens (100% determinístico local)** | Node.js / Python scripts em `scripts/` |

> **Compatibilidade com Modos *Orchestrator*, `/swarm`, `/teamwork`, `/boost` & `run-workflow` (Google Antigravity e IDEs equivalentes):**
> - **Orchestrator / Roteamento Dinâmico (`Neon/Carbon + Hydrogen`, Cursor Auto):** 100% nativo na sessão principal (alterna Planner e Executor no mesmo cache mantendo `aegis-hook-guard.mjs`). Os 2 Portões **🐠 Goldfish** ficam fixados em `Model: "pro"` para evitar downgrade silencioso.
> - **`/swarm` & `/teamwork` (*Git Worktrees*):** os scripts determinísticos (`aegis-hook-guard`, `blast-radius`, `plan-collision`, `review`) resolvem automaticamente ponteiros `gitdir:` de *worktrees* (`workspace: "share"`). Workers/milestones usam `audit-verify` sem commit isolado; o Coordenador roda a esteira final única (`audit-verify` + `review` + 2º Goldfish `pro`) após integrar.
> - **`/boost`, `run-workflow`, `/grill-me`, `/plan`, `/goal` & `/compact`:** 100% compatíveis sem ajustes adicionais (sinergia nativa com `Confidence Gate ≥ 95%` e loop `ACCEPT & FIX`).

> **⚠️ Uso com Rotação Free-Tier / Modelos Básicos (OpenRouter, roteadores multi-modelo):**
> - **O que continua 100% blindado:** toda a camada determinística (`aegis-hook-guard.mjs`, `.git/hooks/pre-commit`, `audit-verify`, `ast-grep`, `CRAP < 10` e `plan-collision verify-slice`). Código quebrado ou fora da fatia é bloqueado/revertido independentemente do modelo.
> - **Onde modelos muito básicos degradam:** na camada **semântica** — podem alucinar certeza (`98%`) no `Confidence Gate`, escrever testes teatrais/mocks ocos ou transformar um **🐠 Goldfish** fraco em carimbador (*rubber-stamping*).
> - **Regra prática:** pode rotacionar modelos baratos/free-tier livremente no **`BUILD`** (fatias isoladas), mas **fixe um modelo forte (reasoning/frontier)** no **`PLAN`** e no **`goldfish-auditor`** (via campo `model:` no frontmatter de `.opencode/agents/goldfish-auditor.md` ou `.claude/agents/goldfish-auditor.md`).

**Como adaptar para qualquer outro agente/IDE não listado:**
1. **Instruções:** aponte o arquivo de regras do seu agente para `AGENTS.md` na raiz (ex.: `@AGENTS.md`, `#[[file:AGENTS.md]]` ou cópia de referência) e mantenha `.agents/rules/*.md` sob demanda.
2. **Esteira determinística:** permita que o agente execute `node scripts/blast-radius.mjs`, `node scripts/audit-verify.mjs` e `node scripts/review.mjs` (ou os equivalentes em `scripts/*.py`).
3. **Trava física opcional (PreToolUse):** caso seu agente suporte hooks pré-execução de ferramenta, envolva `evaluatePreToolUseHook` de `scripts/aegis-hook-guard.mjs` (use `.opencode/plugins/aegis-hook-guard.mjs` como modelo de adaptador de ~50 linhas).

---

## ✨ 3. Catálogo de 60 Agent Skills em 11 Hubs & Motores Determinísticos Políglotas

1. **60 Agent Skills em 11 Hubs Idempotentes (Upstream GitHub com `pinnedCommit` SHA-40 + Fallback Offline):**
   - **26 Skills de Engenharia (`addyosmani/agent-skills` → Hub `using-agent-skills`):** `interview-me` (`/grill-me`), `doubt-driven-development`, `idea-refine`, `spec-driven-development`, `test-driven-development`, `code-review-and-quality`, `accessibility-engineering`, `security-and-hardening`, etc.
   - **6 Skills de Qualidade Web (`addyosmani/web-quality-skills` → Hub `web-quality-audit`):** `accessibility`, `core-web-vitals`, `performance`, `seo`, `best-practices`.
   - **2 Skills Modern Web (`GoogleChrome/modern-web-guidance`):** `modern-web-guidance` e `chrome-extensions`.
   - **2 Skills de Arquitetura Viva (`tt-a1i/archify` v3.3 → Hub `archify`):** `archify` e `archify-pr`.
   - **19 Skills de Segurança Defensiva (`google/mantis` → Hubs `mantis-meta-agent` + `mantis-advise`):** pipeline completo de 15 estágios + consultoria Shift-Left.
   - **1 Skill de Design Engineering (`nutlope/hallmark` v2.0):** `hallmark`.
   - **4 Skills Soberanas do Aegis (`skills/sovereign/`):** `egm-goldfish-review`, `dag-slice-orchestrator`, `clean-code-audit` (22 regras + `CRAP < 10`) e `mcp-ecosystem-guide`.
2. **Motores Determinísticos Dual-Runtime (`Node.js >= 20` OU `Python >= 3.10` em `templates/scripts/` e `templates/scripts-python/`):**
   - `aegis-hook-guard.{mjs,py}`: Fiscal `PreToolUse` Multi-IDE (Antigravity, Claude Code, Cursor, OpenCode) + bloqueio físico de BDD Gherkin (`Dado/Quando/Então`) + `verifiedBlobs` CRLF-safe + orçamento `< 22.000 bytes`.
   - `audit-verify.{mjs,py}`: Esteira sem shell (`ALLOWED_BINS`, `CWE-78` safe) + **Auto-Imunização Mantis** (`verifyThreatSurfaceAndVaccines` + `--sync-threat`).
   - `review.{mjs,py,ps1}`, `audit-repo.{mjs,ps1}`, `plan-collision.{mjs,py}`, `blast-radius.{mjs,py}` e `check-test-naming-governance.{mjs,py}`.

---

## 🚀 4. Como Instalar do Zero em uma Máquina Nova e Atualizar Projetos

### Pré-requisitos
- **Node.js >= 20** **OU** **Python >= 3.10** (basta apenas um dos runtimes) + **Git**.
- *(Opcional)* **GitHub CLI (`gh`)** para puxar cláusulas BDD direto de GitHub Issues no `review`.

### Opção Rápida — Sem clonar nada (via `npx` direto do GitHub)
```bash
# Dentro da pasta do seu projeto (rode `git init` antes se for projeto zerado):
npx github:SEU-USUARIO/aegis-harness --target .

# Para atualizar apenas o motor em um projeto que já usa o Aegis (sem tocar nos seus docs):
npx github:SEU-USUARIO/aegis-harness --target . --upgrade
```

### Opção Local — Clonando 1 única vez na máquina
```bash
# Passo 1 — Clonar o aegis-harness 1 vez (ou em ~/.gemini/config/skills/aegis-harness para skill global no Antigravity):
git clone https://github.com/SEU-USUARIO/aegis-harness.git ~/aegis-harness

# Passo 2 — Criar/entrar no projeto-alvo e inicializar o Git (ativa .git/hooks/pre-commit):
mkdir meu-projeto && cd meu-projeto && git init

# Passo 3 — Instalar apontando --target . (funciona com Node OU Python):
node ~/aegis-harness/bin/init-harness.mjs --target .
# ou em máquinas só com Python:
python ~/aegis-harness/bin/init-harness.py --target . --runtime python
```
> **Nota para o time:** quem clonar um **projeto cliente** onde o Aegis já foi instalado recebe `AGENTS.md`, `.agents/`, hooks e `scripts/` prontos, sem precisar clonar o `aegis-harness` na própria máquina.

### Diferença entre Padrão, `--upgrade` e `--force`

| Modo | O Que Atualiza | O Que Preserva Intacto |
| :--- | :--- | :--- |
| **Sem flag (padrão)** | Instala apenas arquivos ausentes. | Tudo que já existe no projeto. |
| **`--upgrade` *(recomendado)*** | Atualiza o **motor** (`scripts/`, `.agents/rules/`, `.agents/skills/`, hooks, pontes de IDE e `AGENTS.md`). | `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`, `workspace/kb/THREAT_MODEL.md` e `harness.config.json`. |
| **`--force`** | Sobrescreve **100% dos arquivos** (reinstalação completa). | Nada (use apenas com `git status` limpo). |

---

## 🧪 5. Como Avaliar a Eficácia do Aegis (Simulação Determinística & Benchmark A/B)

Qualquer pessoa que baixar o repositório pode comprovar na prática o funcionamento dos guardrails anti-drift:

1. **Simulação Determinística de Guardrails (0 custo de API, 7 cenários adversariais incluindo Spec/Blob Drift e Auto-Imunização Mantis):**
   ```bash
   node scripts/simulate-efficacy.mjs
   ```
2. **Benchmark A/B com LLM Real (`Sem Aegis` vs. `Com Aegis v2` em 6 tarefas-armadilha com juiz determinístico):**
   ```bash
   GEMINI_API_KEY="sua-chave" node scripts/benchmark-ab.mjs
   ```
3. **Suíte de Testes de Governança do Harness:**
   ```bash
   node --test tests/governance/*.test.mjs
   ```

---

## 🎞️ 6. Apresentação Interativa (Slides Web — Teams-Ready)

O repositório inclui uma apresentação interativa em **12 slides** construída com **Hallmark (tema Kiln, modo escuro e claro)**, diagramas SVG em zoom progressivo sobre o ciclo de 6 etapas (Ideação → Planejamento → Construção → Validação → Auditoria a Frio → Ciclo do Commit) e arquitetura em 7 blocos:

- **Abrir apresentação:** [`docs/presentation/index.html`](docs/presentation/index.html) (basta abrir diretamente no navegador; navegação via setas `←` / `→` ou barra `01..12` no topo).
- **Especificação do roteiro:** [`docs/PLANO_APRESENTACAO_AEGIS.md`](docs/PLANO_APRESENTACAO_AEGIS.md).
