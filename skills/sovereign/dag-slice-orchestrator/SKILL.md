---
name: dag-slice-orchestrator
description: Protocolo soberano de Orquestração Reativa por Grafo de Dependências entre Fatias (DAG Wave Execution — Modo 2) com Protocolo Single-Execution Gate (zero re-execução de blast-radius/audit-verify/scan-clean-code por fatia), Hard Sandbox Determinístico de Whitelist (plan-collision snapshot-slice / verify-slice), 5 Travas Anti-Drift e Roteamento Multi-Host de 3 Tiers de Modelo ("flash" / haiku / codex-mini, "inherit" / sonnet / codex-default e "pro" / opus / o3-pro + Retry Escalation). Use ao finalizar qualquer implementation_plan.md em FULL_EGM_DAG e ao executar a fase BUILD com subagentes por onda.
---

# 🕸️ Orquestração Reativa por Grafo de Dependências entre Fatias (`dag-slice-orchestrator` — `Single-Execution Gate Protocol`)

Esta skill soberana codifica o protocolo **Modo 2 Refinado (DAG Wave Execution)** com o **`Single-Execution Gate Protocol`** (eliminando a multiplicação quadrática de portões e tokens por fatia) sem alterar nenhuma skill de repositórios externos (`planning-and-task-breakdown`, `incremental-implementation`, `test-driven-development`).

No pré-voo da fase **`PLAN` (1 única vez antes de montar o plano)**, o Orquestrador (**🐘 Elephant**) calcula o tier de cerimônia executando:
- **Qualquer stack (motor unificado Node.js):** `node scripts/blast-radius.mjs <arquivos> --json` (campo `ceremonyTier`)

### 🚦 Limiar de Cerimônia e Limiar de Ativação de Subagentes (`DAG Spawn Threshold` — Calibrado Empiricamente v4)
1. **Obrigatoriedade Universal do Duplo Portão 🐠 Goldfish (`goldfishRequired: true`):** Todo `implementation_plan.md` exige o **1º Portão 🐠 Goldfish** na Fase `PLAN` (gravando o rascunho com `RequestFeedback: false` e só habilitando `RequestFeedback: true` após consolidar `GF-01..N` + Grafo DAG) e o **2º Portão 🐠 Goldfish** na Fase `REVIEW`.
2. **Execução Sequencial na Sessão Principal (`"XS_EXPRESS"` OU `"FULL_EGM_DAG"` com `< 10` arquivos de produção coesos na mesma stack/camada e `<= ~1.000` linhas estimadas de produção, excluindo testes/`docs/`/gerados):** Mantém o **1º e o 2º Portão 🐠 Goldfish**, e o próprio **🐘 Elephant** implementa as fatias diretamente na sessão principal (`0 slice-executors`, aproveitando 100% do *Prompt Cache* — empiricamente `57%` mais barato e `3,8×` mais rápido que fragmentar em subagentes nessa faixa). *Nota (`GF-08`):* `securitySurfaceTouched: true` é sempre proibido em `flash`, mas **não** força spawn de `slice-executor` abaixo de 10 arquivos se a sessão principal já rodar em `>= Tier 2` (`inherit`/`pro`).
3. **`"FULL_EGM_DAG"` com Subagentes em Ondas DAG (`slice-executor`):** O **🐘 Elephant** despacha subagentes `slice-executor` protegidos pelo **Hard Sandbox criptográfico (`plan-collision.mjs` com `snapshot-slice` / `verify-slice --revert-unauthorized`)** e pelo **`Single-Execution Gate Protocol`** quando **qualquer** condição abaixo for verdadeira:
   - **`>= 10` arquivos de produção** (ou `> ~1.000` linhas estimadas de código de produção, excluindo testes/`docs/`/gerados); **OU**
   - Cruzamento de **fronteira real de runtime/camada** (ex.: Backend ∥ Frontend ∥ Infra/Migração); **OU**
   - Requisito explícito de **profundidade máxima de testes unitários isolados por módulo** (o DAG entregou `~3×` mais testes isolados nos benchmarks `v3`/`v4`).

