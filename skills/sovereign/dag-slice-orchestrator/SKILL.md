---
name: dag-slice-orchestrator
description: Protocolo soberano de Orquestração Híbrida (Elefante PLAN + Dual-Slot aegis-builder até 80K + aegis-goldfish estático) e Grafo DAG por Ondas com 3 tiers de cerimônia (DOC_OR_CHORE, XS_EXPRESS, FULL_EGM_DAG), Single-Execution Gate Protocol, Hard Sandbox SHA-256 (.agents/scripts/plan-collision.mjs), 5 Travas Anti-Drift, Dead-End Handoff e tiers abstratos de modelo (fast, default, reasoning). Use ao montar o Grafo DAG em implementation_plan.md e ao executar BUILD/VERIFY/SHIP.
---

# 🕸️ Orquestração Híbrida & Grafo DAG (`dag-slice-orchestrator`)

Codifica a **Topologia de Orquestração Híbrida (`Elefante PLAN` + Dual-Slot `aegis-builder` até `80K` + `aegis-goldfish` estático)** e **DAG Wave Execution** com **`Single-Execution Gate Protocol`** (eliminando releitura redundante e re-execução de portões).

## 🐘 1. Topologia Híbrida: Elefante (`PLAN`), `Inline` vs Dual-Slot `aegis-builder` (`80K`)

Opera de forma idêntica para **1 issue avulsa** (respeitando autorização de `BUILD` e `commit` das Regras 1.1/1.2) ou **fila de épico de 15+ issues**:

1. **Elefante (Sessão Principal = Arquiteto & Interface):**
   - Conduz diálogo com o usuário (`interview-me` se `< 95%`, aprovações, confirmação `--hotfix`), roda `node .agents/scripts/blast-radius.mjs <arquivos> [--new <arqNovo>...] [--register --issue <ID>] --skeleton --compact --json` 1x no `PLAN`, redige `implementation_plan.md`, aciona o **1º Goldfish** (`FULL_EGM_DAG`), incorpora `GF-01..N` (pausando em `❓ Ambiguidade aberta / Requer decisão humana`), espelha o plano na Issue e despacha `BUILD + VERIFY + 2º Goldfish + SHIP`.
2. **Roteamento `Inline` vs `aegis-builder` (OBRIGATÓRIO):**
   - **Inline no Elefante:** **somente** quando `DOC_OR_CHORE` ou `Hotfix Auditado` for pontual/autossuficiente (`<= 2` arquivos, sem varredura ampla de código-fonte) **E** ainda não houver `aegis-builder` quente aberto na sessão.
   - **Delega OBRIGATORIAMENTE ao `aegis-builder`:** todo `XS_EXPRESS` e `FULL_EGM_DAG` (**proibido** o Elefante editar `src/`/`tests/` inline — o `aegis-builder` executa `BUILD → audit-verify --prepare-review → 2º Goldfish → aegis-commit` e devolve apenas o resumo de 5 linhas); qualquer `DOC_OR_CHORE` que exija leitura extensiva da base (`> 2` arquivos consultados); ou sempre que já houver `aegis-builder` quente (`< 80K`) aberto.
3. **Molde `aegis-builder` (`define_subagent` 1x na sessão no Antigravity):**
   - `EnableWriteTools: true`, `EnableSubagentTools: true`, `EnableMCPTools: false` (variante `aegis-builder-mcp` com `EnableMCPTools: true` sob demanda quando exigir MCP/UI Smoke).
   - `SystemPrompt` enxuto contendo as Invariantes Universais + o índice vivo gerado por `node .agents/scripts/blast-radius.mjs --hub-index` (`~2,1k` tokens com descrições dos 15 Hubs + `projectCustomSkills` + `requiredProjectRules`), preservando 100% do **Progressive Disclosure dos 15 Hubs** sem herdar ~60 plugins/skills globais irrelevantes da IDE (`-41%` de peso base).
