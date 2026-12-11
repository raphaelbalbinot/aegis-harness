---
name: egm-goldfish-review
description: Protocolo EGM (Elephant-Goldfish Model) para Revisão Adversarial conforme os 3 tiers de cerimônia (DOC_OR_CHORE, XS_EXPRESS com Gherkin e 2º Portão Goldfish, FULL_EGM_DAG com 1º e 2º Portões via .agents/scripts/review.mjs, telemetria AST/CRAP e carimbo --verify-goldfish). Use ao finalizar um implementation_plan.md em FULL_EGM_DAG ou ao concluir a implementação de uma entrega antes de reportar ao usuário.
---

# 🐘🐠 Padrão EGM (Elephant-Goldfish Model) — Revisão Adversarial

Separa o agente executor com contexto acumulado (**🐘 Elephant**) do subagente auditor em contexto frio (**🐠 Goldfish**), com suporte Multi-OS (`node .agents/scripts/review.mjs`) e Multi-Host (`Antigravity`, `Claude Code`, `OpenAI Codex CLI`, `OpenCode`, `Cursor`/`Kiro`/`Copilot`).

## 🚦 1. Matriz de 3 Tiers de Cerimônia (`blast-radius.mjs`)

Calcule o tier no pré-voo via `node .agents/scripts/blast-radius.mjs <arquivos> [--new <arqNovo>...] --json` (use `--new` para arquivos planejados que ainda não existem no disco/HEAD; o motor avalia virtualmente com `plannedNewFile: true` e aplica anti-mascaramento case-insensitive):

| Tier (`ceremonyTier`) | Critério | 1º Portão (`PLAN`) | 2º Portão (`REVIEW`) |
| :--- | :--- | :---: | :---: |
| **`DOC_OR_CHORE`** | Apenas docs (`docs/`, `README*`, `.md`) ou chores sem código de produção | Dispensado | Dispensado *(apenas sensores determinísticos)* |
| **`XS_EXPRESS`** | Mudança localizada (`Blast Radius: LOW`, `securitySurfaceTouched: false`) | Dispensado *(Gherkin BDD obrigatório)* | **Obrigatório** (`review.mjs` + `--verify-goldfish`) |
| **`FULL_EGM_DAG`** | Mudança estrutural, multi-arquivo ou com superfície de segurança | **Obrigatório** *(Semáforo `RequestFeedback: false -> true`)* | **Obrigatório** (`review.mjs` + `--verify-goldfish`) |

- **Semáforo (`FULL_EGM_DAG`):** grave o rascunho de `implementation_plan.md` com `RequestFeedback: false`, invoque o 1º Goldfish, consolide a tabela `GF-01..N` + Grafo DAG, e só na edição final ative `RequestFeedback: true` (fiscalizado por `.agents/scripts/aegis-hook-guard.mjs`).

## 🤝 2. Despacho Multi-Host & Tiers Abstratos de Modelo

| Portão | Tier | **Antigravity** | **Claude Code** | **OpenAI Codex CLI / OpenCode** |
| :--- | :---: | :--- | :--- | :--- |
| **1º Portão (`PLAN`)** | `reasoning` *(fallback `default`)* | `invoke_subagent(TypeName: "research", Model: "inherit", Role: "Goldfish Cold Spec Auditor")` | `.claude/agents/goldfish-auditor.md` (`Task`/`Agent`) | `codex exec --sandbox read-only "Audite implementation_plan.md (Portão 1)"` / `@goldfish-auditor` (`OpenCode`) |
| **2º Portão (`REVIEW`)** | `reasoning` *(fallback `default`)* | `invoke_subagent(TypeName: "research", Model: "inherit", Role: "Revisor Tecnico Senior - EGM Goldfish")` lendo `scratch/review_prompt.md` | `.claude/agents/goldfish-auditor.md` lendo `scratch/review_prompt.md` | `codex exec --sandbox read-only "Leia scratch/review_prompt.md e emita APROVADO ou REPROVADO"` / `@goldfish-auditor` |

- O auditor 🐠 Goldfish roda em **`reasoning`** (ou **`default`** quando equivalente) e **NUNCA** em **`fast`**.

## 🛡️ 3. 1º Portão: Cold Spec Review (`FULL_EGM_DAG`)

1. **Preparação:** rode `node .agents/scripts/blast-radius.mjs <arquivos> [--new <arqNovo>...] --json` e `node .agents/scripts/plan-collision.mjs register --issue <ID> --files <csv>`. Redija `implementation_plan.md` com Objetivo, Confidence Gate (`>= 95%`), Trade-off Matrix, cenários BDD Gherkin (`Dado/Quando/Então`) e passo final avaliando o Acervo Documental.
2. **Auditoria Fria nos 4 Eixos (`P1..P4`):** envie ao Goldfish apenas o caminho de `implementation_plan.md`, o JSON do `blast-radius.mjs` e os arquivos-alvo reais no disco:
   - **P1 — Pre-Mortem, Cold Start & Multi-OS:** concorrência, *race conditions*, idempotência, cold start em base existente, throttling serverless, `/tmp`, CWE e compatibilidade Windows/Linux/macOS.
   - **P2 — Navalha de Occam & Orçamento Estrutural:** simplificação máxima e alerta preventivo para arquivos próximos ao teto de Clean Code (`500` linhas / `CRAP < 10`).
   - **P3 — Efeitos Colaterais no Repositório:** impedir lixo fora de `.git/` no `git status`, conflitos com hooks e gargalos de I/O.
   - **P4 — DAG, BDD 1:1 & Acervo Documental:** paralelismo real entre ondas, roteamento coerente (`fast`/`default`/`reasoning`), BDD 1:1 por fatia funcional (happy path + erro/borda + costura real) e atualização do Acervo Documental/Glossário.
