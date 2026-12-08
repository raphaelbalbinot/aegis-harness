---
name: egm-goldfish-review
description: Protocolo oficial do Padrão EGM (Elephant-Goldfish Model) para Revisão Adversarial em Duplo Portão (1º Portão Cold Spec Review na fase PLAN com Pre-Mortem e Navalha de Occam, Express Lane determinística XS_EXPRESS vs. FULL_EGM_DAG, e 2º Portão Goldfish de Implementação na fase REVIEW via node scripts/review.mjs com injeção AST/CRAP e resolução autônoma ACCEPT & FIX vs. CONTEST WITH EVIDENCE). Use ao finalizar qualquer implementation_plan.md ou ao concluir a implementação de uma Issue antes de entregar ao usuário.
---

# 🐘🐠 Padrão EGM (Elephant-Goldfish Model) — Revisão Adversarial em Duplo Portão

Esta skill codifica o protocolo operacional completo da separação cognitiva entre o agente executor que acumula contexto da sessão (**🐘 Elephant**) e o subagente auditor invocado com zero histórico da conversa (**🐠 Goldfish**), com suporte nativo Multi-OS (`node scripts/review.mjs`) e Multi-Host (`Antigravity`, `Claude Code` e `OpenAI Codex CLI`).

---

## 🎯 1. Por que Separar Elephant de Goldfish?

1. **O Viés do 🐘 Elephant (Sessão Principal com Contexto):**
   - Acumula dezenas de turnos de conversa, negociações de escopo e tentativas de código.
   - Sofre naturalmente de *viés de autoconfirmação (self-review bias)*: tende a justificar atalhos e aprovar o próprio plano ou diff.
2. **A Frieza do 🐠 Goldfish (Subagente Somente-Leitura com Zero Contexto):**
   - É invocado recebendo **exclusivamente fatos brutos** (o plano ou o diff real com funções completas, a telemetria AST/CRAP pré-injetada pelo `scan-clean-code.mjs`, o output do `blast-radius`, a Issue oficial do GitHub ou plano local e os arquivos-alvo), sem o histórico do chat.
   - Tem como missão encontrar falhas lógicas, quebras de contrato, violações de Clean Code, vulnerabilidades CWE e omissões de testes BDD.

---

## ⚡ 1.1 Obrigatoriedade Universal dos 2 Portões Goldfish (`goldfishRequired: true`) e Protocolo Semáforo (`RequestFeedback: false -> true`)

- **Obrigatoriedade Universal (Sem Exceção por Risco Baixo — `GF-07`):**
  - Todo `implementation_plan.md` passa **obrigatoriamente** pelo **1º Portão 🐠 Goldfish (`Cold Spec Review`)** na Fase `PLAN` e pelo **2º Portão 🐠 Goldfish (`review.mjs` / `review.ps1`)** na Fase `REVIEW`, independentemente de `riskLevel` ou `ceremonyTier` (`goldfishRequired: true`).
  - O campo `ceremonyTier` (`"XS_EXPRESS"` vs. `"FULL_EGM_DAG"`) calculado por `node scripts/blast-radius.mjs <arquivos> --json` determina apenas se a execução das fatias na Fase `BUILD` ocorre sequencialmente na sessão principal ou via subagentes `slice-executor` em ondas.
- **Protocolo Semáforo em 2 Passos na Fase `PLAN` (Fiscalizado por `scripts/aegis-hook-guard.mjs`):**
  1. **Passo 1 — Rascunho Frio (`RequestFeedback: false`):** O **🐘 Elephant** grava o rascunho de `implementation_plan.md` obrigatoriamente com **`RequestFeedback: false`** (ocultando o botão *Proceed*), dispara o `invoke_subagent` (`Goldfish Cold Spec Auditor`) e **encerra o turno** aguardando o retorno reativo do subagente.
  2. **Passo 2 — Plano Auditado (`RequestFeedback: true`):** Após o retorno do Goldfish, o Elephant insere a tabela `## 🐠 Relatório Cold Spec Review (EGM Goldfish)` (`GF-01..N`) e a seção `## 🕸️ Grafo de Dependências entre Fatias — DAG Execution Plan` e **somente nessa edição final** define **`RequestFeedback: true`** (qualquer tentativa de usar `RequestFeedback: true` sem a tabela `GF-01` é fisicamente negada pelo hook `PreToolUse`).

