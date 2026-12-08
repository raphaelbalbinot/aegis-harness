# 📜 Constituição do Produto (PRD) — Aegis Harness

> **Status:** Documento Constitucional Ativo (Dogfooding do próprio Aegis Harness v2.1.0)  
> **Escopo:** Define o propósito, público-alvo, requisitos funcionais, critérios de aceite e limites operacionais do **Aegis Engineering Harness**. Nenhuma evolução estrutural do motor deve contradizer os invariantes descritos aqui.

---

## 1. Visão Geral & Propósito do Produto
- **Problema Resolvido:** Agentes autônomos de código baseados em LLMs aceleram entregas iniciais, mas falham em sessões longas e bases em crescimento devido a *Context Rot*, *self-review bias* (autorrevisão na mesma memória), agência excessiva sobre o repositório Git (`git add .`, `--no-verify`, edições fora do escopo) e acúmulo silencioso de dívida técnica e vulnerabilidades. Pacotes passivos de *prompts* (`.cursorrules`, `.md` soltos) não possuem travas físicas.
- **Público-Alvo & Personas:**
  - *Primário:* Engenheiros de software, arquitetos e líderes técnicos que utilizam assistentes/agentes de IA (Antigravity, Claude Code, Codex, Cursor, OpenCode, Kiro, Copilot) em projetos *greenfield* ou *brownfield*.
  - *Secundário:* Equipes corporativas e de segurança (*AppSec/Platform Engineering*) que exigem auditabilidade, operação offline/restrita, FinOps mensurável e independência de fornecedor (*zero lock-in*).
- **Proposta de Valor Central:** Canalizar 100% da potência probabilística dos LLMs para dentro de **trilhos determinísticos nativos de repositório** — constituição enxuta (`< 22 KB`), 15 hubs idempotentes de *skills*, *Hard Sandbox* SHA-256, 12 portões sem *shell*, auto-imunização de segurança (*Mantis*) e duplo auditor a frio (*Goldfish*) — sem servidor externo e sem *lock-in*.

---

## 2. Modelo de Distribuição, Licenciamento & Limites Operacionais
- **Modelo de Distribuição:** *Open-source*, 100% local no repositório Git, instalável em um comando via `npx github:raphaelbalbinot/aegis-harness` ou clone local (`node bin/init-harness.mjs`).
- **Orçamentos e Limites Operacionais (FinOps & Contexto):**
  - Constituição raiz (`AGENTS.md`): `< 6 KB`; conjunto total de regras ativas (`.agents/rules/`): `< 22 KB`.
  - Camada de auditoria determinística (`blast-radius`, `audit-verify`, `scan-clean-code`, `aegis-hook-guard`, simulador adversarial): **0 *tokens* de LLM** (100% execução local).
  - Telemetria FinOps determinística pós-commit via `.git/hooks/post-commit` + `compare-roi.mjs` / `finops-watermark.mjs` (delta por *watermark* em `.git/aegis-finops-pending.json`, rastreamento recursivo pai + subagentes e catálogo aberto multi-provedor/self-hosted em `configs/finops-pricing.json`).
- **Métricas de Sucesso (KPIs):**
  - **0%** de desvios de governança após os portões determinísticos e duplo auditor *Goldfish*;
  - **100%** (9/9) dos cenários adversariais bloqueados no simulador determinístico (`scripts/simulate-efficacy.mjs`);
  - **100%** dos testes de governança verdes (`npm test`) e **0 violações** nas 22 regras de *Clean Code* (`CRAP < 10`).

---

