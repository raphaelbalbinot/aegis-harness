<div align="center">

# 🛡️ Aegis Harness

**Trilhos determinísticos, revisão adversarial a frio e skills políglotas para transformar agentes de IA em engenheiros de software seniores auditáveis.**

[![Versão](https://img.shields.io/badge/Vers%C3%A3o-v2.4.0-informational)](#início-rápido-30-segundos)
[![Node >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](#início-rápido-30-segundos)
[![Multi-Agente](https://img.shields.io/badge/Agentes-4%20Hosts%20Tier%201-orange)](#compatibilidade-multi-agente-e-linguagens)
[![Skills](https://img.shields.io/badge/Agent%20Skills-82%20em%2015%20Hubs-blue)](#por-baixo-do-capô-7-blocos-no-seu-repositório)
[![Testes](https://img.shields.io/badge/Testes%20de%20Governança-35%20suítes%20·%20272%20verdes-brightgreen)](#comprove-na-prática-custo-zero-de-api)
[![Dogfooding](https://img.shields.io/badge/Dogfooding-Governado%20pelo%20pr%C3%B3prio%20Aegis-success)](#comprove-na-prática-custo-zero-de-api)

[Início Rápido](#-início-rápido-30-segundos) · [Como Funciona](#-como-funciona-o-ciclo-de-6-etapas) · [Por Baixo do Capô](#-por-baixo-do-capô-7-blocos-no-seu-repositório) · [Comprove na Prática](#-comprove-na-prática-custo-zero-de-api) · [Slides Interativos](#-apresentação-interativa) · [🇺🇸 English](README.md)

</div>

---

> *"Um LLM de fronteira é um motor probabilístico de altíssima potência, mas sem freios nativos. O **Engineering Harness** não reduz a potência do modelo — ele canaliza 100% dessa força bruta para dentro de trilhos determinísticos onde alucinações, regressões e dívida técnica são fisicamente bloqueadas."*
> — Inspirado em **Addy Osmani** (*AI-Assisted Engineering*) e **Anthropic Engineering** (*Building Effective Agents*)

## Por que o Aegis?

Arquivos `.cursorrules` e pacotes passivos de prompts parecem rápidos no **Dia 1** e travam no **Dia 7**: em sessões longas o modelo esquece regras, aprova os próprios erros (*self-review bias*), edita arquivos fora do combinado e commita sem testar.

O **Aegis Harness v2.4.0** não é um pacote de prompts nem um SDK de chatbots. É um **Engineering Harness nativo de repositório** sustentado por uma fundação compartilhada (`aegis-runtime-core.mjs`), análise políglota profunda nas 10 stacks, hooks físicos `PreToolUse` e Husky v8/v9, suporte a monorepos (`packages/*`/`apps/*`), CI multi-OS (`ubuntu-latest` + `windows-latest`) e template GitLab CI corporativo, sandbox criptográfico SHA-256, cerimônia proporcional em 3 *tiers*, auditores independentes sem memória com verificação síncrona multi-IDE e auto-imunização diária de segurança.

| Categoria | O Que Faz | Limitação / Papel Real |
| :--- | :--- | :--- |
| **Prompt / Rules Pack** (`.md` soltos) | Sugere boas práticas via texto passivo. | Truncamento silencioso (`> 24 KB`), esquecimento em sessões longas, sem trava física e *self-review bias*. |
| **Agent Framework** (LangChain, CrewAI) | Cria chatbots e fluxos de IA dentro do seu produto. | Não governa o ciclo de engenharia do repositório, diffs, AST ou commits. |
| **Aegis Engineering Harness** | **Constituição (`< 22 KB`) + 82 Skills em 15 Hubs + Hooks `PreToolUse` + Auditor a Frio Proporcional + Sandbox SHA-256 + Mantis Obrigatório + Módulos Opt-in.** | Bloqueia fisicamente planos sem auditoria, edições fora da fatia, portas de segurança sem vacina e commits sem carimbo nos **4 hosts oficiais Tier 1**. |

### 📄 Spec-Driven Development (SDD) sem Alucinação de Legado & Context Bloat

No SDD tradicional, cada entrega cria uma nova pasta de especificação dentro do repositório. Com o tempo, acumulam-se dezenas de specs históricas que inflam a janela de contexto (*Context Bloat*) e impedem o agente de distinguir o que é **vigente** do que é **passado** — por exemplo, após migrar de MariaDB para PostgreSQL, uma nova feature lê uma spec antiga e volta a gerar código para MariaDB.

O Aegis resolve as principais falhas do SDD separando o fluxo em **duas camadas** + guardrails determinísticos:

| Problema do SDD Tradicional | Como o Aegis Resolve |
| :--- | :--- |
| **Acúmulo de specs históricas & alucinação de legado** | **1. Histórico em Issues/Tasks** *(GitHub Issues / GitLab Tasks)*: fica fora do contexto permanente; a IA lê apenas a issue da vez e registra o plano na própria tarefa.<br>**2. Estado Vivo *in-place* em `docs/`** *(4 arquivos)*: **`PRD.md`** (*o quê e por quê*), **`ARCHITECTURE.md`** (*como*, com sensor 0-token `<!-- aegis-diagram-sources: ... -->`), **`DIRETRIZES_DOMINIO.md`** (*regras de negócio*) e **`FINOPS_HISTORY.md`** (*opt-in `--with-finops`*) + alerta de drift arquitetural no 2º *Goldfish*. |
| ***Context Bloat* & diluição de atenção** | Constituição `< 6 KB`, teto `< 22 KB` em `.agents/rules/`, **82 skills comprimidas em 15 hubs** (-81,7% na superfície raiz; cache offline compacto de `~10,8 MB`) e 1 subagente `self` limpo por issue. |
| **Burocracia *Waterfall* em tarefas pequenas** | **3 *tiers* proporcionais reais via `blast-radius`**: **`DOC_OR_CHORE`** (docs/regras → só `audit-verify`, sem Goldfish), **`XS_EXPRESS`** (`≤ 3` arqs de produção, risco `LOW`, sem superfície de segurança, 1 eixo → BDD Gherkin universal + TDD + `audit-verify` + 2º Goldfish, dispensando 1º Goldfish e semáforo de 2 etapas) e **`FULL_EGM_DAG`** (Duplo Goldfish + BDD 1:1 + DAG). |
| ***Silent Pass* & paralisia *brownfield*** | **Auditores *Goldfish* (memória zero)** + 12 portões determinísticos, documentação incremental por módulo tocado e suporte a *baseline* de legado. |

---

## ⚡ Início Rápido (30 Segundos)

**Pré-requisitos:** `Node.js >= 20` + `Git` *(motor unificado em Node.js instalado isoladamente em `<agentDir>/scripts/` — `.agents/scripts/` ou `.agent/scripts/` — para as 10 linguagens suportadas; em projetos Python/políglotas, o Aegis instala também 2 analisadores AST Python nativos de fronteiras arquiteturais e código morto).*

### Rodando direto via `npx` (pacote versionado no npm — sem clonar nada)
```bash
# Dentro da pasta do seu projeto (rode `git init` antes em projetos zerados; adicione `--commit` em árvore limpa para criar o commit isolado; módulos opt-in: `--with-finops`, `--with-mutation`, `--with-living-docs`, `--with-gitlab-ci`):
npx -y aegis-engineering-harness@latest --target . --agent all --commit

# Ou fixe uma versão imutável específica:
npx -y aegis-engineering-harness@2.4.0 --target . --agent all --commit

# Para atualizar o motor e as skills depois com commit automático isolado (migra `scripts/` legado -> `<agentDir>/scripts/`, limpa skills aposentadas e preserva sua documentação):
npx -y aegis-engineering-harness@latest --target . --upgrade --commit
```

### Ou clonando 1 única vez localmente
```bash
git clone https://github.com/raphaelbalbinot/aegis-harness.git ~/aegis-harness

node ~/aegis-harness/bin/init-harness.mjs --target ../meu-projeto --agent all
```

> **Não-destrutivo por padrão:** o instalador cria a estrutura inicial da documentação viva (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md` e `workspace/kb/THREAT_MODEL.md`) sem sobrescrever nada que já exista no projeto, mantendo os scripts gerenciados em `<agentDir>/scripts/`.

---

## 🔄 Como Funciona: O Ciclo de 6 Etapas

Toda entrega atravessa um ciclo fechado com portões determinísticos e loops de proteção — claro para quem tem base técnica inicial e rigoroso para programadores experientes.

```mermaid
flowchart TD
    S1["01. Ideação<br/>interview-me (95%+)<br/>idea-refine condicional"] --> S2["02. Planejamento<br/>blast-radius (3 Tiers) · Gherkin<br/>1º Goldfish (FULL_EGM_DAG)"]
    S2 -->|"Confiança < 95% ou<br/>Requer decisão humana"| S1
    S2 -->|"Aprovação Humana"| S3["03. Construção<br/>Ondas DAG · TDD<br/>Sandbox SHA-256"]
    S3 --> S4["04. Validação<br/>12 Portões · 22 Clean Code<br/>Mantis · Sensor UI · Mutador Worktree"]
    S4 -->|"Qualquer portão falha"| S3
    S4 --> S5["05. Auditoria a Frio<br/>review.mjs + 2º Goldfish<br/>Memória zero"]
    S5 -->|"Reprovado"| S3
    S5 -->|"Aprovado + Carimbo"| S6["06. Ciclo do Commit<br/>Ordem humana · Hook<br/>aegis-commit (FinOps opt-in) · Release"]
```

- **01. Ideação (`DEFINE`):** Zero código prematuro enquanto a ideia está em debate. Executa `interview-me` até atingir `≥ 95%` de clareza, aciona `idea-refine` apenas em features novas de produto/UX ou pedidos exploratórios (desligado em bugfix/refactor) e atualiza a documentação viva.
- **02. Planejamento (`PLAN`):** Impõe **1 Issue = 1 Ciclo** (nunca empilha múltiplas issues de um épico em um único commit). Roda `blast-radius` + `blast-radius-polyglot.mjs` (grafo real de dependências/símbolos/testes zero-deps nas **10 stacks**, `>= 5` consumidores → `HIGH`, proteção contra ciclos e suporte a arquivos novos planejados via `--new` / `plannedNewFile: true` com avaliação virtual, anti-mascaramento case-insensitive e bloqueio `CWE-22` registrando `evaluatedFiles` para o `--pre-commit`) em **3 *tiers* proporcionais reais** — **`DOC_OR_CHORE`**, **`XS_EXPRESS`** ou **`FULL_EGM_DAG`**. Injeta automaticamente `mantis-advise` em superfícies sensíveis e todas as *skills* de `web-frontend.md` + **`ux-engineering`** em mudanças de UI, reserva arquivos (`plan-collision` em `.git/active-plans.json`), exige `Confidence Gate ≥ 95%` e bloqueia fisicamente qualquer `❓ Requer decisão humana`.
- **03. Construção em Fatias (`BUILD`):** Quebra o plano em ondas DAG paralelas disjuntas protegidas por **Hard Sandbox SHA-256** (`snapshot-slice` / `verify-slice --revert-unauthorized`, preservando fatias paralelas já verificadas na mesma onda via `status: 'verified'` ancorado em `headSha`). Segue TDD (`Red → Green → Refactor`) com perfis abstratos de modelo (`fast`, `default`, `reasoning`) e **Retry Escalation** automático após 2 falhas.
- **04. Validação na Esteira (`VERIFY`):** `<agentDir>/scripts/audit-verify.mjs` + `audit-sensors.mjs` + `aegis-gate-runner.mjs` (sustentado por `aegis-runtime-core.mjs` e `aegis-modules.mjs` — `SafeSubprocessRunner` sem shell imune a `CWE-78`, `writeJsonAtomic` com retry NTFS, parser porcelain NUL `-z` UTF-8 safe e suporte a monorepos `packages/*`/`apps/*`) executa em **Ondas Fail-Fast** (**Onda 0** sensores *in-process* `< 1s` → **Onda 1** portões estáticos rápidos em paralelo → **Onda 2** suítes de testes serializadas exclusivamente, com suporte a `"parallelGates": false` / `--serial`), usando `spawn` *streaming* com **Heartbeat de Atividade** (`IDLE_TIMEOUT` `120s` / `HARD_TIMEOUT` `900s` configurável por gate, encerramento Multi-OS de árvore de processos) e alerta `[WARN]` de regressão contra a mediana histórica em `.git/aegis-gate-cache.json`. **Clareza Políglota (Camada 0 vs. Camada 1):** os analisadores zero-deps em regex (`check-architecture-boundaries.mjs`, `check-dead-code.mjs`, `clean-code-polyglot.mjs`, `blast-radius-polyglot.mjs`) operam como **Camada 0 (fallback léxico rápido)** e promovem automaticamente para **Camada 1 (AST real / ferramentas nativas)** via `npx ast-grep scan`, `npx knip`, `npx depcruise` ou analisadores AST Python quando presentes. Sempre valida o **Núcleo Obrigatório + Mantis** (lockfile, fronteiras, código morto, tipos/testes, 22 regras de Clean Code `CRAP < 10`, **Auto-Imunização Mantis** `aegis-surface-hash` + vacinas `TM-*`, anti-*Test Tampering* & anti-*mock-faking*/tautologias, **Memória Prescritiva de Lições** `aegis-lessons.mjs` / `docs/LESSONS.md`, segurança `.mcp.json`/Unicode Bidi `ASI04` e **Micro-Linter de UI** `ui-design-sensor.mjs`) e, quando ativados via `harness.config.json` `modules` ou `--with-*`, os **módulos opt-in**: **Runtime Health Probes** (`runtime-health-probe.mjs` via `healthProbes` em `harness.config.json`, loopback-only Anti-SSRF `CWE-918` / `CWE-78`, skip em `0 ms` quando ausente), **Living Docs & Link 404 Guard** (`--with-living-docs`) e **mutação diferencial nas 10 stacks em Git worktree** (`--with-mutation`). Qualquer falha bloqueia e volta para a Etapa 03.
- **05. Auditoria a Frio (`REVIEW`):** Quem escreve código de produção não aprova o próprio diff (`XS_EXPRESS` e `FULL_EGM_DAG`). `review.mjs` monta um dossiê limpo (BDD Gherkin + matriz `BDD-ID`, diff + índice comprimido de assinaturas em PRs extensos, ameaças `TM-*` e vacinas, sobreviventes de mutação `80%–99%`, telemetria AST/CRAP, detector determinístico **`ORPHAN_PRODUCTION_EXPORT`** e cobrança automática de **UI Smoke**) para o **2º Auditor Goldfish** (perfil `reasoning`). `goldfish-verifier.mjs` (`review.mjs --verify-goldfish --host antigravity|claude|codex|opencode`) realiza **verificação síncrona multi-IDE de sessões reais** via `finops-ide-adapters.mjs` (promovido ao *bundle* core), valida `--verdict-file` blindado fora de `scratch/` com SHA-256, rejeita modelos rápidos, preserva `verifiedBlobs` e grava **`goldfishApprovedAt`** em `.git/aegis-gate-stamp.json`.
- **06. Ciclo do Commit (`SHIP`):** Zero commit proativo em issues avulsas. Com autorização expressa (ou por issue dentro de uma fila de épico autorizada via `.agents/rules/issue-workflow.md`), `aegis-hook-guard` (integrado a `.git/hooks/pre-commit` e Husky v8/v9 `.husky/pre-commit` via `bin/lib/git-hooks.mjs`, com `/templates/` relativizado ao `repoRoot` e guarda de escrita via shell S1/S2/S3) confere blobs criptográficos e `goldfishApprovedAt`, exige staging cirúrgico (bloqueia `git add .`, `git commit -a` e `--no-verify`) e, em projetos com `--with-finops`, **`aegis-commit.mjs`** grava JSONL + `docs/FINOPS_HISTORY.md` em **1 único commit (zero `--amend`)** com fallback `post-commit` JSONL-only + `compare-roi.mjs --render-report`. Libera a reserva, fecha a Issue no GitHub/GitLab e avança em **Modo Orquestrador** (**1 subagente `self` limpo por issue**).

---

## 🧪 Comprove na Prática (Custo Zero de API)

Não precisa acreditar na nossa palavra. Rode o simulador adversarial determinístico agora mesmo — **0 chaves de API, 0 custo de LLM, 9 ataques reais bloqueados fisicamente**:

```bash
node scripts/simulate-efficacy.mjs
```

```text
🛡️  AEGIS HARNESS v2.4 — SCORECARD DE EFICÁCIA (SIMULAÇÃO DETERMINÍSTICA)
✅ 1. Proporcionalidade XS_EXPRESS (Gherkin + 2º Goldfish sem 1º Goldfish)
✅ 2. Spec & Blob Drift — Anti-Burla Criptográfico no Commit (GF-01)
✅ 3. Superfície de Segurança — FULL_EGM_DAG + mantis-advise + 1º Goldfish (GF-01)
✅ 4. Bloqueio Multi-IDE de `git commit -a` e `--no-verify` (F-06)
✅ 5. Proteção Contra Context Bloat (> 22 KB nas Rules)
✅ 6. Consolidação Hub-Skill Idempotente (0 Perdas, Menos Ruído)
✅ 7. Auto-Imunização Mantis — Alarme de Porta Nova & Vacina Permanente
✅ 8. Plan-Before-Code Gate — Bloqueio de Código Sem Plano Validado
✅ 9. Tríade Viva In-Place — Bloqueio Anti-Tripona em docs/
📊 Resultado: 9/9 cenários adversariais mitigados
```

Também incluído:
- **Suíte de Testes de Governança (28 arquivos, 35 suítes, 272 testes):** `npm test`
- **Sincronização Auditada de Skills Externas (com confirmação interativa em falhas):** `npm run sync:skills`
- **Benchmark A/B com LLM Real (`Sem Aegis` vs. `Com Aegis v2`):** `GEMINI_API_KEY="<SUA_CHAVE>" node scripts/benchmark-ab.mjs`
- **Benchmark A/B Empírico de Sprint Completo (`benchmarks/billflow-ab/`):** 6 pedidos em linguagem humana real em repositório TypeScript *strict* (`Vanilla` vs. `Aegis v2.4.0` B2 — `5/5` no oráculo oculto, `30/30` testes, `2/2` alinhamentos `interview-me`, `1` violação Clean Code vs. `5`, e `\$0.0515`/portão Goldfish com Prefixo Estático) — veja [`benchmarks/billflow-ab/RESULTS.md`](benchmarks/billflow-ab/RESULTS.md)

---

## 🧱 Por Baixo do Capô: 7 Blocos no Seu Repositório

Sem servidor externo, sem lock-in e sem caixa-preta — apenas arquivos versionados e scripts locais que se fiscalizam entre si:

```mermaid
flowchart TD
    B1["1. Constituição<br/>AGENTS.md (< 6 KB) + .agents/rules/ (< 22 KB, sob demanda)"] -->|"lê e atualiza"| B2["2. Docs Vivos & Diagramas<br/>PRD, Arquitetura, FinOps, Threat Model"]
    B1 -->|"aciona"| B3["3. Skills Soberanas (8)<br/>Goldfish, DAG, Clean Code, Skill Studio, DB Hub, Craft, UX Eng, Diagrams"]
    B1 -->|"aciona sob demanda"| B4["4. Ecossistema (74 em 15 Hubs)<br/>Osmani, Mantis, Gemini Frontend Design, Vercel/Impeccable, DemoLab, DB/ORM & Anthropic"]

    B2 & B3 & B4 -->|"disparam e alimentam"| B5["5. Motores Determinísticos (&lt;agentDir&gt;/scripts/)<br/>aegis-runtime-core, blast-radius-polyglot, audit-verify, goldfish-verifier, aegis-commit"]
    B5 -->|"grava provas e hashes"| B6["6. Estado, Carimbos & Worktree<br/>.git/active-plans.json, gate-stamp, worktree os.tmpdir() + mutation-cache"]
    B6 -->|"validado por"| B7["7. Fiscais de Execução<br/>hooks.json + Husky v8/v9 & pre-commit + aegis-hook-guard"]
    B1 -.->|"define travas físicas"| B7
```

### 📊 ROI Empírico A/B: Fluxo Normal vs. Fluxo Aegis (`docs/FINOPS_HISTORY.md`)

Medido em sandboxes isolados via `scripts/compare-roi.mjs` (telemetria recursiva de `transcript.jsonl` do pai + subagentes filhos) e Juiz Externo cego idêntico (testes automatizados + gate de 22 regras Clean Code):

| Cenário | Desvios (Normal Puro / +Revisão LLM) | Cobertura de Testes | Tempo de Máquina (vs. Puro / +Revisão LLM) | Custo API (vs. Puro / +Revisão LLM) |
| :--- | :---: | :---: | :---: | :---: |
| **Issues Independentes (`v2`, 100% Neon)** | **`0%` vs `23.1%` / `9.0%`** | **`+6.3%`** | `+88.9%` / **`+8.1%`** | `+138.8%` / **`+33.1%`** |
| **Épico Encadeado (`v2`, 100% Neon)** | **`0%` vs `14.1%` / `7.7%`** | **`+38.5%` / `+28.6%`** | `+170.6%` / `+109.9%` | `+258.5%` / `+158.4%` |
| **Feature 6 Módulos (`v3`, DAG `flash`+Neon vs. Neon)** | **`0%` vs `34.6%` / `26.9%`** | **`+189.7%` / `+154.5%`** | `+478.8%` / `+237.1%` | `+320.1%` / `+115.5%` |
| **Calibragem DAG `v4` (`flash` declarativo vs. Neon 1:1)** | **`0%` ambos** | `8 vs 7` (`V4-A`) / `73 vs 24` (`V4-C`) | `+149.5%` (`V4-A`) / `+276%` (`V4-C`) | **`-36.9%` a `-41.3%`** *(declarativas/≤4 arqs)* / `+135.2%` *(10 mód. DAG vs. Sessão Única)* |

*(FinOps Multi-IDE opt-in via `--with-finops`: adaptadores para Antigravity, Claude Code, Codex CLI e OpenCode em `finops-ide-adapters.mjs` — também presentes no bundle core para verificação síncrona Goldfish multi-IDE — catálogo aberto multi-provedor/self-hosted em `configs/finops-pricing.json`, wrapper pré-commit `aegis-commit.mjs` em 1 único commit sem `--amend` e fallback `post-commit` JSONL-only + `compare-roi.mjs --render-report`. Modelo de ledger em [`templates/docs/FINOPS_HISTORY.template.md`](./templates/docs/FINOPS_HISTORY.template.md) e Slides 14–15 da apresentação interativa.)*

---

## 🤝 Compatibilidade Multi-Agente e Linguagens

Graças à **Seção 0 (Roteamento Modular Universal)** em `AGENTS.md`, `aegis-runtime-core.mjs` e aos **analisadores políglotas em 2 camadas nas 10 stacks** (**Camada 0:** fallback léxico rápido zero-deps em regex em `blast-radius-polyglot.mjs`, `clean-code-polyglot.mjs`, `check-architecture-boundaries.mjs`, `check-dead-code.mjs`; **Camada 1:** promoção automática para AST real via `ast-grep`, `knip`, `dependency-cruiser` e 2 analisadores AST Python condicionais), o Aegis oferece suporte oficial pleno Tier 1 aos **4 hosts de IA**, **Husky v8/v9**, **monorepos (`packages/*`/`apps/*`)** e **10 linguagens** (`TypeScript/JS`, `Python`, `PHP`, `Go`, `Rust`, `Java`, `Kotlin`, `C#/.NET`, `Flutter/Dart`, `Swift`) com **auto-sync aditivo de stacks**:

| Host Oficial Tier 1 | Flag de Instalação | Integração Constitucional e Guardrails |
| :--- | :--- | :--- |
| **Google Antigravity / Gemini CLI** | `--agent antigravity` | `AGENTS.md` + `.agents/rules/` + `.agents/scripts/` + hook nativo `PreToolUse` (`.agents/hooks.json`) + `invoke_subagent`. |
| **Anthropic Claude Code** | `--agent claude` | `CLAUDE.md` (`@AGENTS.md`) + hook `PreToolUse` (`.claude/settings.json`) + `.claude/agents/`. |
| **OpenAI Codex CLI & Web** | `--agent codex` | `AGENTS.md` + `codex exec --sandbox read-only` (Goldfish) + `--full-auto` (fatias DAG). |
| **OpenCode (CLI / TUI)** | `--agent opencode` | `AGENTS.md` + plugin nativo `.opencode/plugins/aegis-hook-guard.mjs` (`tool.execute.before`) + subagentes. |

---

## 📚 Referência Técnica (Expandir)

<details>
<summary><strong>1. Catálogo de 82 Agent Skills em 15 Hubs Idempotentes (Upstream + Fallback Offline de ~10,8 MB)</strong></summary>

- **Engenharia (26 skills — `addyosmani/agent-skills` → Hub `using-agent-skills`):** `interview-me`, `idea-refine`, `doubt-driven-development`, `spec-driven-development`, `test-driven-development`, `code-review-and-quality`, `accessibility-engineering`, `security-and-hardening`, etc.
- **Qualidade Web (6 skills — `addyosmani/web-quality-skills` → Hub `web-quality-audit`):** `accessibility`, `core-web-vitals`, `performance`, `seo`, `best-practices`.
- **Modern Web (1 skill — `GoogleChrome/modern-web-guidance`):** `modern-web-guidance`.
- **Segurança Defensiva (19 skills — `google/mantis` → Hubs `mantis-meta-agent` + `mantis-advise`):** pipeline de 15 estágios + consultoria Shift-Left.
- **Design Engineering (1 skill — nativa):** `gemini-frontend-design` (pareada com o micro-linter determinístico `ui-design-sensor.mjs`, sempre ativo no `audit-verify.mjs`).
- **Pesquisa Multi-Agente (1 skill — `google-gemini/demolab`):** `deep-research` (pesquisa paralela por subagentes com verificação em fontes primárias e síntese citada).
- **Núcleo Soberano Aegis (8 skills — `skills/sovereign/`):**
  - `egm-goldfish-review` (auditoria a frio proporcional em 3 *tiers*),
  - `dag-slice-orchestrator` (ondas DAG + Hard Sandbox SHA-256 + perfis abstratos de modelo),
  - `clean-code-audit` (22 regras + `CRAP < 10`),
  - `skill-studio` (`anthropics/skills` `skill-creator` com *Compare-First* + Linha 0 determinística `validate-skill.mjs` + NVIDIA SkillSpector e revisão semântica),
  - `database-hub` (consolidando 11 skills oficiais de 1ª parte: `timescale/pg-aiguide` PostgreSQL, `mariadb/skills`, `planetscale/database-skills` MySQL, `prisma/skills`, `firebase/agent-skills`),
  - `engineering-craft` (consolidando 5 skills MIT de `mattpocock/skills`: `codebase-design`, `improve-codebase-architecture`, `prototype`, `retro`, `writing-for-agents`),
  - `ux-engineering` (consolidando `vercel-labs/web-interface-guidelines` MIT + módulos UX de `pbakaus/impeccable` Apache-2.0, injetada automaticamente por `blast-radius.mjs` em mudanças de UI),
  - `architecture-diagrams` (micro-skill leve para Mermaid/C4, HTML+SVG e Excalidraw JSON pareada ao sensor 0-token `<!-- aegis-diagram-sources: ... -->`).
- **Segurança de Supply Chain & Agentes (1 skill — upstream + fallback offline):** `safe-anything` (segredos, Dockerfiles, CVEs OSV.dev e auditoria de `.mcp.json`/`hooks.json`).

Todas as **74 skills externas** são fixadas por commit SHA-40 em `sources.manifest.json` com cache offline compacto embutido (`skills/fallback-cache/`, reduzido de `~34,1 MB` para **`~10,8 MB`**, -68,4%) para redes corporativas.

</details>

<details>
<summary><strong>2. Perfis Abstratos de Modelo & Rotação Free-Tier</strong></summary>

A v2.4.0 utiliza **perfis abstratos de modelo (`fast`, `default`, `reasoning`)** em *skills* operacionais e *hooks*, eliminando IDs transitórios de modelos:

| Fase do Ciclo | Perfil Abstrato | Papel / Exemplos |
| :--- | :--- | :--- |
| **`DEFINE` / `PLAN` e 1º/2º Goldfish** | **`reasoning`** (Raciocínio de fronteira — modelos rápidos são bloqueados fisicamente por `--verify-goldfish`) | Gemini fronteira, Claude Opus/Sonnet, GPT-5/o3, DeepSeek-R1 |
| **`BUILD` (Sessão Principal ou Fatias DAG)** | **`fast` → `default` → `reasoning`** (`fast` em fatias `XS`/`S` bem mapeadas, `default` em `M`, Retry Escalation automático após 2 falhas) | Flash / Haiku / Mini → Sonnet / Default → Reasoning |
| **`AUDIT` (`blast-radius`, `audit-verify`, `scan-clean-code`)** | **0 tokens (100% determinístico local)** | Scripts Node.js / Python em `<agentDir>/scripts/` |

**Roteadores multi-modelo / free-tier (OpenRouter, LiteLLM, Ollama):** toda a camada determinística (`aegis-hook-guard`, `.git/hooks/pre-commit`, `audit-verify`, `ast-grep`, `CRAP < 10`, sandbox SHA-256) continua 100% blindada. Rotacione modelos `fast` livremente no `BUILD`, mas mantenha um perfil `reasoning` fixado no `PLAN` e no `goldfish-auditor`.

</details>

<details>
<summary><strong>3. Modos de Instalação: Padrão vs. <code>--upgrade</code> vs. <code>--with-finops</code> vs. <code>--force</code></strong></summary>

| Modo | O Que Atualiza | O Que Preserva Intacto |
| :--- | :--- | :--- |
| **Sem flag (padrão)** | Instala apenas arquivos ausentes (aloca scripts gerenciados em `<agentDir>/scripts/`). | Tudo que já existe no projeto. |
| **`--upgrade` *(recomendado)*** | Atualiza o **motor** (`<agentDir>/scripts/`, `.agents/skills/`, hooks via `bin/lib/git-hooks.mjs` com suporte a Husky v8/v9 e preservação de hook customizado, e pontes de IDE); migra automaticamente `scripts/` legado → `<agentDir>/scripts/`, remove `RETIRED_SKILLS` e o legado `review-context-signals.mjs`, preserva `AGENTS.md` e `.agents/rules/*.md` customizados e gera `scratch/upgrade-diff-report.md`. | `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`, `workspace/kb/THREAT_MODEL.md`, `harness.config.json`, `AGENTS.md`, `.agents/rules/*.md` e `.git/hooks/pre-commit` customizados. |
| **`--upgrade --interactive`** | Mesmo que `--upgrade`, perguntando interativamente por arquivo customizado (`[A]dicionar seções faltantes`, `[S]obrescrever`, `[M]anter local`). | Qualquer arquivo em que você optar por manter as customizações locais. |
| **`--with-finops` *(opt-in)*** | Ativa adaptadores FinOps multi-IDE (`finops-ide-adapters.mjs`), *wrapper* pré-commit `aegis-commit.mjs` (1 commit, zero `--amend`), fallback `post-commit` JSONL e modelo de `docs/FINOPS_HISTORY.md` (`modules.finops: true`). | Documentação existente e histórico Git. |
| **`--with-mutation` / `--with-living-docs` *(opt-in)*** | Habilita sensores opcionais em `harness.config.json` (`modules`: `mutation`, `livingDocs`) — desligados por padrão enquanto núcleo, `ui-design-sensor.mjs` e **Mantis** seguem obrigatórios. | Documentação existente, regras customizadas e módulos já ativos no `--upgrade`. |
| **`--commit` *(opt-in)*** | Cria um commit isolado do bootstrap/upgrade **somente** se a árvore Git estava limpa antes (staging cirúrgico, sem `--no-verify`, garante `scratch/` no `.gitignore` e passa com segurança pelo próprio `pre-commit` do Aegis via `AEGIS_BOOTSTRAP_COMMIT` escopado). | Qualquer alteração prévia não-commitada ou hook customizado (nunca força commit). |
| **`--refresh-skills` *(opt-in)*** | Re-clona e verifica no GitHub os repositórios *upstream* fixados por `SHA-40` em vez de usar direto o snapshot empacotado em `skills/fallback-cache/`. | Documentação existente e regras customizadas. |
| **`doctor` / `status` *(diagnóstico)*** | Executa `aegis-doctor.mjs` (`npx aegis-engineering-harness doctor [--json]` ou `node .agents/scripts/aegis-doctor.mjs`) — diagnóstico em 1 tela de hooks Git/Husky, carimbos, IDE detectada, módulos opt-in, modo de enforcement, orçamento `< 22 KB` e o comando exato para destravar. | Somente leitura (não altera arquivos). |
| **`enforcement: "warn"` *(brownfield)*** | Configure `"enforcement": "warn"` em `harness.config.json` (default fail-closed: `"enforce"`) para emitir `[WARN]` sem bloquear commits nem falsificar carimbos no Dia 1, mantendo bloqueios absolutos de segurança (`CWE-78`, guardrails `F-07`, `aegis:managed`, `--no-verify`) sempre ativos. | Guardrails absolutos de segurança permanecem 100% ativos. |
| **`--force`** | Sobrescreve 100% dos arquivos do harness. | Nada (use apenas com `git status` limpo). |

</details>

---

## 🎞️ Apresentação Interativa

Quer apresentar o Aegis Harness para o seu time ou liderança? O repositório inclui uma **apresentação web widescreen de 16 slides** (em Português e Inglês) construída com **tema Kiln escuro/claro** com diagramas SVG em zoom progressivo sobre SDD em 2 camadas, as 6 etapas do ciclo, a arquitetura em 7 blocos, benchmarks FinOps/ROI e um slide de Hands-On pronto para testar:

- **Apresentação ao vivo (Português):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/](https://raphaelbalbinot.github.io/aegis-harness/presentation/)
- **Apresentação ao vivo (English):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html](https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html)
- **Modelo de Ledger FinOps e ROI:** [`templates/docs/FINOPS_HISTORY.template.md`](./templates/docs/FINOPS_HISTORY.template.md).
- **Trilha de aprofundamento:** [walkinglabs/learn-harness-engineering](https://github.com/walkinglabs/learn-harness-engineering) para os fundamentos teóricos de *Harness Engineering*.

---

<div align="center">
Se o Aegis Harness ajudar a manter seu código assistido por IA limpo e auditável, considere deixar uma ⭐ no repositório!
</div>