---

## 🤝 1.2 Matriz de Despacho Multi-Host (`Antigravity` vs. `Claude Code` vs. `OpenAI Codex CLI`)

| Portão / Papel | **Google Antigravity** | **Anthropic Claude Code** | **OpenAI Codex CLI** |
| :--- | :--- | :--- | :--- |
| **1º Portão — Cold Spec Auditor (`PLAN`)** | `invoke_subagent(TypeName: "research", Model: "pro" \| "inherit", Role: "Goldfish Cold Spec Auditor")` *(ver Guarda Antigravity abaixo)* | Subagente nativo `.claude/agents/goldfish-auditor.md` via tool `Task` / `Agent` (`subagent_type: "goldfish-auditor"`) | `codex exec --sandbox read-only "Audite implementation_plan.md conforme egm-goldfish-review (Portão 1)"` |
| **2º Portão — Goldfish de Implementação (`REVIEW`)** | `invoke_subagent(TypeName: "research", Model: "pro" \| "inherit", Role: "Revisor Tecnico Senior - EGM Goldfish")` lendo `scratch/review_prompt.md` *(ver Guarda Antigravity abaixo)* | Subagente `.claude/agents/goldfish-auditor.md` via tool `Task` / `Agent` lendo `scratch/review_prompt.md` | `codex exec --sandbox read-only "Leia scratch/review_prompt.md e emita veredito APROVADO ou REPROVADO nos 4 Eixos"` |

> **Guarda Antigravity (`pro` → Carbon) & Blindagem contra Downgrade:**
> - **No Antigravity:** antes de usar `Model: "pro"` nos Portões 1 e 2, verifique no `transcript.jsonl` (ou sonda de 1 turno `"ok"`) se o alias `"pro"` resolve para **Carbon** (`gemini-4-carbon*`). Se resolver para Carbon, use `Model: "pro"`; se resolver para geração anterior (ex.: `gemini-3.1-pro-*`), use **`Model: "inherit"`** (evitando downgrade silencioso e mantendo o contexto 100% frio).
> - **Em todas as IDEs:** o auditor 🐠 Goldfish **NUNCA** deve rodar em modelo rápido (`flash_lite` / `flash` / `haiku` / `codex-mini`). No **1º Portão**, audite também se: (1) a tabela DAG atribuiu `flash` / `flash_lite` (Tier 1) às fatias `XS`/`S` de `Blast Radius: LOW`, (2) **100% das fatias funcionais** possuem `BDD-IDs` vinculados (`≥ 1` happy path + `≥ 1` borda/erro + costura real), e (3) planos `≥ 2` fatias contêm **`## 🕸️ Grafo de Dependências`** (diagrama Mermaid + colunas `Onda` e `depends_on`) **maximizando o paralelismo** (fatias com whitelists disjuntas sem dependência real DEVEM rodar na mesma Onda em paralelo).

---

## 🛡️ 2. O 1º Portão: Cold Spec Review na Fase `PLAN` (Regra 1.3.7)

### Quando Acionar
Obrigatório em **todo `implementation_plan.md`** (`goldfishRequired: true`, sem exceção por `riskLevel` ou `ceremonyTier` — `GF-06`).

