---
name: egm-goldfish-review
description: Protocolo EGM (Elephant-Goldfish Model) para Revisão Adversarial conforme os 3 tiers de cerimônia (DOC_OR_CHORE, XS_EXPRESS com Gherkin e 2º Portão Goldfish, FULL_EGM_DAG com 1º e 2º Portões via .agents/scripts/review.mjs, telemetria AST/CRAP e carimbo --verify-goldfish). Use ao finalizar um implementation_plan.md em FULL_EGM_DAG ou ao concluir a implementação de uma entrega antes de reportar ao usuário.
---

# 🐘🐠 Padrão EGM (Elephant-Goldfish Model) — Revisão Adversarial

Separa o agente executor com contexto acumulado (**🐘 Elephant**) do subagente auditor em contexto frio (**🐠 Goldfish**), com suporte Multi-OS (`node .agents/scripts/review.mjs`) e aos 4 hosts oficiais Tier 1 (`Antigravity`, `Claude Code`, `OpenAI Codex CLI`, `OpenCode`).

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
| **1º Portão (`PLAN`)** | `reasoning` *(fallback `default`)* | `define_subagent` read-only (`EnableWriteTools: false`, `EnableMCPTools: false`, `EnableSubagentTools: false`) + `invoke_subagent(Model: "inherit", Role: "Goldfish Cold Spec Auditor")` *(passar caminhos explícitos dos alvos)* | `.claude/agents/goldfish-auditor.md` (`Task`/`Agent`) | `codex exec --sandbox read-only "Audite implementation_plan.md (Portão 1)"` / `@goldfish-auditor` (`OpenCode`) |
| **2º Portão (`REVIEW`)** | `reasoning` *(fallback `default`)* | `define_subagent` read-only (`EnableWriteTools: false`, `EnableMCPTools: false`, `EnableSubagentTools: false`) + `invoke_subagent(Model: "inherit", Role: "Revisor Tecnico Senior - EGM Goldfish")` lendo `scratch/review_prompt.md` | `.claude/agents/goldfish-auditor.md` lendo `scratch/review_prompt.md` | `codex exec --sandbox read-only "Leia scratch/review_prompt.md e emita APROVADO ou REPROVADO"` / `@goldfish-auditor` |

- O auditor 🐠 Goldfish roda em **`reasoning`** (ou **`default`** quando equivalente) e **NUNCA** em **`fast`**.

## 🛡️ 3. 1º Portão: Cold Spec Review (`FULL_EGM_DAG`)

1. **Preparação (comando agrupado):** na abertura do `PLAN`, rode `node .agents/scripts/blast-radius.mjs <arquivos> [--new <arqNovo>...] --register --issue <ID> --json` (entrega `exportedSymbols`, `consumerSymbolMap`, `docsUpdateScope` e `recommendedTestCommand` a \$0). Após redigir o rascunho de `implementation_plan.md` (`RequestFeedback: false`, com Objetivo, Confidence Gate `>= 95%`, BDD Gherkin e avaliação seletiva da Tríade Viva), gere o dossiê pré-montado a \$0 com `--prepare-plan-review --plan <caminho_plano>` (`scratch/plan_review_dossier.md`).
2. **Auditoria Fria nos 4 Eixos (`P1..P4`):** envie ao 1º Goldfish apenas `scratch/plan_review_dossier.md` (já empacota plano, resumo do `blast-radius`, consumidores e código-alvo, reduzindo o auditor de 8–14 para ~2–3 chamadas):
   - **P1 — Pre-Mortem, Cold Start & Multi-OS:** concorrência, *race conditions*, idempotência, cold start em base existente, throttling serverless, `/tmp`, CWE e compatibilidade Windows/Linux/macOS.
   - **P2 — Navalha de Occam & Orçamento Estrutural:** simplificação máxima e alerta preventivo para arquivos próximos ao teto de Clean Code (`500` linhas / `CRAP < 10`).
   - **P3 — Efeitos Colaterais no Repositório:** impedir lixo fora de `.git/` no `git status`, conflitos com hooks e gargalos de I/O.
   - **P4 — DAG, BDD 1:1 & Acervo Documental:** paralelismo real entre ondas, roteamento coerente (`fast`/`default`/`reasoning`), BDD 1:1 por fatia funcional (happy path + erro/borda + costura real) e atualização do Acervo Documental/Glossário.