### 🧩 Regras de Coesão & Granularidade de Fatias (`Anti-Micro-Fatia` / `Anti-Monolito`)
Ao particionar uma entrega **após cruzar o `DAG Spawn Threshold`**, aplique estas 4 heurísticas para evitar o pedágio de múltiplos boots de subagente sem perder paralelismo:
1. **Fronteira de Teste (Regra de Ouro):** Se o arquivo `A` não passa nos testes sem a alteração do arquivo `B` (ex.: `service.ts` + `types.ts` + `service.test.ts`), **`A` e `B` pertencem à mesma fatia**, nunca a fatias separadas.
2. **Piso Mínimo (`Anti-Micro-Fatia`):** Não crie uma fatia dedicada para uma mudança trivial (`< ~25–30` linhas estimadas sem risco de segurança), salvo quando ela define um contrato/interface base que destrava paralelismo real na Onda seguinte. Caso contrário, absorva-a na fatia vizinha do mesmo domínio.
3. **Teto Máximo por Fatia (`Anti-Monolito` — após cruzar o `DAG Spawn Threshold`):** Quebre em uma nova fatia quando: (a) uma fatia ultrapassar **3–5 arquivos de produção** (testes não entram na conta), **OU** (b) cruzar fronteira de camada/runtime (ex.: Backend vs. Frontend vs. Infra), **OU** (c) isolar **superfície de segurança** (`securitySurfaceTouched: true`, mantendo-a em `inherit`/`pro` sem encarecer fatias puramente declarativas).
4. **Calibragem Alvo por Porte:** `XS_EXPRESS` ou `< 10` arqs coesos na mesma stack → **0 subagentes** (sessão principal); `>= 10` arqs ou fronteira de runtime → **2 a 5 fatias coesas** (Contratos/Docs → Backend ∥ Frontend → Integração).

---

## 🎯 1. Ordem Cronológica na Fase `PLAN` (Estritamente APÓS o 1º Portão 🐠 Goldfish) e Estrutura do Grafo DAG

> **REGRA DE OURO DE SEQUENCIAMENTO E ALOCAÇÃO DE ACHADOS GOLDFISH NAS SLICES (`Post-Goldfish DAG & Slice Allocation`):**
> O **🐘 Elephant NUNCA deve fechar o Grafo DAG antes da análise do 1º Portão 🐠 Goldfish (`Cold Spec Review`)**, e **NENHUM achado aprovado `GF-01..N` pode ficar solto fora de uma fatia (`Slice`)**. A ordem obrigatória dentro da fase `PLAN` é:
> 1. Executar `blast-radius` **1 única vez** para todos os arquivos-alvo e elaborar o rascunho de `implementation_plan.md` (Objetivo, Blast Radius, Fatias preliminares, Boost Trade-off Matrix e Cenários BDD Gherkin);
> 2. Executar o **1º Portão 🐠 Goldfish (`Cold Spec Review`)** e consolidar a tabela `## 🐠 Relatório Cold Spec Review (EGM Goldfish)` (`GF-01..N`);
> 3. **Alocar 100% dos achados `GF-01..N` dentro das Fatias (`Slices`):**
>    - Se um achado `GF-XX` recair sobre os arquivos de uma fatia existente, incorpore-o na descrição daquela fatia e vincule o ID `GF-XX` na coluna **`GF-IDs Vinculados`** da tabela do Grafo DAG;
>    - Se um achado `GF-XX` tocar arquivos novos ou um contrato base compartilhado por duas fatias paralelas, **crie uma Slice dedicada no Grafo DAG** (ex.: `Fatia Base Contratos GF` na `Onda 1`, ou uma nova `Fatia N`) para que todo `GF-XX` tenha um único dono e `Allowed Files Whitelist` 100% disjunta;
> 4. **Construir/consolidar ao final do `implementation_plan.md` a seção `## 🕸️ Grafo de Dependências entre Fatias (DAG Execution Plan)`**, exibindo para cada fatia os seus `GF-IDs Vinculados`, `Model`, `Allowed Files Whitelist` e **1 único arquivo de teste unitário** no `Inner Loop Verify Command` (nunca curingas `*.test.*` nem `audit-verify`);
> 5. Sincronizar o plano final 1:1 com a Issue no GitHub (`gh issue edit <ID>`, quando aplicável) e apresentar ao usuário para aprovação (*Proceed*).