### Passo a Passo de Execução (Fase `PLAN`)
1. **Preparação pelo 🐘 Elephant:**
   - Executar `node scripts/blast-radius.mjs <arquivos> --json` e `node scripts/plan-collision.mjs register --issue <ID> --files <csv>`.
   - Elaborar o `implementation_plan.md` abrindo com o cabeçalho (`Status`, `Issue Oficial`, `Próxima Fatia`) e **`## 💡 Objetivo`** (2–3 frases explicando o propósito e valor da entrega sem jargão técnico), seguido de `## 🎯 Confidence Gate (≥ 95%)`, **Boost Trade-off Matrix (`Opção A vs. Opção B`)**, cenários **BDD Gherkin (`Dado / Quando / Então`)** espelhados 1:1 com a Issue e **passo/fatia final obrigatório avaliando e atualizando o Acervo Documental** (quando houver impacto).
2. **Invocação do 🐠 Goldfish Cold Spec Auditor (4 Eixos Fixos do Portão 1):**
   - Despachar o subagente conforme a **Matriz Multi-Host (Seção 1.2)** passando exclusivamente o caminho absoluto do `implementation_plan.md`, o output do `blast-radius.mjs` e a lista de arquivos-alvo reais no disco, exigindo auditoria nos **4 Eixos do 1º Portão**:
     1. **Eixo P1 — Pre-Mortem, Cold Start & Multi-OS:** concorrência, *race conditions*, idempotência, primeira execução em base já existente (*cold start*), reset/truncamento, CPU throttling serverless, estouro de `/tmp`, injeção CWE e compatibilidade Windows/Linux/macOS.
     2. **Eixo P2 — Navalha de Occam & Orçamento Estrutural:** simplificação radical (menos código, menos estado, menos acoplamento) e verificação preventiva de arquivos-alvo próximos ao teto de Clean Code (`500` linhas / `CRAP < 10`).
     3. **Eixo P3 — Efeitos Colaterais no Repositório & Ambiente:** impedir criação de arquivos fora de `.git/` que sujem `git status` em repos sem `.gitignore`, conflitos com hooks (`pre-commit`/`post-commit`) e gargalos de I/O.
     4. **Eixo P4 — DAG, BDD 1:1 & Acervo Documental Obrigatório:** paralelismo real entre ondas, roteamento Tier 1 (`flash`) em fatias `XS/S`, cobertura BDD 1:1 por fatia e presença obrigatória de passo final avaliando/atualizando o **Acervo Documental** e o Glossário.
3. **Trava Anti-Inferência Silenciosa & Tabela `GF-01..N`:**
   - O **🐘 Elephant NUNCA altera silenciosamente o pedido do usuário** por conta própria.
   - Ele anexa ao `implementation_plan.md` (e resume no chat) a tabela padronizada:

```markdown
## 🐠 Relatório Cold Spec Review (EGM Goldfish)

| ID | Categoria | Achado do 🐠 Goldfish (Zero Contexto) | Análise do 🐘 Elephant (Com Contexto) | Status para Aprovação |
| :--- | :--- | :--- | :--- | :--- |
| **GF-01** | Serverless / Runtime | ... | ✅ Recomendado — ... | Aprovado por padrão (Proceed) |
| **GF-02** | Testes / BDD | ... | ✅ Recomendado — ... | Aprovado por padrão (Proceed) |
| **GF-03** | Escopo / Negócio | ... | ⚠️ Conflita com o pedido — ... | Rejeitado salvo ordem em contrário |
| **GF-04** | Ambiguidade (Negócio / UX / Contrato / Trade-off) | ... | ❓ Ambiguidade aberta — ... | ❓ Requer decisão humana (bloqueia Proceed até `interview-me`) |
```

4. **Regra Default Approve on Proceed:**
   - Quando o usuário aprovar o `implementation_plan.md` sem ressalvas, todas as sugestões recomendadas (`✅ Recomendado`) consideram-se automaticamente aprovadas, devendo ser alocadas nas fatias do Grafo DAG (`dag-slice-orchestrator`) e implementadas via TDD.

---

## 🔬 3. O 2º Portão: Goldfish de Implementação na Fase `REVIEW` (Regra 1.18)