4. **Dual-Slot Quente por Modelo (`flash` até `100K` + `inherit` até `80K`) (`harness.config.json` → `orchestration`):**
   - Configuração canônica: `"orchestration": { "contextLimitTokens": 80000, "flashContextLimitTokens": 100000, "subagentModelStrategy": "tiered" }` (`"tiered" | "inherit"`).
   - **`builderFlash` (`Model: "flash"`, quando `"tiered"`, teto `flashContextLimitTokens: 100000`):** recebe `DOC_OR_CHORE` extensivo, `XS_EXPRESS` e `FULL_EGM_DAG` com `riskLevel: LOW | MEDIUM` e `securitySurfaceTouched: false`. Em `XS_EXPRESS`/`FULL_EGM_DAG`, o `builderFlash` encerra no `audit-verify.mjs --prepare-review` e devolve ao **Elefante**, que invoca o **2º Goldfish** (`Model: "inherit"`, evitando herdar `flash`/`helium`) e conclui o `aegis-commit.mjs`.
   - **`builderInherit` (`Model: "inherit"`, teto `contextLimitTokens: 80000`):** recebe `riskLevel: HIGH`, `securitySurfaceTouched: true`, estratégia `"inherit"`, ou escalada imediata se o `builderFlash` receber `REPROVADO` no 2º Goldfish ou falhar 2x seguidas no `audit-verify`.
   - **Guarda Antigravity (`Gemini 3.1` bug):** no Antigravity, enquanto `Model: "pro"` resolver para `gemini-3.1*` (ver `detectAntigravityModel31Bug`), é **estritamente proibido** elevar subagentes para `Model: "pro"` — `builderInherit` e `aegis-goldfish` DEVEM usar `Model: "inherit"`.
   - **Reuso Quente & Sincronia (`changedSinceLastRun`):** ambos os slots (`builderFlash` e `builderInherit`) permanecem vivos em paralelo (custo zero enquanto ociosos) e são reutilizados entre issues via `send_message` até `aegis-commit.mjs` sinalizar `rotateSessionRecommended: true` (`contextTokens >= 100000` em `builderFlash` ou `>= 80000` em `builderInherit`). O Elefante registra o `headSha` visto por cada slot; ao reutilizar um slot quando `HEAD` avançou por outro slot/inline, envia `changedSinceLastRun` (`git diff --name-only <lastShaSlot>..HEAD`) para que o builder releia apenas esses arquivos se tocados (nunca relendo arquivos inalterados já abertos na sessão).
   - **Fallback Multi-IDE:** onde `define_subagent` não existir, reutilize `invoke_subagent("self")` / `.claude/agents/slice-executor.md` quente até `80K` ou sessão única com `/compact` na fronteira de commit.

## 🚦 2. 3 Tiers de Cerimônia & Ondas DAG Intra-Issue

1. **`DOC_OR_CHORE`:** docs/chores sem código executável/manifestos → Inline se `<= 2` arqs sem builder quente, ou `builderFlash` se extensivo/quente; encerra com `audit-verify.mjs` + `aegis-commit.mjs` (sem Goldfish).
2. **`XS_EXPRESS`:** mudança pequena e localizada (`Blast Radius: LOW`, `securitySurfaceTouched: false`) → Gherkin BDD + `builderFlash` + `audit-verify.mjs --prepare-review` + **2º Goldfish** (`aegis-goldfish`) + `aegis-commit.mjs --verify-goldfish <id>`.
3. **`FULL_EGM_DAG`:** **1º e 2º Portões Goldfish obrigatórios** + BDD 1:1 + Grafo DAG:
   - **Execução Direta no Slot `aegis-builder` (`0` workers filhos):** quando coeso na mesma stack/camada (`< 10` arquivos de produção e `<= ~1.000` linhas).
   - **Ondas DAG Paralelas (`slice-executor`):** quando `>= 10` arquivos de produção (ou `> ~1.000` linhas), cruzamento de fronteira de runtime/camada (Backend ∥ Frontend ∥ Infra) ou necessidade explícita de isolamento máximo por módulo.

### Coesão (`Anti-Micro-Fatia` / `Anti-Monolito`) & Sequenciamento Pós-1º Goldfish
- **Fronteira de Teste:** se `A` não passa nos testes sem `B`, ambos ficam na **mesma fatia**. Piso mínimo: não isole edições triviais (`< 30` linhas sem segurança); divida ao exceder `3–5` arquivos de produção, cruzar camada ou isolar `securitySurfaceTouched: true`.
- Feche `## 🕸️ Grafo de Dependências entre Fatias (DAG Execution Plan)` **estritamente APÓS o 1º Portão Goldfish (`FULL_EGM_DAG`)** com **100% dos `GF-01..N` aprovados** alocados em whitelists disjuntas:

```markdown
| Fatia | Onda | `depends_on` | `BDD-IDs` | `GF-IDs` | `Model Tier` | `Allowed Files Whitelist` | `Micro-Gate` |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| **Fatia 1** | `Onda 1` | `[]` | `BDD-01, BDD-02` | `GF-01` | `fast` | `docs/ARCHITECTURE.md`, `src/contracts.ts`, `tests/contracts.test.ts` | `node --test tests/contracts.test.ts` |
| **Fatia 2** | `Onda 2` | `[Fatia 1]` | `BDD-03, BDD-04` | `GF-02` | `default` | `src/service.ts`, `tests/service.test.ts` | `node --test tests/service.test.ts` |
```

## 🧠 3. Tiers Abstratos de Modelo & `Retry Escalation`