Todo `implementation_plan.md` com mais de uma fatia vertical DEVE conter ao final (após a tabela do Cold Spec Review) a seção **`## 🕸️ Grafo de Dependências entre Fatias (DAG Execution Plan)`** com:
1. Um diagrama `mermaid` (`flowchart LR` ou `flowchart TD`) mostrando as ondas de execução e o nó convergente do Portão Final (`audit-verify` + `review` + **🐠 Goldfish**);
2. A **Tabela de Despacho e Isolamento por Fatia** especificando explicitamente:
   - `Fatia` (`Fatia 1`, `Fatia 2`, ...);
   - `Onda` (`Onda 1`, `Onda 2`, ...);
   - `depends_on` (quais fatias precisam estar `[x]` antes de disparar esta);
   - `GF-IDs Vinculados` (**100% dos `GF-XX` aprovados devem estar alocados em alguma fatia**);
   - `Model Tier` (`"flash"` | `"inherit"` | `"pro"`);
   - `Allowed Files Whitelist` (lista fechada e exclusiva de arquivos de produção e teste que a fatia pode tocar);
   - `Inner Loop Unit Test Command` (exclusivamente o 1 arquivo de teste unitário da própria fatia — **proibido** usar `audit-verify`, `precommit` ou `*.test.*` dentro da fatia).

### Exemplo de Seção no `implementation_plan.md`

```markdown
## 🕸️ Grafo de Dependências entre Fatias (DAG Execution Plan)

```mermaid
flowchart LR
    F1["Fatia 1 (Onda 1 | flash)<br/>Tríade docs/ + Contratos Base"] --> F2["Fatia 2 (Onda 2 | flash | GF-01..04)<br/>Prompts + Contratos + tests/ai"]
    F1 --> F3["Fatia 3 (Onda 2 | pro | GF-05..07)<br/>Motor DSP/Algoritmo + tests/core"]
    F2 --> GF["Portão Final Único (Onda 3 | Orquestrador)<br/>audit-verify (1x) + review (1x) + 🐠 Goldfish (1x)"]
    F3 --> GF