### Pré-Requisito Obrigatório Antes do `review.mjs`
1. Executar a auditoria incremental das 22 regras de Clean Code:
   - `node scripts/scan-clean-code.mjs --changed` (ou `node .agents/skills/clean-code-audit/scripts/scan-clean-code.mjs --changed`)
2. Corrigir imediatamente os desvios (`🟢 Quick Wins` e `🟡 Refatorações Locais`) e rodar a esteira determinística (`node scripts/audit-verify.mjs`).

### Extração do Dossiê Cirúrgico Multi-OS (`node scripts/review.mjs`)
Executar em qualquer sistema operacional (Windows, Linux, macOS ou CI) passando `--issue` ou `--plan` e a lista restrita `--files` do plano:
```bash
# Modo 1 — Vinculado a uma Issue do GitHub:
node scripts/review.mjs --issue <ID> --files "<arq1>,<arq2>,..."

# Modo 2 — Vinculado a um implementation_plan.md local (projetos sem GitHub Issues):
node scripts/review.mjs --plan <caminho_plano> --files "<arq1>,<arq2>,..."
```
*(No Windows, `powershell -File .\scripts\review.ps1 -Issue <ID> -Files "<arq1>,<arq2>,..."` delega automaticamente para `review.mjs` via `Join-Path $PSScriptRoot "review.mjs"`).*

O motor `review.mjs` extrai de forma 100% blindada contra Command Injection (`CWE-78` via `execFileSync` sem shell):
- Os requisitos e cláusulas BDD Gherkin da Issue (`gh issue view`) ou do plano local (`--plan`);
- A lista de até 30 issues abertas (`gh issue list --state open`) quando disponível, para blindagem contra alucinação de escopo;
- A **telemetria determinística AST/CRAP pré-injetada** do `scan-clean-code.mjs` sobre os arquivos alterados (eliminando o ponto cego semântico de mesma família de modelo);
- O `git diff HEAD --function-context` restrito aos arquivos da entrega, gravando `scratch/review_prompt.md` e adicionalmente `scratch/review_prompt_issue_<ID>.md` (modo `--issue`) ou `scratch/review_prompt_plan.md` (modo `--plan`).

### Invocação do Subagente Revisor, Os 4 Eixos Inegociáveis & Verificação Criptográfica (`--verify-goldfish`)
Despachar o auditor **🐠 Goldfish** conforme a **Matriz Multi-Host (Seção 1.2)** instruindo avaliação estrita nos 4 Eixos:
1. **Eixo 1 — Rastreabilidade BDD 1:1, Costura Real, Anti-Stub & Higiene de Testes:** Cada cláusula `Então` possui asserção real nos testes do Diff? Rejeitar testes apenas em funções puras sem costura real (componente/container ↔ serviço/API), stubs locais, callbacks no-op (`() => {}`), props opcionais omitidas ou dados descartados. Exigir testes **100% offline-safe** (zero rede externa), **cleanup determinístico** (`try/finally` / `after`) de temporários/env vars e sem I/O redundante pesado que ameace timeout.
2. **Eixo 2 — Zero Spec Drift, Wiring (`0 ORPHAN_PRODUCTION_EXPORT`), Acervo Documental, Glossário & Estado Legado:** Todo novo símbolo exportado no diff está conectado em produção (zero alertas `ORPHAN_PRODUCTION_EXPORT`)? A Tríade Viva (`docs/{PRD,ARCHITECTURE,DIRETRIZES_DOMINIO}.md`) e o **Acervo Documental** foram atualizados **in-place** quando impactados (sem apêndice cronológico/"tripona"), respeitando o **Glossário** (zero termos banidos)? Arquivos/registros legados sem campos novos degradam com segurança? Se tocou UI (`*.tsx`, `*.jsx`, `*.html`, `*.css`), exigir evidência real em navegador (`chrome-devtools-mcp` com `0` erros de console ou E2E real).
3. **Eixo 3 — Segurança Defensiva, Runtime & Tipagem:** Zero Command Injection (`CWE-78` — `execFileSync` sem shell), zero SSRF (`CWE-918` — validar HTTPS e bloquear IPs privados/loopback em URLs configuráveis), zero **Prototype Pollution / desserialização insegura** (`Object.create(null)`, rejeitar `__proto__`/`constructor`/`prototype`), zero falha de **AuthZ / IDOR** (`CWE-284`/`CWE-639`), zero vazamento de segredos/PII em logs, zero promessas sem `await` pós-resposta HTTP, zero estado mutável global, limpeza `finally` de `/tmp` e uso estrito de `??` sobre `||`.
4. **Eixo 4 — Simulação de Execução Mental & Telemetria AST/CRAP:** Simulação linha a linha das funções completas do Diff cruzada com o relatório pré-injetado do `scan-clean-code.mjs` ($\text{CRAP}(m) < 10$), buscando bugs lógicos, *race conditions*, ciclo de vida DOM / React Strict Mode ou crashes em casos de borda.

