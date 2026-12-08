# 📜 Constituição do Produto (PRD) — Aegis Harness

> **Status:** Documento Constitucional Ativo (Dogfooding do próprio Aegis Harness v2.2.0)  
> **Escopo:** Define o propósito, público-alvo, requisitos funcionais, critérios de aceite e limites operacionais do **Aegis Engineering Harness**. Nenhuma evolução estrutural do motor deve contradizer os invariantes descritos aqui.

---

## 1. Visão Geral & Propósito do Produto
- **Problema Resolvido:** Agentes autônomos de código baseados em LLMs aceleram entregas iniciais, mas falham em sessões longas e bases em crescimento devido a *Context Rot*, *self-review bias* (autorrevisão na mesma memória), agência excessiva sobre o repositório Git (`git add .`, `--no-verify`, edições fora do escopo) e acúmulo silencioso de dívida técnica e vulnerabilidades. Pacotes passivos de *prompts* (`.cursorrules`, `.md` soltos) não possuem travas físicas.
- **Público-Alvo & Personas:**
  - *Primário:* Engenheiros de software, arquitetos e líderes técnicos que utilizam assistentes/agentes de IA (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro, Copilot) em projetos *greenfield* ou *brownfield*.
  - *Secundário:* Equipes corporativas e de segurança (*AppSec/Platform Engineering*) que exigem auditabilidade, operação offline/restrita, FinOps mensurável e independência de fornecedor (*zero lock-in*).
- **Proposta de Valor Central:** Canalizar 100% da potência probabilística dos LLMs para dentro de **trilhos determinísticos nativos de repositório** — constituição enxuta (`< 22 KB`), **82 *Agent Skills* em 15 hubs idempotentes** (-81,7% na superfície de descoberta), **3 *tiers* proporcionais de cerimônia**, *Hard Sandbox* SHA-256, 12 portões sem *shell*, auto-imunização de segurança (*Mantis*) e auditoria independente a frio (*Goldfish*) — sem servidor externo e sem *lock-in*.

---

## 2. Modelo de Distribuição, Licenciamento & Limites Operacionais
- **Modelo de Distribuição:** *Open-source*, 100% local no repositório Git, instalável em um comando via `npx github:raphaelbalbinot/aegis-harness` ou clone local (`node bin/init-harness.mjs`).
- **Orçamentos e Limites Operacionais (FinOps & Contexto):**
  - Constituição raiz (`AGENTS.md`): `< 6 KB`; conjunto total de regras ativas (`.agents/rules/`): `< 22 KB`.
  - Camada de auditoria determinística (`blast-radius`, `audit-verify`, `scan-clean-code`, `aegis-hook-guard`, `hallmark-ui-sensor`, `living-docs-check`, simulador adversarial): **0 *tokens* de LLM** (100% execução local).
  - *Cache* offline compacto de *skills*: `~10,8 MB` (redução de 68,4% frente aos `~34,1 MB` da v2.1.0 após a substituição de `archify` por `architecture-diagrams` e remoção de `chrome-extensions`).
  - Telemetria FinOps Multi-IDE (*opt-in* via `--with-finops`): adaptadores nativos em `finops-ide-adapters.mjs` (Antigravity, Claude Code, Codex CLI e OpenCode *best-effort*), *wrapper* pré-commit `aegis-commit.mjs` (grava `scratch/finops_history.jsonl` + `docs/FINOPS_HISTORY.md` em **1 único commit**, **zero `--amend`**), *fallback* `.git/hooks/post-commit` JSONL-only + `compare-roi.mjs --render-report`, delta por *watermark* em `.git/aegis-finops-pending.json` e catálogo aberto multi-provedor/self-hosted em `configs/finops-pricing.json`.
- **Métricas de Sucesso (KPIs):**
  - **0%** de desvios de governança após os portões determinísticos e auditoria independente *Goldfish*;
  - **100%** (9/9) dos cenários adversariais bloqueados no simulador determinístico (`scripts/simulate-efficacy.mjs`);
  - **100%** das suítes de testes de governança verdes (`npm test`) e **0 violações** nas 22 regras de *Clean Code* (`CRAP < 10`).

---