```

| Fatia | Onda | `depends_on` | `BDD-IDs Vinculados` | `GF-IDs Vinculados` | `Model` | `Allowed Files Whitelist` (Escopo Fechado) | Comando de Teste (`Micro-Gate`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| **Fatia 1** | `Onda 1` | `[]` | `— (docs)` | `—` | `"flash"` | `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md` | Validação rápida de links |
| **Fatia 2** | `Onda 2` | `[Fatia 1]` | `BDD-01, BDD-02` | `GF-01, GF-02` | `"flash"` | `app/prompts/*.md`, `app/schemas.py`, `tests/ai/test_contracts.py` | `pytest tests/ai/test_contracts.py` |
| **Fatia 3** | `Onda 2` | `[Fatia 1]` | `BDD-03, BDD-04` | `GF-05, GF-06` | `"pro"` | `services/worker/processor.py`, `tests/core/test_worker.py` | `pytest tests/core/test_worker.py` |
```

> **Invariantes de Cobertura BDD 1:1 & Anti-Batching (Fiscalizadas por `aegis-hook-guard`):**
> - **1 Issue = 1 Ciclo Completo:** nunca empilhe múltiplas issues de um épico em um único ciclo/commit; cada issue fecha seu próprio `PLAN → 1º Goldfish → BUILD → UI Smoke (se UI) → 2º Goldfish Verificado (--verify-goldfish) → Commit`.
> - **Cobertura BDD 1:1 por Fatia Funcional:** toda fatia funcional do DAG (`S1..SN`, exceto fatias puramente de `docs/`) DEVE vincular `BDD-01..N` (`≥ 1` caminho feliz + `≥ 1` erro/borda/negação) e cobrir **costura real** (integração componente/tela ↔ serviço/API), não apenas testes de funções puras isoladas. Planos com `≥ 3` fatias no DAG e menos cenários BDD que fatias são bloqueados fisicamente pelo hook.

---

## 🧠 2. Matriz de Equivalência Multi-Host de Modelos e Subagentes (`flash / haiku / codex-mini`, `inherit / sonnet / codex-default`, `pro / opus / o3-pro`)

| Tier | **Google Antigravity** (`invoke_subagent`) | **Anthropic Claude Code** (`.claude/agents/slice-executor.md`) | **OpenAI Codex CLI** (`codex exec`) | Quando o 🐘 Elephant DEVE atribuir este Tier |
| :--- | :---: | :---: | :---: | :--- |
| **🟢 Tier 1 — Declarativo & Mecânico (`flash`)** | `Model: "flash"` *(unificado; `flash_lite` depreciado em `slice-executor`)* | `model: haiku` (`Task` / `Agent` tool) | `codex exec -m codex-mini --full-auto` | **Exclusivamente** fatias puramente **declarativas** (`Blast Radius: LOW`, `securitySurfaceTouched: false`): Tríade `docs/`, templates `.md`, constantes/enums, schemas/contratos lineares com especificação mastigada e **remediações mecânicas simples de `<= 4` arquivos** (economia medida de `-37%` a `-85%` em US$). **PROIBIDO em `flash`:** parsing/regex/RFC, aritmética de borda, máquina de estados, integração multi-módulo, `securitySurfaceTouched: true` ou remediação de `>= 5` arquivos. |
| **🔵 Tier 2 — Eficiente (Interactive Pro)** | `Model: "inherit"` (modelo da sessão pai) | `model: sonnet` (`Task` / `Agent` tool) | `codex exec -m codex-default --full-auto` | Fatias de **lógica de domínio, parsing, formatadores/regex, integração multi-módulo, rotas de API, banco/storage, remediações de `>= 5` arquivos** e qualquer fatia onde latência/barreira de Onda importe (`~2,5×` mais rápido que `flash`). |
| **🟣 Tier 3 — Frontier Superior & Security** | `Model: "pro"` (**se verificado como `gemini-4-carbon*`**; caso contrário, **`Model: "inherit"`**) | `model: opus` (`Task` / `Agent` tool) | `codex exec -m o3-pro --full-auto` | 1. **Cirurgia de Alta Complexidade e Segurança (`Blast Radius: HIGH`, Algoritmo Pesado ou Security Auditing):** Fatias envolvendo matemática de sinais/DSP, grafos complexos, concorrência assíncrona crítica, remediações de segurança/CWE (`mantis-advise`) ou refatorações estruturais;<br/>2. **Escalonamento Automático Escalonado (*Retry Escalation*):** **Tier 1 (`flash`) → Tier 2 (`inherit`) já na 1ª falha** (evitando loops longos de 50+ chamadas); **Tier 2 (`inherit`) → Tier 3 (`pro`, sujeito à guarda Carbon) na 2ª falha consecutiva**.<br/>3. **Guarda Antigravity (`pro` → Carbon):** Antes de invocar `Model: "pro"` no Antigravity, verifique no `transcript.jsonl` (ou sonda de 1 turno `"ok"`) se `"pro"` resolve para `gemini-4-carbon*`. Se resolver para geração anterior (ex.: `gemini-3.1-pro-*`), use **`Model: "inherit"`**. |

> **Regra de Coerência, Prompt Cache & Barreira de Onda (`Wave Barrier Latency` — `GF-05`):** Nunca rebaixe uma fatia para um modelo abaixo da sua complexidade. Como `flash` é `~2,5×` mais lento que `inherit` (`~270s` vs. `~105s`), atribua `Model: "flash"` em uma Onda paralela **somente** quando: (a) a Onda inteira for Tier 1 (ex.: Onda 1 `docs/` + contratos), **ou** (b) houver preferência explícita por menor custo (`cost-first`), **ou** (c) a fatia paralela `inherit`/`pro` for estimada como mais longa que `flash`. Caso contrário, promova para `inherit` (ou absorva na sessão principal) para não travar a barreira da Onda. Unifique Tier 1 em `"flash"` (sem misturar `"flash_lite"` e `"flash"`) para maximizar *Prompt Caching*.

---

## 🔒 3. Fase 3 (`BUILD`): As 5 Travas Determinísticas Anti-Drift + Protocolo `Single-Execution Gate`

Para impedir explosão de tokens e garantir que cada portão pesado rode **1 única vez por entrega**, o **🐘 Elephant** DEVE aplicar obrigatoriamente estas 5 travas:

### Trava 1 — Ancoragem Direta e Confinamento de Leitura (Zero Leitura de `AGENTS.md` ou Outras Fatias)
O prompt enviado ao `slice-executor` deve conter as invariantes técnicas inline e instruí-lo a ler **exclusivamente**:
1. A seção da sua **Fatia `N`** e seus **`GF-IDs Vinculados`** no `implementation_plan.md`;
2. Os arquivos reais da sua `Allowed Files Whitelist`.
- **PROIBIÇÃO EXPLÍCITA DE LEITURA E EXECUÇÃO NA SLICE (`Single-Execution Gate`):** O `slice-executor` é **proibido** de ler `AGENTS.md`, `CLAUDE.md`, `docs/*` ou arquivos de outras fatias, e **proibido** de executar `blast-radius`, `audit-verify` / `npm run precommit`, `scan-clean-code.mjs`, `review.mjs` / `review.ps1` ou curingas `*.test.*`. Ele executa **apenas 1 comando de teste unitário** do seu próprio arquivo.

### Trava 2 — Conjuntos de Arquivos 100% Disjuntos na Mesma Onda (`Disjoint File Sets`)
- **Lei Matemática da Onda Paralela:** Duas fatias `Fatia A` e `Fatia B` só podem rodar simultaneamente na mesma `Onda N` se a interseção de suas `Allowed Files Whitelist` (produção + testes) for **estritamente vazia**:
  $$\text{Files}(\text{Fatia } A) \cap \text{Files}(\text{Fatia } B) = \emptyset$$
- Se duas fatias precisarem tocar um mesmo arquivo compartilhado, o **🐘 Elephant** DEVE colocar a alteração do contrato compartilhado em uma Slice de onda anterior (`Onda 1`) e declarar `depends_on: [Fatia 1]` nas fatias consumidoras (`Onda 2`).

### Trava 3 — Definição Enxuta do Subagente Restrito `slice-executor` (`EnableMCPTools: false` | `GF-05`)
No início da fase `BUILD`, antes de disparar a Onda 1:
- **No Antigravity:** chamar `define_subagent` uma única vez com **`EnableMCPTools: false`** e **`EnableSubagentTools: false`** (`Name: "slice-executor"`, `EnableWriteTools: true`, `EnableSubagentTools: false`, `EnableMCPTools: false`), evitando injetar dezenas de schemas MCP no contexto de cada fatia;
- **No Claude Code:** utilizar o subagente nativo `.claude/agents/slice-executor.md`;
- **No OpenAI Codex CLI:** utilizar `codex exec --full-auto` passando a `Allowed Files Whitelist` explícita.

### Trava 4 — Hard Sandbox Criptográfico de Whitelist (`snapshot-slice` / `verify-slice`) + Recebimento Zero-Reexecução
A obediência à `Allowed Files Whitelist` é fiscalizada fisicamente via hash `SHA-256` e backup base64 em `.git/active-plans.json` (`GF-01`):

1. **Antes de despachar cada fatia (Snapshot Pré-Execução):**
   ```bash
   node scripts/plan-collision.mjs snapshot-slice --slice <ID> --files "<arq1>,<arq2>,..."
   ```
2. **Imediatamente após o retorno do subagente (Verificação Instantânea `~50ms` e Zero Re-execução):**
   ```bash
   node scripts/plan-collision.mjs verify-slice --slice <ID> --revert-unauthorized
   ```
3. **Proibição de Re-Execução no Orquestrador entre Ondas (`Single-Execution Gate`):**
   - Se o `slice-executor` já retornou o output verde do teste unitário da sua fatia e `verify-slice` retornou `ok: true`, o **🐘 Elephant NÃO re-executa o teste unitário nem roda `scan-clean-code` / `audit-verify` entre ondas**: marca `[x]` imediatamente e dispara a próxima onda!
   - O Orquestrador só intervém se o `slice-executor` reportar falha (**Tier 1 `flash` → `inherit` já na 1ª falha**; **Tier 2 `inherit` → Tier 3 `"pro"` na 2ª falha consecutiva**).
   - **Contrato de *Dead-End Handoff* no Retry Escalation (máx. 3 linhas):** ao escalar uma fatia para um modelo superior, o prompt do novo `slice-executor` DEVE incluir um bloco `Dead-End Handoff` resumindo em até 3 linhas: (1) abordagem(ns) já tentada(s), (2) erro literal do micro-gate/teste e (3) hipótese descartada para não ser repetida.

### Trava 5 — Portão Final Consolidado Único do Orquestrador (`1x` por Entrega — Políglota | `GF-02`)
Quando **100% das ondas do grafo DAG estiverem `[x]`**, o **🐘 Elephant** executa **uma única vez** no processo principal:
1. **Esteira Determinística Global do Ecossistema (`1x`):**
   - **Qualquer stack (Node.js, Python, Go, Rust, Java/Kotlin, PHP, C#, Dart, Swift):** `node scripts/audit-verify.mjs` (ou `npm run precommit` quando configurado em `package.json`, executando todos os portões determinísticos de `harness.config.json`, incluindo Clean Code, testes da stack e analisadores AST Python quando aplicável).
2. **Extração do Dossiê com Cache de Telemetria (`GF-02`) + 2º Portão 🐠 Goldfish (`1x`):**
   - Executa `node scripts/review.mjs --issue <ID> --files "<todos_arquivos>"` (ou `powershell -File .\scripts\review.ps1 -Issue <ID> -Files "<todos_arquivos>"` / `--plan <caminho_plano>`), que reutiliza `scratch/clean_code_telemetry.json` quando os arquivos não mudaram, e invoca **1 única vez** o subagente **🐠 Goldfish de Implementação** até obter **`APROVADO`**;
3. **Commit Cirúrgico (Quando Ordenado pelo Usuário) e Release:**
   - Executa `node scripts/plan-collision.mjs release --issue <ID>`.

---

## 🐝 4. Integração com Modos Swarm Nativos (ex.: Antigravity `/swarm` com *Git Worktrees*)

Quando o usuário acionar explicitamente `/swarm` (em épicos ou refatorações amplas com múltiplos módulos paralelos):
1. **Sem Dupla Orquestração nos Workers:** Cada worker do `/swarm` já atua como o `slice-executor` da sua fatia (obedecendo ao `Single-Execution Gate`: roda apenas o teste unitário da sua fatia e **NUNCA** dispara `dag-slice-orchestrator`, `audit-verify` ou `git commit` isoladamente).
2. **Suporte a *Git Worktrees* (`workspace: "share"`):** Os scripts determinísticos (`aegis-hook-guard.mjs`, `blast-radius.mjs`, `plan-collision.mjs`, `review.mjs`) resolvem automaticamente o ponteiro `gitdir:` de *worktrees* para evitar falhas `ENOTDIR`.
3. **2º Portão 🐠 Goldfish no Coordinator (Não Substituir pelo `@verifier`):** O `@verifier` do *Message Board* pode validar diffs intermediários entre workers, mas **não substitui o 2º Portão Goldfish** (pois compartilha o histórico do board). Após integrar os *worktrees* no workspace principal, o **Coordinator** executa **1 única vez** a Trava 5 (`audit-verify` → `review.mjs` → **🐠 Goldfish** em contexto frio com `Model: "pro"`).