#### Carimbo Obrigatório Pós-Aprovação (`goldfishApprovedAt` — Anti-Teatro)
Gerar `scratch/review_prompt.md` **NÃO** libera mais o `git commit`. Após o subagente frio responder `APROVADO`, valide o veredito para gravar `goldfishApprovedAt`:
```bash
# Google Antigravity (verifica o transcript real do subagente frio):
node scripts/review.mjs --verify-goldfish <subagent-conversation-id>
# Claude Code / Codex CLI (arquivo de veredito gerado após review_prompt.md):
node scripts/review.mjs --verify-goldfish --verdict-file scratch/goldfish_verdict.md
```

### Loop Autônomo de Resolução (Compatível com `/goal`)
Caso o Goldfish aponte problemas antes de emitir `APROVADO`, o **🐘 Elephant** classifica e age imediatamente:
- **`✅ ACCEPT & FIX via TDD` (Defeito Técnico Real):** Se for falha de teste BDD, tipagem, Clean Code, Serverless ou bug de borda, o Elephant escreve o teste falhando (🔴 RED), corrige o código (🟢 GREEN), roda `node scripts/review.mjs` novamente e re-submete ao Goldfish.
- **`🛡️ CONTEST WITH EVIDENCE` (Proteção do Pedido do Usuário):** Se o Goldfish (sem contexto) cobrar algo que contradiz uma decisão explícita do usuário ou de outra issue do roadmap, o Elephant **nunca desfaz o pedido do usuário**: na re-submissão, apresenta a evidência formal do requisito aprovado para que o Goldfish valide os demais eixos e emita **`APROVADO`**.

### Tabela Obrigatória no Relatório Final de Entrega
Ao obter **`APROVADO`**, incluir na resposta final ao usuário:

```markdown
## 🐠 Relatório Goldfish de Implementação (`review.mjs`)
- **Veredito Final:** `APROVADO`
- **Resumo dos Apontamentos e Resoluções:**
  - `[Categoria]`: Descrição -> `✅ Corrigido via TDD` (ou `🛡️ Contestado — Preservado Pedido do Usuário`).
```

---

## 🏗️ 4. Auditoria Estrutural Global Multi-OS (`node scripts/audit-repo.mjs`)

- O comando `node scripts/audit-repo.mjs` (ou wrapper Windows `powershell -File .\scripts\audit-repo.ps1`) realiza um *health check* arquitetural do repositório inteiro e gera o dossiê `scratch/audit_prompt.md`.
- **Regra Inegociável de Rastreabilidade:** Problemas estruturais encontrados pelo `audit-repo.mjs` **NUNCA devem ser alterados diretamente no código sem rastreabilidade** — o agente deve apresentar o diagnóstico ao usuário e propor a abertura de **novas Issues atômicas no GitHub (`gh issue create`)**, separadas pelos 5 Eixos (Regra 1.11) e com cenários BDD Gherkin (Regra 1.3).