## 3. Requisitos Funcionais & Jornadas Críticas (E2E)
| ID | Funcionalidade / Jornada | Critério de Aceite Resumido (BDD) | Prioridade |
| :--- | :--- | :--- | :---: |
| `RF-01` | Bootstrap & Upgrade Não-Destrutivo Multi-IDE | Dado um repositório *greenfield* ou *brownfield* (Windows/Linux/macOS), quando o usuário executa `init-harness.mjs --upgrade`, então o motor (`scripts/`, `.agents/skills/`, *hooks*) é atualizado preservando `docs/`, `THREAT_MODEL.md` e regras customizadas. | P0 |
| `RF-02` | Ciclo Fechado de 6 Etapas & *Plan-Before-Code Gate* | Dado um pedido de implementação, quando o agente conduz o ciclo (`DEFINE → PLAN → BUILD → VERIFY → REVIEW → SHIP`), então bloqueia fisicamente edição de código-fonte sem `planValidatedAt`, exige `Confidence Gate ≥ 95%`, BDD Gherkin e autorização humana antes de `BUILD` e `SHIP`. | P0 |
| `RF-03` | Duplo Portão *Goldfish* Anti-Teatro & Paridade Multi-IDE | Dado um plano ou *diff* pronto para entrega, quando auditado nos 4 Eixos do 1º Portão (`P1..P4`, incluindo passo final de Acervo Documental) e nos 4 Eixos expandidos do 2º Portão (paridade Antigravity/Claude/OpenCode), então `review.mjs --verify-goldfish <subagent-id>` verifica o *transcript* real, rejeita modelos leves e grava `goldfishApprovedAt`. | P0 |
| `RF-04` | Esteira de 12 Portões, Auto-Imunização *Mantis*, Sensores Anti-Teatro & Tríade Viva | Dado um conjunto de alterações, quando `audit-verify.mjs` executa sem *shell*, então valida lockfile, AST, fronteiras, código morto, tipos, testes, 22 regras *Clean Code* (com erros auto-remediáveis), orçamento `< 22 KB`, `aegis-surface-hash`, vacinas `TM-*`, integridade *in-place* e links do Acervo Documental (*Doc-Gardening* 0-token), anti-*Test Tampering*, segurança `.mcp.json`/Unicode Bidi (`ASI04`) e mutação diferencial transparente em módulos críticos. | P0 |
| `RF-05` | Isolamento de Fatias DAG (*Hard Sandbox* SHA-256) | Dado um plano multi-fatia, quando um trabalhador modifica arquivo fora de sua fatia autorizada, então `plan-collision.mjs verify-slice --revert-unauthorized` detecta a divergência SHA-256 e reverte a mutação não autorizada. | P0 |
| `RF-06` | Consolidação *Hub-Skill* & *Fallback* Offline | Dado o catálogo de 81 *skills* fixadas por `SHA-40` em `sources.manifest.json`, quando o instalador executa (online ou `--offline`), então consolida os 15 hubs canônicos de forma idempotente e sem dependência de rede externa. | P1 |
| `RF-07` | Telemetria FinOps Aberta & Simulação Adversarial | Dado um avaliador sem chaves de API, quando executa `node scripts/simulate-efficacy.mjs`, então reproduz 9 ataques determinísticos com scorecard objetivo; em entregas com LLM, `.git/hooks/post-commit` + `compare-roi.mjs` contabilizam automaticamente o delta de custo multi-provedor/mídia e *cache hit* sem contagem dupla. | P1 |

---

## 4. Requisitos Não-Funcionais, Portabilidade & Segurança
- **Portabilidade:** Motor unificado em `Node.js >= 20` (ESM nativo) compatível com Windows, Linux e macOS; suporte a 8+ assistentes de IA e 10 linguagens de programação (com 2 analisadores AST Python condicionais).
- **Segurança por Construção:**
  - Imunidade absoluta a injeção de comandos (`CWE-78`): execução de subprocessos via `execFile`/`execFileSync` sem interpolação de *shell* e lista branca de binários.
  - Zero binários opacos de terceiros versionados no repositório; todas as *skills* externas fixadas por *commit* `SHA-40` com *cache* offline embutido (`skills/fallback-cache/`).
  - Operação offline-safe: desativação de checagens remotas de atualização de terceiros (ex.: `ARCHIFY_UPDATE_CHECK_DISABLED=1`).
- **Privacidade & Dados:** Nenhum dado de código-fonte, segredo ou telemetria é enviado a servidores do Aegis Harness; todo estado e histórico FinOps permanece estritamente local no repositório do usuário.
