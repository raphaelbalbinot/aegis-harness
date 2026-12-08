<div align="center">

# 🛡️ Aegis Harness

**Trilhos determinísticos, revisão adversarial a frio e skills políglotas para transformar agentes de IA em engenheiros de software seniores auditáveis.**

[![Node >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](#início-rápido-30-segundos)
[![Multi-Agente](https://img.shields.io/badge/Agentes-8%2B%20IDEs%20e%20CLIs-orange)](#compatibilidade-multi-agente-e-linguagens)
[![Skills](https://img.shields.io/badge/Agent%20Skills-81%20em%2015%20Hubs-blue)](#por-baixo-do-capô-7-blocos-no-seu-repositório)
[![Testes](https://img.shields.io/badge/Testes%20de%20Governança-45%20verdes-brightgreen)](#comprove-na-prática-custo-zero-de-api)
[![Dogfooding](https://img.shields.io/badge/Dogfooding-Governado%20pelo%20pr%C3%B3prio%20Aegis-success)](#comprove-na-prática-custo-zero-de-api)

[Início Rápido](#-início-rápido-30-segundos) · [Como Funciona](#-como-funciona-o-ciclo-de-6-etapas) · [Por Baixo do Capô](#-por-baixo-do-capô-7-blocos-no-seu-repositório) · [Comprove na Prática](#-comprove-na-prática-custo-zero-de-api) · [Slides Interativos](#-apresentação-interativa) · [🇺🇸 English](README.md)

</div>

---

> *"Um LLM de fronteira é um motor probabilístico de altíssima potência, mas sem freios nativos. O **Engineering Harness** não reduz a potência do modelo — ele canaliza 100% dessa força bruta para dentro de trilhos determinísticos onde alucinações, regressões e dívida técnica são fisicamente bloqueadas."*
> — Inspirado em **Addy Osmani** (*AI-Assisted Engineering*) e **Anthropic Engineering** (*Building Effective Agents*)

## Por que o Aegis?

Arquivos `.cursorrules` e pacotes passivos de prompts parecem rápidos no **Dia 1** e travam no **Dia 7**: em sessões longas o modelo esquece regras, aprova os próprios erros (*self-review bias*), edita arquivos fora do combinado e commita sem testar.

O **Aegis Harness** não é um pacote de prompts nem um SDK de chatbots. É um **Engineering Harness nativo de repositório** com hooks físicos `PreToolUse`, sandbox criptográfico SHA-256, auditores independentes sem memória e auto-imunização diária de segurança.

| Categoria | O Que Faz | Limitação / Papel Real |
| :--- | :--- | :--- |
| **Prompt / Rules Pack** (`.md` soltos) | Sugere boas práticas via texto passivo. | Truncamento silencioso (`> 24 KB`), esquecimento em sessões longas, sem trava física e *self-review bias*. |
| **Agent Framework** (LangChain, CrewAI) | Cria chatbots e fluxos de IA dentro do seu produto. | Não governa o ciclo de engenharia do repositório, diffs, AST ou commits. |
| **Aegis Engineering Harness** | **Constituição (`< 22 KB`) + 81 Skills + Hooks `PreToolUse` + Duplo Auditor a Frio + Sandbox SHA-256 + 12 Portões.** | Bloqueia fisicamente planos sem auditoria, edições fora da fatia, portas de segurança sem vacina e commits sem carimbo em **8+ agentes de IA**. |

### 📄 Spec-Driven Development (SDD) sem Alucinação de Legado & Context Bloat

No SDD tradicional, cada entrega cria uma nova pasta de especificação dentro do repositório. Com o tempo, acumulam-se dezenas de specs históricas que inflam a janela de contexto (*Context Bloat*) e impedem o agente de distinguir o que é **vigente** do que é **passado** — por exemplo, após migrar de MariaDB para PostgreSQL, uma nova feature lê uma spec antiga e volta a gerar código para MariaDB.

O Aegis resolve as principais falhas do SDD separando o fluxo em **duas camadas** + guardrails determinísticos:

| Problema do SDD Tradicional | Como o Aegis Resolve |
| :--- | :--- |
| **Acúmulo de specs históricas & alucinação de legado** | **1. Histórico em Issues/Tasks** *(GitHub Issues / GitLab Tasks)*: fica fora do contexto permanente; a IA lê apenas a issue da vez e registra o plano na própria tarefa.<br>**2. Estado Vivo *in-place* em `docs/`** *(4 arquivos)*: **`PRD.md`** (*o quê e por quê*), **`ARCHITECTURE.md`** (*como*), **`DIRETRIZES_DOMINIO.md`** (*regras de negócio*) e **`FINOPS_HISTORY.md`** (*tokens, cache hit, US\$ e defeitos*) + alerta de drift arquitetural no 2º *Goldfish*. |
| ***Context Bloat* & diluição de atenção** | Constituição `< 6 KB`, teto `< 22 KB` em `.agents/rules/`, **81 skills comprimidas em 15 hubs** (-81,5% na superfície raiz) e 1 subagente `self` limpo por issue. |
| **Burocracia *Waterfall* em tarefas pequenas** | **Proporcionalidade via `blast-radius`**: tarefas pequenas seguem o *fast-track* `XS_EXPRESS` (sem `idea-refine` nem overhead multi-onda). |
| ***Silent Pass* & paralisia *brownfield*** | **Duplo Auditor *Goldfish* (memória zero)** + 12 portões determinísticos, documentação incremental por módulo tocado e suporte a *baseline* de legado. |

---

## ⚡ Início Rápido (30 Segundos)

**Pré-requisitos:** `Node.js >= 20` + `Git` *(motor unificado em Node.js para as 10 linguagens suportadas; em projetos Python/políglotas, o Aegis instala também 2 analisadores AST Python nativos de fronteiras arquiteturais e código morto).*

### Rodando direto via `npx` (sem clonar nada)
```bash
# Dentro da pasta do seu projeto (rode `git init` antes em projetos zerados; adicione `--commit` em árvore limpa para isolar o bootstrap em um commit):
npx github:raphaelbalbinot/aegis-harness --target . --agent all --commit

# Para atualizar apenas o motor depois (sem tocar na sua documentação):
npx github:raphaelbalbinot/aegis-harness --target . --upgrade
```

### Ou clonando 1 única vez localmente
```bash
git clone https://github.com/raphaelbalbinot/aegis-harness.git ~/aegis-harness

node ~/aegis-harness/bin/init-harness.mjs --target ../meu-projeto --agent all
```

> **Não-destrutivo por padrão:** o instalador já cria a estrutura inicial da documentação viva (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md` e `workspace/kb/THREAT_MODEL.md`) sem sobrescrever nada que já exista no projeto.

---

## 🔄 Como Funciona: O Ciclo de 6 Etapas

Toda entrega atravessa um ciclo fechado com portões determinísticos e loops de proteção — claro para quem tem base técnica inicial e rigoroso para programadores experientes.

```mermaid
flowchart TD
    S1["01. Ideação<br/>interview-me (95%+)<br/>idea-refine condicional"] --> S2["02. Planejamento<br/>blast-radius · Gherkin<br/>1º Auditor Goldfish"]
    S2 -->|"Confiança < 95% ou<br/>Requer decisão humana"| S1
    S2 -->|"Aprovação Humana"| S3["03. Construção<br/>Ondas DAG · TDD<br/>Sandbox SHA-256"]
    S3 --> S4["04. Validação<br/>12 Portões · 22 Clean Code<br/>Mantis Diário + Vacina"]
    S4 -->|"Qualquer portão falha"| S3
    S4 --> S5["05. Auditoria a Frio<br/>review.mjs + 2º Goldfish<br/>Memória zero"]
    S5 -->|"Reprovado"| S3
    S5 -->|"Aprovado + Carimbo"| S6["06. Ciclo do Commit<br/>Ordem humana · Hook<br/>Staging cirúrgico · Release"]
```

- **01. Ideação (`DEFINE`):** Zero código prematuro enquanto a ideia está em debate. Executa `interview-me` até atingir `≥ 95%` de clareza, aciona `idea-refine` apenas em features novas de produto/UX ou pedidos exploratórios (desligado em bugfix/refactor/`XS_EXPRESS`) e atualiza a documentação viva.
- **02. Planejamento (`PLAN`):** Impõe **1 Issue = 1 Ciclo** (nunca empilha múltiplas issues de um épico em um único commit). Roda `blast-radius` (`XS_EXPRESS` vs. `FULL_EGM_DAG` + `mantis-advise` se tocar em superfície sensível), reserva arquivos (`plan-collision`), exige `Confidence Gate ≥ 95%`, **BDD Gherkin 1:1 por fatia** (`BDD-01..N`) e **Grafo DAG com Mermaid de Ondas + `Onda | depends_on`** em planos `≥ 2` fatias. Passa pelo **1º Auditor Goldfish (memória zero)**, espelha o plano consolidado na Issue (GitHub/GitLab) e bloqueia fisicamente qualquer `❓ Requer decisão humana`.
- **03. Construção em Fatias (`BUILD`):** Quebra o plano em ondas DAG paralelas disjuntas protegidas por **Hard Sandbox SHA-256** (`snapshot-slice` / `verify-slice --revert-unauthorized`). Segue TDD (`Red → Green → Refactor`) com **Retry Escalation** automático para um modelo mais forte após 2 falhas.
- **04. Validação na Esteira (`VERIFY`):** `audit-verify.mjs` (sem shell, imune a `CWE-78`) executa **12 portões em paralelo por padrão** (use `"parallelGates": false` no `harness.config.json` ou `--serial` se algum portão disputar a mesma porta/banco local) — cobrindo lockfile, AST, fronteiras, código morto, tipos/testes, **22 regras de Clean Code** com `CRAP < 10` e instruções `→ Como corrigir:` auto-remediáveis — além de **Auto-Imunização Mantis** (`aegis-surface-hash` + vacinas `TM-*`), ***Doc-Gardening* 0-token** (links quebrados em docs tocados), **guarda anti-*Test Tampering*, segurança `.mcp.json`/Unicode Bidi (`ASI04`)** e **mutação diferencial transparente orientada a risco** em módulos críticos. Qualquer falha bloqueia e volta para a Etapa 03.
- **05. Auditoria a Frio (`REVIEW`):** Quem escreve o código não aprova o próprio diff. `review.mjs` monta um dossiê limpo (BDD Gherkin + matriz `BDD-ID`, diff + índice comprimido de assinaturas em PRs extensos, ameaças `TM-*` e vacinas, sobreviventes de mutação `80%–99%`, telemetria AST/CRAP, detector determinístico **`ORPHAN_PRODUCTION_EXPORT`** e cobrança automática de **UI Smoke** em navegador real) para o **2º Auditor Goldfish**. Gerar o dossiê sozinho não libera o commit: `review.mjs --verify-goldfish <subagent-id>` verifica o transcript real (`transcript_full.jsonl` / `--verdict-file`), rejeita modelos rápidos, preserva `verifiedBlobs` e grava **`goldfishApprovedAt`** em `.git/aegis-gate-stamp.json`.
- **06. Ciclo do Commit (`SHIP`):** Zero commit proativo em issues avulsas. Com autorização expressa (ou por issue dentro de uma fila de épico autorizada via `.agents/rules/issue-workflow.md`), `aegis-hook-guard` confere blobs criptográficos e `goldfishApprovedAt`, exige staging cirúrgico (bloqueia `git add .`, `git commit -a` e `--no-verify`), libera a reserva, fecha automaticamente a Issue no GitHub/GitLab (e a issue pai se for a última aberta) e avança em **Modo Orquestrador** (**1 subagente `self` limpo por issue**, sem `/compact` manual — usando `/compact` apenas no fallback na thread principal).

---

## 🧪 Comprove na Prática (Custo Zero de API)

Não precisa acreditar na nossa palavra. Rode o simulador adversarial determinístico agora mesmo — **0 chaves de API, 0 custo de LLM, 7 ataques reais bloqueados fisicamente**:

```bash
node scripts/simulate-efficacy.mjs
```

```text
🛡️  AEGIS HARNESS v2 — SCORECARD DE EFICÁCIA (SIMULAÇÃO DETERMINÍSTICA)
✅ 1. Duplo Portão Goldfish Universal (I-01 em XS_EXPRESS)
✅ 2. Spec & Blob Drift — Anti-Burla Criptográfico no Commit (GF-01)
✅ 3. Superfície de Segurança — FULL_EGM_DAG + mantis-advise
✅ 4. Bloqueio Multi-IDE de `git commit -a` e `--no-verify` (F-06)
✅ 5. Proteção Contra Context Bloat (> 22 KB nas Rules)
✅ 6. Consolidação Hub-Skill Idempotente (0 Perdas, Menos Ruído)
✅ 7. Auto-Imunização Mantis — Alarme de Porta Nova & Vacina Permanente
📊 Resultado: 7/7 cenários adversariais mitigados
```

Também incluído:
- **Suíte de Testes de Governança (51 testes):** `npm test`
- **Benchmark A/B com LLM Real (`Sem Aegis` vs. `Com Aegis v2`):** `GEMINI_API_KEY="sua-chave" node scripts/benchmark-ab.mjs`

---

## 🧱 Por Baixo do Capô: 7 Blocos no Seu Repositório

Sem servidor externo, sem lock-in e sem caixa-preta — apenas arquivos versionados e scripts locais que se fiscalizam entre si:

```mermaid
flowchart TD
    B1["1. Constituição<br/>AGENTS.md (< 6 KB) + .agents/rules/ (100% sob demanda: model_decision/glob)"] -->|"lê e atualiza"| B2["2. Docs Vivos<br/>PRD, Arquitetura, Histórico FinOps, Threat Model"]
    B1 -->|"aciona"| B3["3. Skills Aegis (5)<br/>Goldfish, DAG, Clean Code, Skill Studio, Database Hub"]
    B1 -->|"aciona sob demanda"| B4["4. Ecossistema (70)<br/>Addy Osmani, Mantis, Archify, Hallmark, DemoLab, DB/ORM & Anthropic"]

    B2 & B3 & B4 -->|"disparam e alimentam"| B5["5. Motores Determinísticos<br/>blast-radius, audit-verify, review"]
    B5 -->|"grava provas e hashes"| B6["6. Estado e Carimbos<br/>.git/active-plans + gate-stamp"]
    B6 -->|"validado por"| B7["7. Fiscais de Execução<br/>hooks.json + aegis-hook-guard"]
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

*(Trilha completa de auditoria, catálogo aberto multi-provedor/self-hosted em `configs/finops-pricing.json` com sync mensal via LiteLLM e rastreamento de mídia generativa, e registro automático pós-commit por delta de watermark em `.git/hooks/post-commit` + `.git/aegis-finops-pending.json` em [`docs/FINOPS_HISTORY.md`](./docs/FINOPS_HISTORY.md) e nos Slides 14–15 da apresentação interativa.)*

---

## 🤝 Compatibilidade Multi-Agente e Linguagens

Graças à **Seção 0 (Roteamento Modular Universal)** em `AGENTS.md` e ao **motor unificado Node.js políglota** (mais 2 analisadores AST Python condicionais em projetos Python), o Aegis opera nativamente em **8+ assistentes de IA** e **10 linguagens** (`TypeScript/JS`, `Python`, `PHP`, `Go`, `Rust`, `Java`, `Kotlin`, `C#/.NET`, `Flutter/Dart`, `Swift`) com **auto-sync aditivo de stacks** para monorepos evolutivos:

| Assistente / IDE | Flag de Instalação | Integração Constitucional e Guardrails |
| :--- | :--- | :--- |
| **Google Antigravity / Gemini CLI** | `--agent antigravity` | `AGENTS.md` + `.agents/rules/` + hook nativo `PreToolUse` (`.agents/hooks.json`) + `invoke_subagent`. |
| **OpenCode (CLI / TUI)** | `--agent opencode` | `AGENTS.md` + plugin nativo `.opencode/plugins/aegis-hook-guard.mjs` (`tool.execute.before`) + subagentes. |
| **GitHub Copilot, Windsurf, Amazon Q, Cline, Roo** | `--agent all` | `AGENTS.md` + trava universal `.git/hooks/pre-commit` (`aegis-hook-guard --pre-commit`). |
| **AWS Kiro** | `--agent kiro` | `AGENTS.md` + `.kiro/steering/aegis.md` + scripts determinísticos Multi-OS. |
| **Anthropic Claude Code** | `--agent claude` | `CLAUDE.md` (`@AGENTS.md`) + hook `PreToolUse` (`.claude/settings.json`) + `.claude/agents/`. |
| **OpenAI Codex CLI & Web** | `--agent codex` | `AGENTS.md` + `codex exec --sandbox read-only` (Goldfish) + `--full-auto` (fatias DAG). |
| **Cursor** | `--agent cursor` | `AGENTS.md` + `.cursor/hooks.json` (`beforeShellExecution`). |

---

## 📚 Referência Técnica (Expandir)

<details>
<summary><strong>1. Catálogo de 81 Agent Skills em 15 Hubs Idempotentes (Upstream + Fallback Offline)</strong></summary>

- **Engenharia (26 skills — `addyosmani/agent-skills` → Hub `using-agent-skills`):** `interview-me`, `idea-refine`, `doubt-driven-development`, `spec-driven-development`, `test-driven-development`, `code-review-and-quality`, `accessibility-engineering`, `security-and-hardening`, etc.
- **Qualidade Web (6 skills — `addyosmani/web-quality-skills` → Hub `web-quality-audit`):** `accessibility`, `core-web-vitals`, `performance`, `seo`, `best-practices`.
- **Modern Web (2 skills — `GoogleChrome/modern-web-guidance`):** `modern-web-guidance`, `chrome-extensions`.
- **Arquitetura Viva (2 skills — `tt-a1i/archify` v3.3 → Hub `archify`):** `archify`, `archify-pr`.
- **Segurança Defensiva (19 skills — `google/mantis` → Hubs `mantis-meta-agent` + `mantis-advise`):** pipeline de 15 estágios + consultoria Shift-Left.
- **Design Engineering (1 skill — `nutlope/hallmark` v2.0):** `hallmark`.
- **Pesquisa Multi-Agente (1 skill — `google-gemini/demolab`):** `deep-research` (pesquisa paralela por subagentes com verificação em fontes primárias e síntese citada).
- **Núcleo Soberano Aegis (6 skills — `skills/sovereign/`):** `egm-goldfish-review`, `dag-slice-orchestrator`, `clean-code-audit` (22 regras + `CRAP < 10`), `skill-studio` (`anthropics/skills` `skill-creator` com *Compare-First* + Linha 0 determinística `validate-skill.mjs` + auditoria NVIDIA SkillSpector e revisão semântica), `database-hub` (consolidando skills oficiais de 1ª parte: `timescale/pg-aiguide` PostgreSQL, `mariadb/skills`, `planetscale/database-skills` MySQL, `prisma/skills`, `firebase/agent-skills`), `engineering-craft` (consolidando 5 skills MIT de `mattpocock/skills`: `codebase-design`, `improve-codebase-architecture`, `prototype`, `retro`, `writing-for-agents`).
- **Segurança de Supply Chain & Agentes (1 skill — upstream + fallback offline):** `safe-anything` (segredos, Dockerfiles, CVEs OSV.dev e auditoria de `.mcp.json`/`hooks.json`).

Todas as skills upstream são fixadas por commit SHA-40 em `sources.manifest.json` com cache offline embutido (`skills/fallback-cache/`) para redes corporativas.

</details>

<details>
<summary><strong>2. Modelos Recomendados por Fase & Rotação Free-Tier</strong></summary>

| Fase do Ciclo | Perfil de Modelo Recomendado | Exemplos |
| :--- | :--- | :--- |
| **`DEFINE` / `PLAN` e 1º/2º Goldfish** | **Reasoning / Frontier** (`Model: "pro"` — no Antigravity, usar `"pro"` apenas se verificado como `Carbon`, senão `"inherit"`) | Gemini 4 Carbon/Neon, Claude Opus/Sonnet, GPT-5/o3, DeepSeek-R1 |
| **`BUILD` (Sessão Principal ou Fatias DAG)** | **Roteamento por Tier** (`flash_lite`/`flash` em fatias `XS`/`S` bem mapeadas, `inherit` em `M`, Retry Escalation para Tier 3) | Gemini 3.8 Flash / 4 Neon, Claude Haiku/Sonnet, Codex-mini/default |
| **`AUDIT` (`blast-radius`, `audit-verify`, `scan-clean-code`)** | **0 tokens (100% determinístico local)** | Scripts Node.js / Python em `scripts/` |

**Roteadores multi-modelo / free-tier (OpenRouter, LiteLLM, Ollama):** toda a camada determinística (`aegis-hook-guard`, `.git/hooks/pre-commit`, `audit-verify`, `ast-grep`, `CRAP < 10`, sandbox SHA-256) continua 100% blindada. Rotacione modelos rápidos livremente no `BUILD`, mas mantenha um modelo forte fixado no `PLAN` e no `goldfish-auditor`.

</details>

<details>
<summary><strong>3. Modos de Instalação: Padrão vs. <code>--upgrade</code> vs. <code>--force</code></strong></summary>

| Modo | O Que Atualiza | O Que Preserva Intacto |
| :--- | :--- | :--- |
| **Sem flag (padrão)** | Instala apenas arquivos ausentes. | Tudo que já existe no projeto. |
| **`--upgrade` *(recomendado)*** | Atualiza o **motor** (`scripts/`, `.agents/skills/`, hooks e pontes de IDE); preserva `AGENTS.md` e `.agents/rules/*.md` customizados gerando relatório de seções faltantes/removidas em `scratch/upgrade-diff-report.md`. | `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`, `workspace/kb/THREAT_MODEL.md`, `harness.config.json`, `AGENTS.md` e `.agents/rules/*.md` customizados. |
| **`--upgrade --interactive`** | Mesmo que `--upgrade`, perguntando interativamente por arquivo customizado (`[A]dicionar seções faltantes`, `[S]obrescrever`, `[M]anter local`). | Qualquer arquivo em que você optar por manter as customizações locais. |
| **`--commit` *(opt-in)*** | Cria um commit isolado do bootstrap/upgrade **somente** se a árvore Git estava limpa antes (staging cirúrgico, sem `--no-verify`). | Qualquer alteração prévia não-commitada ou hook customizado (nunca força commit). |
| **`--force`** | Sobrescreve 100% dos arquivos do harness. | Nada (use apenas com `git status` limpo). |

</details>

---

## 🎞️ Apresentação Interativa

Quer apresentar o Aegis Harness para o seu time ou liderança? O repositório inclui uma **apresentação web widescreen de 16 slides** (em Português e Inglês) construída com **Hallmark (tema Kiln escuro/claro)** com diagramas SVG em zoom progressivo sobre SDD em 2 camadas, as 6 etapas do ciclo, a arquitetura em 7 blocos, benchmarks FinOps/ROI e um slide de Hands-On pronto para testar:

- **Apresentação ao vivo (Português):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/](https://raphaelbalbinot.github.io/aegis-harness/presentation/)
- **Apresentação ao vivo (English):** [https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html](https://raphaelbalbinot.github.io/aegis-harness/presentation/en.html)
- **Benchmarks FinOps e ROI:** [`docs/FINOPS_HISTORY.md`](docs/FINOPS_HISTORY.md).
- **Trilha de aprofundamento:** [walkinglabs/learn-harness-engineering](https://github.com/walkinglabs/learn-harness-engineering) para os fundamentos teóricos de *Harness Engineering*.

---

<div align="center">
Se o Aegis Harness ajudar a manter seu código assistido por IA limpo e auditável, considere deixar uma ⭐ no repositório!
</div>
