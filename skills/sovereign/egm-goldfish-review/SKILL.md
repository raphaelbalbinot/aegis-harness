---
name: egm-goldfish-review
description: Protocolo EGM (Elephant-Goldfish Model) com molde estático Zero-Contexto aegis-goldfish conforme os 3 tiers de cerimônia (DOC_OR_CHORE, XS_EXPRESS com Gherkin e 2º Portão Goldfish, FULL_EGM_DAG com 1º e 2º Portões via .agents/scripts/audit-verify.mjs --prepare-review e aegis-commit.mjs --verify-goldfish). Use ao finalizar um implementation_plan.md em FULL_EGM_DAG ou ao concluir a implementação antes de reportar ao usuário.
---

# 🐘🐠 Padrão EGM (Elephant-Goldfish Model) — Molde Estático `aegis-goldfish`

Separa o agente arquiteto/executor (**🐘 Elephant** / **`aegis-builder`**) do subagente auditor estático em **Zero-Contexto estrito** (**🐠 `aegis-goldfish`**), com suporte Multi-OS e aos 4 hosts oficiais Tier 1 (`Antigravity`, `Claude Code`, `OpenAI Codex CLI`, `OpenCode`).

## 🚦 1. Matriz de 3 Tiers de Cerimônia (`blast-radius.mjs`)

Calcule o tier no pré-voo via `node .agents/scripts/blast-radius.mjs <arquivos> [--new <arqNovo>...] --register --issue <ID> --skeleton --compact --json` (`--new` avalia virtualmente com `plannedNewFile: true` e anti-mascaramento case-insensitive):

| Tier (`ceremonyTier`) | Critério | 1º Portão (`PLAN`) | 2º Portão (`REVIEW`) |
| :--- | :--- | :---: | :---: |
| **`DOC_OR_CHORE`** | Apenas docs (`docs/`, `README*`, `.md`) ou chores inertes sem código executável/manifestos | Dispensado | Dispensado *(apenas `audit-verify.mjs` + `aegis-commit.mjs`)* |
| **`XS_EXPRESS`** | Mudança localizada (`Blast Radius: LOW`, `securitySurfaceTouched: false`) | Dispensado *(Gherkin BDD obrigatório)* | **Obrigatório** (`audit-verify.mjs --prepare-review` + `aegis-goldfish` + `--verify-goldfish`) |
| **`FULL_EGM_DAG`** | Mudança estrutural, multi-arquivo ou com superfície de segurança | **Obrigatório** *(Semáforo `RequestFeedback: false -> true`)* | **Obrigatório** (`audit-verify.mjs --prepare-review` + `aegis-goldfish` + `--verify-goldfish`) |

- **Semáforo (`FULL_EGM_DAG`):** grave o rascunho de `implementation_plan.md` com `RequestFeedback: false`, gere `scratch/plan_review_dossier.md`, invoque `aegis-goldfish` (`PORTÃO: 1`), consolide `GF-01..N` + Grafo DAG, e só na edição final ative `RequestFeedback: true` (fiscalizado por `.agents/scripts/aegis-hook-guard.mjs`).

## 🤝 2. Molde Estático `aegis-goldfish` (Zero-Contexto Estrito) & Despacho Multi-Host

No Antigravity, registre **1 única vez na sessão** via `define_subagent` o molde `Name: "aegis-goldfish"`:
- **Permissões Read-Only Puras:** `EnableWriteTools: false`, `EnableSubagentTools: false`, `EnableMCPTools: false`, `Model: "inherit"`.
- **Guarda Antigravity (`Gemini 3.1` bug):** enquanto `Model: "pro"` resolver para `gemini-3.1*` (`detectAntigravityModel31Bug`), é **estritamente proibido** usar `Model: "pro"` — o `aegis-goldfish` DEVE rodar em `Model: "inherit"` (e **NUNCA** em `fast`/`flash`).
- **Isolamento Frio Inviolável (Proibido `send_message`):** chame **sempre via `invoke_subagent(TypeName: "aegis-goldfish", Model: "inherit", ...)`**. É **estritamente proibido** reutilizar uma instância anterior via `send_message` (preserva zero-contexto absoluto em cada auditoria).
- **`SystemPrompt` Estático + Contenção de I/O:** o `SystemPrompt` contém os **4 pilares semânticos** dos Portões 1 e 2, todos os vereditos oficiais e trava explícita proibindo reler arquivos do workspace cujo código ou diff já esteja empacotado no dossiê (exceto nota explícita de `[TRUNCADO]`). No `Prompt` de invocação passe apenas `PORTÃO: 1 | 2`, o caminho do dossiê e o `SHA-256` (no Portão 2).