3. **Tabela Anti-Inferência (`GF-01..N`) & Veredito (3 estados):** nunca altere silenciosamente o pedido do usuário; classifique cada achado (`✅ Recomendado` → alocar 100% no DAG; `⚠️ Conflita com o pedido` → rejeitado salvo ordem em contrário; `❓ Ambiguidade aberta` → `Requer decisão humana`, bloqueia Proceed) e emita um dos 3 vereditos:
   - **`APROVADO`** → plano limpo, segue direto.
   - **`APROVADO COM RESSALVAS`** → ajustes locais dentro do escopo/arquivos planejados; incorpore `GF-01..N` no plano e siga (**1 passada, sem re-rodar**).
   - **`REPROVADO ESTRUTURAL`** *(máx. 1 re-auditoria)* → apenas se a correção exigir **novos arquivos fora do `blast-radius`**, **mudança de schema/contrato público**, **nova fronteira de segurança (AuthZ/tenant/CWE)** ou **mudança de escopo pós-decisão humana**; revise o plano e re-rode o 1º Goldfish 1x.

## 🔬 4. 2º Portão: Goldfish de Implementação (`XS_EXPRESS` & `FULL_EGM_DAG`)

### Passo 1 — Pré-Requisitos & Extração do Dossiê (comando agrupado)
```bash
node .agents/scripts/audit-verify.mjs --prepare-review --issue <ID> --files "<arq1>,<arq2>,..."
# Ou com plano local (100% offline):
node .agents/scripts/audit-verify.mjs --prepare-review --plan <caminho_plano> --files "<arq1>,<arq2>,..."
```
`audit-verify.mjs --prepare-review` roda todos os portões determinísticos e, somente quando verde (`auditVerifyPassedAt` gravado), invoca `review.mjs` no mesmo processo gravando `scratch/review_prompt.md` (sem re-executar `scan-clean-code.mjs`).

### Passo 2 — Os 4 Eixos Semânticos do 2º Portão (Zero Retrabalho Determinístico)
Quando `auditVerifyPassedAt` está válido no `HEAD` atual, Clean Code 22 regras/`CRAP < 10`, dead-code/exports órfãos, fronteiras arquiteturais, links 404, `.skip`/`.only`, `.mcp.json`/Unicode Bidi e `aegis-surface-hash` **já foram validados a $0**. Concentre o 2º Goldfish exclusivamente no que AST não captura:
1. **Eixo 1 — Rastreabilidade BDD 1:1, Costura Real & Higiene de Testes:** cada cláusula `Então` tem asserção comportamental real (sem stubs/callbacks no-op), testes 100% offline-safe e cleanup determinístico (`try/finally`/`after`).
2. **Eixo 2 — Zero Spec Drift, Wiring (`0 ORPHAN_PRODUCTION_EXPORT`), Compatibilidade Zumbi, Docs & UI Smoke:** zero compatibilidade zumbi (`novo ?? legado`); Tríade (`docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md`) atualizada *in-place* em nova ou alterada feature/regra/topologia respeitando o Glossário; dados legados degradam com segurança; mudanças de UI possuem evidência real em navegador.
3. **Eixo 3 — Segurança Semântica & Runtime:** zero `CWE-78`, zero SSRF (`CWE-918`), zero Prototype Pollution (`Object.create(null)`), zero AuthZ/IDOR (`CWE-284`/`CWE-639`), zero `CWE-22`, zero segredos/PII em logs, zero promessas sem `await` pós-resposta HTTP, zero estado global mutável, limpeza `finally` de `/tmp` e `??` em vez de `||`.
4. **Eixo 4 — Simulação Mental de Execução:** leitura linha a linha caçando bugs lógicos, *race conditions*, DOM/Strict Mode e casos de borda.

### Passo 3 — Carimbo Criptográfico (`--verify-goldfish`) & Resolução
Gerar `scratch/review_prompt.md` não libera commit. Após `APROVADO`, grave `goldfishApprovedAt` de forma síncrona validando o transcript real da sessão Multi-IDE:
```bash
# Antigravity (ou auto-descoberta em claude/codex/opencode se ausente no brainDir):
node .agents/scripts/review.mjs --verify-goldfish <session-id>
# Claude Code / Codex CLI / OpenCode explícito:
node .agents/scripts/review.mjs --verify-goldfish <session-id> --host claude
node .agents/scripts/review.mjs --verify-goldfish <session-id> --host codex
node .agents/scripts/review.mjs --verify-goldfish <session-id> --host opencode
# Fallback externo blindado (veredito fora de scratch/ + SHA-256 >= 16 hex de scratch/review_prompt.md):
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