## 3. Requisitos Funcionais & Jornadas Críticas (E2E)
| ID | Funcionalidade / Jornada | Critério de Aceite Resumido (BDD) | Prioridade |
| :--- | :--- | :--- | :---: |
| `RF-01` | Bootstrap & Upgrade Não-Destrutivo Multi-IDE (`<agentDir>/scripts/`) | Dado um repositório *greenfield* ou *brownfield* (Windows/Linux/macOS), quando o usuário executa `init-harness.mjs --upgrade`, então instala/atualiza o motor em `<agentDir>/scripts/` (`.agents/scripts/` ou `.agent/scripts/`), migra automaticamente `scripts/` legado, remove `RETIRED_SKILLS` (`archify`, `archify-pr`, `chrome-extensions`) e preserva `docs/`, `THREAT_MODEL.md` e regras customizadas; FinOps é ativado em modo *opt-in* via `--with-finops`. | P0 |
| `RF-02` | Ciclo Fechado de 6 Etapas, 3 *Tiers* Proporcionais & *Plan-Before-Code Gate* | Dado um pedido de entrega, quando `blast-radius.mjs` classifica o escopo em 3 *tiers* proporcionais reais — (1) **`DOC_OR_CHORE`** (docs/regras apenas → somente `audit-verify`, sem 1º/2º *Goldfish*), (2) **`XS_EXPRESS`** (`≤ 3` arquivos de produção, risco `LOW`, `securitySurfaceTouched: false`, 1 eixo → BDD Gherkin universal obrigatório + TDD + `audit-verify` + 2º *Goldfish*, dispensando 1º *Goldfish* e semáforo de 2 etapas) ou (3) **`FULL_EGM_DAG`** (1º e 2º *Goldfish* + BDD 1:1 + DAG completo) — então `aegis-hook-guard.mjs` bloqueia edição de código-fonte sem `planValidatedAt`, exige `Confidence Gate ≥ 95%`, BDD Gherkin universal em código e aprovação humana antes de `BUILD` e `SHIP`. | P0 |
| `RF-03` | Auditoria *Goldfish* Anti-Teatro, Perfis Abstratos & Paridade Multi-IDE | Dado um plano (`FULL_EGM_DAG`) ou *diff* de código (`XS_EXPRESS` e `FULL_EGM_DAG`) pronto para entrega, quando auditado com perfis abstratos de modelo (`fast`, `default`, `reasoning`) em paridade Antigravity/Claude/Codex/OpenCode, então `review.mjs --verify-goldfish <subagent-id>` verifica o *transcript* real, rejeita modelos leves e grava `goldfishApprovedAt`. | P0 |
| `RF-04` | Esteira de 12 Portões, Auto-Imunização *Mantis*, UI/UX, Diagramas Vivos & Mutação em Worktree | Dado um conjunto de alterações, quando `audit-verify.mjs` executa sem *shell*, então valida lockfile, AST, fronteiras, código morto, tipos, testes, 22 regras *Clean Code* (auto-remediáveis), orçamento `< 22 KB`, `aegis-surface-hash` (monitorando `.agents/scripts/` e `.agent/scripts/` isentos de `SURFACE_IGNORED_DIRS`), vacinas `TM-*`, integridade *in-place* e sensor 0-token de obsolescência de diagramas `<!-- aegis-diagram-sources: ... -->` (`living-docs-check.mjs`), sensor reativo Hallmark UI (`hallmark-ui-sensor.mjs`), anti-*Test Tampering*, segurança `.mcp.json`/Unicode Bidi (`ASI04`) e mutação diferencial isolada em Git worktree reutilizável em `os.tmpdir()` (`aegis-mutation-cache.json`, `mutationRunner` validado contra `CWE-78`). | P0 |
| `RF-05` | Isolamento de Fatias DAG (*Hard Sandbox* SHA-256) | Dado um plano multi-fatia, quando um trabalhador modifica arquivo fora de sua fatia autorizada, então `plan-collision.mjs verify-slice --revert-unauthorized` detecta a divergência SHA-256 e reverte a mutação não autorizada. | P0 |
| `RF-06` | Consolidação *Hub-Skill* (82 em 15 Hubs), UI/UX & Diagramas Vivos | Dado o catálogo de **82 *Agent Skills*** (**8 soberanas** + **74 externas** fixadas por `SHA-40` em `sources.manifest.json`, incluindo `ux-engineering` com `vercel-labs/web-interface-guidelines` + `pbakaus/impeccable` e a micro-skill soberana `architecture-diagrams`), quando o instalador executa (online ou `--offline`), então consolida os **15 hubs canônicos** (-81,7% na superfície de descoberta) com *cache* offline de `~10,8 MB` (-68,4%); em mudanças de frontend, `blast-radius.mjs` injeta automaticamente todas as *skills* de `web-frontend.md` + `ux-engineering`. | P1 |
| `RF-07` | Telemetria FinOps Multi-IDE (*opt-in*) & Simulação Adversarial | Dado um avaliador sem chaves de API, quando executa `node scripts/simulate-efficacy.mjs`, então reproduz 9 ataques determinísticos com scorecard objetivo; em repositórios com `--with-finops`, `finops-ide-adapters.mjs` + `aegis-commit.mjs` registram JSONL e `docs/FINOPS_HISTORY.md` em 1 único commit sem `--amend` (com *fallback* `post-commit` JSONL-only + `compare-roi.mjs --render-report`). | P1 |

---

## 4. Requisitos Não-Funcionais, Portabilidade & Segurança
- **Portabilidade:** Motor unificado em `Node.js >= 20` (ESM nativo) compatível com Windows, Linux e macOS; suporte a 8+ assistentes de IA e 10 linguagens de programação (com 2 analisadores AST Python condicionais) e perfis abstratos de modelo (`fast`, `default`, `reasoning`) em *skills* operacionais e *hooks*.
- **Segurança por Construção:**
  - Imunidade absoluta a injeção de comandos (`CWE-78`): execução de subprocessos (incluindo `mutationRunner` no mutador diferencial) via `execFile`/`execFileSync` com `shell: false` e lista branca de binários.
  - Zero binários opacos de terceiros versionados no repositório; todas as 74 *skills* externas fixadas por *commit* `SHA-40` com *cache* offline compacto embutido (`skills/fallback-cache/`, `~10,8 MB`).
  - Operação 100% offline-safe sem checagens remotas de atualização de terceiros embutidas em *skills* ou *hooks*.
- **Privacidade & Dados:** Nenhum dado de código-fonte, segredo ou telemetria é enviado a servidores do Aegis Harness; todo estado e histórico FinOps permanece estritamente local no repositório do usuário.