| Tier | **Antigravity** | **Claude Code** | **OpenAI Codex CLI** | Uso Permitido |
| :--- | :---: | :---: | :---: | :--- |
| **`fast`** | `Model: "flash"` | `model: haiku` | `codex exec -m codex-mini --full-auto` | `builderFlash` (teto `flashContextLimitTokens: 100000`: `DOC_OR_CHORE` extensivo, `XS_EXPRESS`, `FULL_EGM_DAG` `LOW`/`MEDIUM` com `securitySurfaceTouched: false`) e qualquer fatia coesa com whitelist disjunta, contrato definido e BDD/`GF-01..N` fechados (`riskLevel: LOW \| MEDIUM`, `securitySurfaceTouched: false`). **Proibido** em `securitySurfaceTouched: true` ou `HIGH`. |
| **`default`** | `Model: "inherit"` | `model: sonnet` | `codex exec -m codex-default --full-auto` | Lógica de domínio multi-módulo com alto acoplamento, APIs/banco/storage complexos, ou escalada pós-falha de `fast`. |
| **`reasoning`** | `Model: "inherit"` *(proibido `"pro"` enquanto resolver para `gemini-3.1*`)* | `model: opus` | `codex exec -m o3-pro --full-auto` | `builderInherit` (teto `contextLimitTokens: 80000`: `HIGH`, `securitySurfaceTouched: true`, escalada), `aegis-goldfish` (1º/2º Portões — proibido em `flash`/`helium`/`haiku`/`mini`/`nano`/`lite`), algoritmos críticos, concorrência e segurança/CWE. |

- **Retry Escalation:** **`fast` → `default`/`inherit` na 1ª reprovação do 2º Goldfish ou após 2 falhas consecutivas no `audit-verify`**; em fatias intra-onda, `fast` → `default` na 1ª falha e `default` → `reasoning` na 2ª falha consecutiva.

## 🔒 4. As 5 Travas Anti-Drift + Encerramento Unificado (`Single-Execution Gate`)

1. **Trava 1 — Confinamento de Leitura e Execução (`Single-Execution Gate`):** nunca releia arquivos inalterados já abertos na sessão (salvo `changedSinceLastRun`). Na fatia `slice-executor`, restrinja leitura à Fatia `N`, seus `GF-IDs` e `Allowed Files Whitelist` (proibido rodar `blast-radius`, `audit-verify`, `review.mjs`, `npm test` global, `dogfood:skills` ou `git commit`); rode apenas o `Micro-Gate` unitário (`--compact-fail`).
2. **Trava 2 — Conjuntos Disjuntos (`Disjoint File Sets`):** fatias paralelas na mesma Onda exigem $\text{Files}(A) \cap \text{Files}(B) = \emptyset$. Contratos compartilhados sobem para onda anterior com `depends_on`.
3. **Trava 3 — Subagentes Enxutos (`aegis-builder` & `slice-executor`):** no Antigravity, defina `aegis-builder` (`--hub-index`) para o ciclo da issue e `slice-executor` (`EnableWriteTools: true`, `EnableSubagentTools: false`, `EnableMCPTools: false`) quando houver ondas paralelas intra-issue; em Claude Code/Codex, use `.claude/agents/slice-executor.md` ou `codex exec --full-auto`.
4. **Trava 4 — Hard Sandbox SHA-256, Zero Re-Execução & `Dead-End Handoff`:**
   ```bash
   node .agents/scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<arq1>,<arq2>,..."
   node .agents/scripts/plan-collision.mjs verify-slice --slice <ID> --revert-unauthorized
   ```
   - **Zero Re-Execução:** se o micro-gate passou e `verify-slice` retornou `ok: true`, marque `[x]` sem re-rodar testes entre ondas.
   - **`Dead-End Handoff` (máx. 3 linhas):** ao escalar após falha, inclua: (1) abordagem tentada, (2) erro literal do micro-gate, (3) hipótese descartada.
5. **Trava 5 — Encerramento Unificado (`1x` por Entrega):** com o `BUILD` concluído, rode direto (sem `npm test`/`scan-clean-code` avulsos redundantes antes):
   1. `node .agents/scripts/audit-verify.mjs --prepare-review --issue <ID> --files "<todos_arquivos>"` (*fail-fast*; em `DOC_OR_CHORE`, apenas `audit-verify.mjs`)
   2. `invoke_subagent("aegis-goldfish")` (2º Portão frio, proibido `send_message`) até `VEREDITO: APROVADO` + `SHA-256` literal
   3. Commit único + carimbo + sensor `80K` + liberação do plano: `node .agents/scripts/aegis-commit.mjs --verify-goldfish <id> -m "<msg>" --issue <ID> -- <arqs>`

## 🐝 5. Swarm / Git Worktrees

- **Sem Dupla Orquestração:** workers operam como `slice-executor` (`Single-Execution Gate`, sem `dag-slice-orchestrator`, `audit-verify` ou `git commit`). Scripts em `.agents/scripts/` resolvem `gitdir:` automaticamente.
- **2º Portão Obrigatório:** `@verifier` de board compartilhado não substitui o 2º Goldfish frio; após integrar worktrees, o Coordinator executa 1x a **Trava 5**.