| Portão | Tier | **Antigravity** | **Claude Code** | **OpenAI Codex CLI / OpenCode** |
| :--- | :---: | :--- | :--- | :--- |
| **1º Portão (`PLAN`)** | `reasoning` *(fallback `default`)* | `define_subagent("aegis-goldfish")` 1x + `invoke_subagent(TypeName: "aegis-goldfish", Model: "inherit")` com `PORTÃO: 1` + `scratch/plan_review_dossier.md` *(proibido `send_message`)* | `.claude/agents/goldfish-auditor.md` (`Task`/`Agent` novo, zero resume) | `codex exec --sandbox read-only "PORTÃO: 1 — Audite scratch/plan_review_dossier.md"` / `@goldfish-auditor` (`OpenCode`) |
| **2º Portão (`REVIEW`)** | `reasoning` *(fallback `default`)* | `invoke_subagent(TypeName: "aegis-goldfish", Model: "inherit")` com `PORTÃO: 2` + `scratch/review_prompt.md` + `SHA-256` *(proibido `send_message`)* | `.claude/agents/goldfish-auditor.md` novo lendo `scratch/review_prompt.md` | `codex exec --sandbox read-only "PORTÃO: 2 — Leia scratch/review_prompt.md e emita VEREDITO: APROVADO ou VEREDITO: REPROVADO + SHA-256"` / `@goldfish-auditor` |

## 🛡️ 3. 1º Portão: Cold Spec Review (`FULL_EGM_DAG` — 3 Vereditos Oficiais)

1. **Dossiê Pré-Montado ($0):** após redigir o rascunho de `implementation_plan.md` (`RequestFeedback: false`), gere `scratch/plan_review_dossier.md` com `node .agents/scripts/blast-radius.mjs <arquivos> [--new <arqNovo>...] --register --issue <ID> --prepare-plan-review --plan <caminho_plano> --compact --json` (inclui Prefixo Estático `<!-- aegis:static-prefix-end -->`, `docsUpdateScope`, `requiredProjectRules`, `projectCustomSkills` e código-alvo).
2. **Os 4 Pilares Semânticos (`P1..P4`):**
   - **P1 — Pre-Mortem, Cold Start & Multi-OS:** concorrência, *race conditions*, idempotência, cold start em base existente, throttling serverless, `/tmp`, CWE e compatibilidade Windows/Linux/macOS.
   - **P2 — Navalha de Occam & Orçamento Estrutural:** simplificação máxima e alerta preventivo para arquivos próximos ao teto de Clean Code (`500` linhas / `CRAP < 10`) e orçamento constitucional (`< 6 KB` / `< 22 KB` / `<= 8 KB`).
   - **P3 — Efeitos Colaterais no Repositório:** impedir lixo fora de `.git/` no `git status`, conflitos com hooks e gargalos de I/O.
   - **P4 — DAG, BDD 1:1 & Acervo Documental:** paralelismo real entre ondas, roteamento coerente (`fast`/`default`/`reasoning`), BDD 1:1 por fatia funcional (happy path + erro/borda + costura real) e atualização do Acervo Documental/Glossário.
3. **Tabela Anti-Inferência (`GF-01..N`) & 3 Estados de Veredito:** classifique cada item como `🔧 Correção determinística` (`✅ Recomendado` → alocar 100% no DAG), `⚠️ Conflita com o pedido` (rejeitado salvo ordem expressa) ou `❓ Ambiguidade aberta / Requer decisão humana` (bloqueia `RequestFeedback: true` até consulta ao humano), encerrando com um dos 3 estados:
   - **`VEREDITO: APROVADO`** → plano limpo, segue direto.
   - **`VEREDITO: APROVADO COM RESSALVAS`** → ajustes locais determinísticos dentro do escopo/arquivos planejados; incorpore `GF-01..N` no plano e siga (**1 passada, sem re-rodar o 1º Goldfish**).
   - **`VEREDITO: REPROVADO ESTRUTURAL`** *(máx. 1 re-auditoria via novo `invoke_subagent`)* → apenas se exigir **novos arquivos fora do `blast-radius`**, **mudança de schema/contrato público**, **nova fronteira de segurança (AuthZ/tenant/CWE)** ou **mudança de escopo pós-decisão humana**.