3. **Tabela Anti-Inferência (`GF-01..N`):** nunca altere silenciosamente o pedido do usuário; classifique cada achado:
   - `✅ Recomendado` → `Aprovado por padrão (Proceed)` *(alocar 100% nas fatias do DAG)*.
   - `⚠️ Conflita com o pedido` → `Rejeitado salvo ordem em contrário`.
   - `❓ Ambiguidade aberta` → `Requer decisão humana` *(bloqueia Proceed até esclarecimento)*.

## 🔬 4. 2º Portão: Goldfish de Implementação (`XS_EXPRESS` & `FULL_EGM_DAG`)

### Passo 1 — Pré-Requisitos & Extração do Dossiê
```bash
node .agents/scripts/scan-clean-code.mjs --changed --enforce-zero-rules
node .agents/scripts/audit-verify.mjs
node .agents/scripts/review.mjs --issue <ID> --files "<arq1>,<arq2>,..."
# Ou com plano local:
node .agents/scripts/review.mjs --plan <caminho_plano> --files "<arq1>,<arq2>,..."
```
`review.mjs` (sem shell / zero CWE-78) grava `scratch/review_prompt.md` com requisitos BDD, issues abertas, telemetria AST/CRAP pré-injetada e `git diff HEAD --function-context`.

### Passo 2 — Os 4 Eixos Inegociáveis do 2º Portão
1. **Eixo 1 — Rastreabilidade BDD 1:1, Costura Real & Higiene de Testes:** cada cláusula `Então` tem asserção real cobrindo costura efetiva (sem stubs/callbacks no-op), testes 100% offline-safe e cleanup determinístico (`try/finally`/`after`).
2. **Eixo 2 — Zero Spec Drift, Wiring (`0 ORPHAN_PRODUCTION_EXPORT`), Docs & UI Smoke:** exports novos conectados em produção; Tríade (`docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md`) e Glossário atualizados *in-place* quando impactados; dados legados degradam com segurança; mudanças de UI possuem evidência em navegador (`0` erros de console ou E2E).
3. **Eixo 3 — Segurança Defensiva, Runtime & Tipagem:** zero CWE-78 (`execFileSync` sem shell), zero SSRF (`CWE-918`), zero Prototype Pollution (`Object.create(null)`), zero AuthZ/IDOR (`CWE-284`/`CWE-639`), zero segredos/PII em logs, zero promessas sem `await` pós-resposta HTTP, zero estado global mutável, limpeza `finally` de `/tmp` e `??` em vez de `||`.
4. **Eixo 4 — Simulação Mental & Telemetria AST/CRAP:** leitura linha a linha cruzada com `scan-clean-code.mjs` (`CRAP < 10`), caçando bugs lógicos, *race conditions*, DOM/Strict Mode e casos de borda.

### Passo 3 — Carimbo Criptográfico (`--verify-goldfish`) & Resolução
Gerar `scratch/review_prompt.md` não libera commit. Após `APROVADO`, grave `goldfishApprovedAt` de forma síncrona validando o transcript real da sessão Multi-IDE:
```bash
# Antigravity (ou auto-descoberta em claude/codex/opencode se ausente no brainDir):
node .agents/scripts/review.mjs --verify-goldfish <session-id>
# Claude Code / Codex CLI / OpenCode explícito:
node .agents/scripts/review.mjs --verify-goldfish <session-id> --host claude
node .agents/scripts/review.mjs --verify-goldfish <session-id> --host codex
node .agents/scripts/review.mjs --verify-goldfish <session-id> --host opencode
# Fallback externo blindado (Cursor / Kiro / Copilot — FORA de scratch/ + SHA-256 >= 16 hex de scratch/review_prompt.md):
node .agents/scripts/review.mjs --verify-goldfish --verdict-file /tmp/goldfish_verdict.md
```
> **Anti-Autoaprovação (`BDD-08b`):** caminhos dentro de `scratch/` (como `scratch/goldfish_verdict.md`) ou sem o SHA-256 exato de `scratch/review_prompt.md` são **bloqueados**.
Se reprovado:
- **`✅ ACCEPT & FIX via TDD`:** teste falhando (RED) → correção (GREEN) → re-rodar `review.mjs` e re-submeter.
- **`🛡️ CONTEST WITH EVIDENCE`:** se o Goldfish contradizer decisão explícita do usuário/roadmap, apresente a evidência formal sem desfazer o requisito aprovado.

Inclua na entrega final:
```markdown
## 🐠 Relatório Goldfish de Implementação (`review.mjs`)
- **Veredito Final:** `APROVADO`
- **Resumo dos Apontamentos e Resoluções:**
  - `[Categoria]`: Descrição -> `✅ Corrigido via TDD` (ou `🛡️ Contestado — Preservado Pedido do Usuário`).
```