## 🔬 4. 2º Portão: Goldfish de Implementação (`XS_EXPRESS` & `FULL_EGM_DAG`)

### Passo 1 — Encerramento Unificado do `BUILD` & Extração Fail-Fast
Ao concluir o `BUILD` (sem rodar `npm test` ou `scan-clean-code.mjs` avulsos redundantes imediatamente antes), execute direto:
```bash
node .agents/scripts/audit-verify.mjs --prepare-review --issue <ID> --files "<arq1>,<arq2>,..."
# Ou com plano local (100% offline):
node .agents/scripts/audit-verify.mjs --prepare-review --plan <caminho_plano> --files "<arq1>,<arq2>,..."
```
`audit-verify.mjs --prepare-review` roda em ondas *fail-fast* e, somente quando verde (`auditVerifyPassedAt` gravado), gera `scratch/review_prompt.md` enxuto no mesmo processo.

### Passo 2 — Os 4 Pilares Semânticos do 2º Portão & Higiene de Veredito
Com `auditVerifyPassedAt` válido no `HEAD`, não repita lint/AST/$0 nem releia arquivos cujo diff já consta no dossiê. Audite exclusivamente:
1. **Eixo 1 — Rastreabilidade BDD 1:1, Costura Real & Higiene de Testes:** cada cláusula `Então` tem asserção comportamental real (sem stubs/callbacks no-op), testes **offline-safe** e **cleanup** determinístico (`try/finally`/`after`).
2. **Eixo 2 — Zero Spec Drift, Wiring (`0 ORPHAN_PRODUCTION_EXPORT`), Compatibilidade Zumbi, Docs & UI Smoke:** zero compatibilidade zumbi (`novo ?? legado`); Tríade (`docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md`) atualizada *in-place* em nova ou alterada feature/regra/topologia respeitando o **Glossário**; estado legado degrada com segurança; mudanças de UI possuem evidência real (`UI Smoke` no navegador).
3. **Eixo 3 — Segurança Semântica & Runtime:** zero `CWE-78`, zero SSRF (`CWE-918`), zero **Prototype Pollution** (`Object.create(null)`), zero AuthZ/IDOR (`CWE-284`/`CWE-639`), zero `CWE-22`, zero segredos/PII em logs, zero fire-and-forget pós-resposta HTTP, limpeza `finally` de `/tmp` e `??` em vez de `||`.
4. **Eixo 4 — Simulação Mental de Execução (`CRAP < 10`):** leitura linha a linha caçando bugs lógicos, *race conditions*, DOM/Strict Mode e casos de borda.

- **Estados do Portão 2 + `SHA-256` Literal:** o `aegis-goldfish` emite `SHA-256: <64-hex>` literal de `scratch/review_prompt.md` e encerra com **`VEREDITO: APROVADO`** ou **`VEREDITO: REPROVADO`**. **Regra Anti-Falso-Negativo:** dentro de um parecer `VEREDITO: APROVADO`, o auditor **jamais** deve escrever a palavra `REPROVADO` (nem como negação/exemplo), pois `hasCleanApprovedVerdict` bloqueia textos ambíguos.

### Passo 3 — Commit em 1 Passo com `--verify-goldfish` (ou Verificação Avulsa)
```bash
# Commit em 1 passo (Passo 0 síncrono --verify-goldfish + staging + FinOps + release + sensor 80K):
node .agents/scripts/aegis-commit.mjs --verify-goldfish <session-id> -m "<type>(<scope>): <desc> (Closes #<ID>)" --issue <ID> -- <arqs>
# Ou carimbo prévio avulso Multi-IDE / fallback externo fora de scratch/ com SHA-256 >= 16 hex:
node .agents/scripts/review.mjs --verify-goldfish <session-id> [--host claude|codex|opencode]
node .agents/scripts/review.mjs --verify-goldfish --verdict-file /tmp/goldfish_verdict.md
```
> **Anti-Autoaprovação (`BDD-08b`):** caminhos dentro de `scratch/` ou sem o `SHA-256` de `scratch/review_prompt.md` são **bloqueados**. Se reprovado: **`✅ ACCEPT & FIX via TDD`** (RED → GREEN → novo `audit-verify --prepare-review` → novo `invoke_subagent("aegis-goldfish")`; se foi no `builderFlash`, escale para `builderInherit`) ou **`🛡️ CONTEST WITH EVIDENCE`**.
