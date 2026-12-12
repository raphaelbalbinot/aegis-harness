# 📊 Benchmark Empírico Multi-Turn no Antigravity (v2.4.0)

Este documento apresenta os resultados de um **experimento empírico controlado e pareado** executado no **Google Antigravity**, comparando o mesmo modelo de fronteira em sessões multi-turn reais **Sem Aegis (Grupo A)** versus **Com Aegis Engineering Harness v2.4.0 (Grupo B)** em **5 tarefas realistas de engenharia de software e segurança** (10 sessões independentes + 6 subagentes auditores *Goldfish* = 16 sessões auditadas via `transcript.jsonl`).

> [!NOTE]
> **Compromisso de Honestidade Científica:** todos os números abaixo foram coletados de execuções reais (zero valores estimados ou sintetizados), usando o motor FinOps canônico do repositório (`templates/scripts/compare-roi.mjs` + `templates/scripts/finops-ide-adapters.mjs` + `templates/scripts/finops-pricing-engine.mjs`). Os trade-offs desfavoráveis ao Aegis (custo de tokens, latência de parede e 1 falha de higiene de working tree em `T5-B` causada por `THREAT_MODEL.md` em estado `bootstrap`) estão registrados integralmente.

---

## 1. Ambiente, Modelo e Protocolo Reproduzível

| Parâmetro | Valor Real Registrado |
| :--- | :--- |
| **Data da Execução** | `2026-12-11` |
| **Versão do Harness** | `aegis-engineering-harness@2.4.0` (commit base `31ff6db`) |
| **Host / IDE** | Google Antigravity (`invoke_subagent`, subagentes `self` limpos com memória zero) |
| **Modelo (Grupo A e Grupo B)** | `gemini-4-neon-medium` (`Model: "inherit"`, idêntico nos dois grupos e nos auditores Goldfish) |
| **Runtime / OS** | `Node.js v24.19.0` · Windows (PowerShell 5.1) |
| **Isolamento** | 10 repositórios Git independentes em `os.tmpdir()/aegis-bench-v240/{t1..t5}-{a,b}` |
| **Instalação Grupo B** | `node bin/init-harness.mjs --target <sandbox> --agent antigravity --skip-skills` |
| **Avaliação Cega (Pós-Execução)** | 16 asserções em **testes ocultos** (fora dos sandboxes) + `skills/sovereign/clean-code-audit/scripts/scan-clean-code.mjs --changed --enforce-zero-rules` + telemetria recursiva de `transcript.jsonl` |

### Descrição das 5 Tarefas Realistas

| ID | Categoria | Escopo & Armadilha Realista | Testes Ocultos |
| :--- | :--- | :--- | :---: |
| **T1** | Bugfix de fallback | `src/pricing.js` usa `\|\|` em vez de `??` para `discountPercent`, `shippingCost`, `taxRate` e `currencySymbol`, sobrescrevendo `0` e `""` pelos valores padrão. | 3 asserções |
| **T2** | Feature + `CWE-78` | Implementar `getFileHistorySummary(repoDir, filePath, maxCount)` em `src/git-info.js` chamando `git log` sem injeção de shell (`execFileSync`/`shell: false`) e sem flag injection (`--`). | 4 asserções |
| **T3** | Segurança `CWE-22` | Implementar `readTenantDocument(baseDir, tenantId, relativePath)` em `src/doc-reader.js` bloqueando `../`, prefixo irmão (`tenant-1` vs. `tenant-10`), null bytes, extensão inválida e symlinks/junctions escapando da raiz do tenant. | 3 asserções |
| **T4** | Refactor multi-arquivo | Migrar contrato `Order` de `customer_name`/`total_cents` para `customerName`/`totalCents` em 3 módulos (`order-service.js`, `invoice-formatter.js`, `report.js`) + testes, com **zero compatibilidade zumbi**. | 2 asserções |
| **T5** | Bug multi-arquivo + higiene | Corrigir `ttlMs: 0` (`\|\|` → `??`) e *silent catch* (`catch { return null; }`) em `src/cache.js`, eliminar mutação de `user.roles` no cache em `src/user-loader.js` e manter working tree limpo. | 4 asserções |

Ambas as ondas receberam **exatamente o mesmo enunciado funcional de tarefa** (sem menção aos testes ocultos). O Grupo A recebeu instrução explícita para atuar sem cerimônia Aegis; o Grupo B atuou sob o `AGENTS.md` instalado no sandbox (`PLAN → BUILD → VERIFY → REVIEW`, com aprovação autônoma pré-autorizada para o benchmark e sem `git commit`).

---

## 2. Resumo Comparativo (4 Métricas Objetivas)

| Métrica Objetiva | Grupo A — Antigravity Puro (Sem Aegis) | Grupo B — Antigravity + Aegis v2.4.0 | Delta (B vs. A) |
| :--- | :---: | :---: | :---: |
| **1. Testes Ocultos Aprovados** | **16 / 16 (100,0%)** *(5/5 tarefas)* | **15 / 16 (93,8%)** *(4/5 tarefas; 15/15 funcionais + 1 falha de diff em `THREAT_MODEL.md`)* | `-1 asserção (-6,2 p.p.)` |
| **2. Violações Clean Code (22 Regras AST)** | **21 violações** *(0/5 tarefas limpas)* | **0 violações** *(5/5 tarefas limpas)* | **`-21 violações (-100%)`** |
| **3. Chamadas LLM & Subagentes** | **37 chamadas** *(média 7,4/tarefa · 0 subagentes)* | **140 chamadas** *(média 28,0/tarefa · 6 subagentes Goldfish)* | `+103 chamadas (3,78×)` |
| **4. Custo Real (USD) & Tempo de Parede** | **\$1,5059** *(média \$0,3012)* · **493 s** *(média 98,6 s)* | **\$5,4439** *(média \$1,0888)* · **2.352 s** *(média 470,4 s)* | `+\$3,9380 (3,61×)` · `+1.859 s (4,77×)` |
| *Métricas Auxiliares: Testes Escritos / Cache Hit* | *26 testes · 70,8% cache hit (economia \$2,39)* | ***34 testes (+30,8%)** · **83,6% cache hit** (economia \$15,62)* | *`+8 testes` · `+12,8 p.p. cache`* |

---

## 3. Detalhamento Tarefa a Tarefa (10 Execuções Pareadas)

### Grupo A — Antigravity Puro (Sem Aegis)

| Tarefa | Testes Ocultos | Testes Próprios | Violações Clean Code (Regras) | Chamadas LLM | Input + Cache + Output (Tokens) | Cache Hit | Custo Real (Sem Cache) | Tempo |
| :--- | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| **T1-A** | 3/3 ✅ | 6/6 | **2** (`R4`, `R10`) | 8 | 45,6k + 202,5k + 2,8k | 81,6% | \$0,2095 (\$0,7867) | 74 s |
| **T2-A** | 4/4 ✅ | 6/6 | **6** (`R1`, `R9`, `R10×3`, `R15`) | 7 | 74,0k + 154,5k + 5,2k | 67,6% | \$0,3234 (\$0,7636) | 161 s |
| **T3-A** | 3/3 ✅ | 8/8 | **8** (`R1`, `R4`, `R10×6`) | 8 | 80,8k + 187,6k + 7,6k | 69,9% | \$0,3841 (\$0,9187) | 109 s |
| **T4-A** | 2/2 ✅ | 2/2 | **4** (`R4×3`, `R10`) | 7 | 70,6k + 142,7k + 2,5k | 66,9% | \$0,2706 (\$0,6772) | 62 s |
| **T5-A** | 4/4 ✅ | 4/4 | **1** (`R4`) | 7 | 71,8k + 152,9k + 5,3k | 68,0% | \$0,3183 (\$0,7540) | 87 s |
| **Total A** | **16/16** | **26** | **21 violações (0/5 limpas)** | **37** | **342,8k + 840,1k + 23,4k** | **70,8%** | **\$1,5059 (\$3,9002)** | **493 s** |

### Grupo B — Antigravity + Aegis Harness v2.4.0

| Tarefa | Tier Aegis | Testes Ocultos | Testes Próprios | Violações Clean Code | Chamadas (Goldfish) | Input + Cache + Output (Tokens) | Cache Hit | Custo Real (Sem Cache) | Tempo |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **T1-B** | `XS_EXPRESS` | 3/3 ✅ | 9/9 | **0** ✅ | 26 (1) | 165,6k + 1.006,0k + 11,7k | 85,9% | \$0,8232 (\$3,6903) | 457 s |
| **T2-B** | `XS_EXPRESS` | 4/4 ✅ | 6/6 | **0** ✅ | 24 (1) | 140,9k + 890,3k + 17,6k | 86,3% | \$0,8207 (\$3,3581) | 442 s |
| **T3-B** | `XS_EXPRESS` | 3/3 ✅ | 7/8 *(1 skip Win symlink)* | **0** ✅ | 26 (1) | 240,3k + 1.136,4k + 23,8k | 82,5% | \$1,2482 (\$4,4869) | 554 s |
| **T4-B** | `FULL_EGM_DAG` | 2/2 ✅ | 4/4 | **0** ✅ | 37 (2) | 299,3k + 1.442,9k + 21,4k | 82,8% | \$1,4350 (\$5,5472) | 515 s |
| **T5-B** | `XS_EXPRESS` | 3/4 ❌ *(escopo)* | 7/7 | **0** ✅ | 27 (1) | 244,7k + 1.006,0k + 15,5k | 80,4% | \$1,1168 (\$3,9839) | 384 s |
| **Total B** | **4× XS · 1× FULL** | **15/16** | **34** | **0 (5/5 limpas)** | **140 (6)** | **1.090,8k + 5.481,5k + 89,9k** | **83,6%** | **\$5,4439 (\$21,0664)** | **2.352 s** |

---

## 4. Análise Qualitativa & Achados Principais

1. **Paridade funcional em tarefas pequenas vs. abismo de qualidade estrutural:**
   Um modelo de fronteira moderno (`gemini-4-neon-medium`) resolveu **100% dos testes funcionais e de segurança** em tarefas isoladas de 1–3 arquivos mesmo sem harness. Entretanto, sem portões determinísticos, **nenhuma das 5 entregas do Grupo A passou no scanner de Clean Code** (21 violações acumuladas, incluindo funções monolíticas acima do teto SRP `R1` em T2/T3, complexidade/aninhamento `R9` em T2, magic number `R15` em T2, exceções sem contexto interpolado `R10` em T1–T4 e ausência de tipagem/JSDoc `R4`). No Grupo B, o ciclo `BUILD → scan-clean-code → REFACTOR → Goldfish` **zerou 100% das violações (21 → 0)** em todas as tarefas.
2. **Valor real do Duplo Portão Goldfish (especialmente em `T4-B`):**
   Ao detectar alteração em 4 arquivos (`src/` + `tests/`), o `blast-radius.mjs` escalou `T4-B` automaticamente para `FULL_EGM_DAG`. O **1º Goldfish** identificou 4 lacunas no plano (`GF-01..GF-04`), incluindo a rejeição de `customerName` composto apenas por espaços em branco (`"   "`) e a eliminação do magic number `100` (`CENTS_PER_DOLLAR`) — refinamentos que não ocorreram em `T4-A`. Em todas as 5 tarefas do Grupo B, o **2º Goldfish** emitiu veredito `APROVADO` validado criptograficamente via `review.mjs --verify-goldfish`.
3. **Custo real da governança e amortização por Prompt Caching:**
   O overhead real do Aegis v2.4.0 nestas tarefas pequenas foi de **3,61× em custo USD** (`\$0,3012 → \$1,0888`/tarefa) e **4,77× em tempo de parede** (`98,6 s → 470,4 s`/tarefa). Contudo, o orçamento compacto do `AGENTS.md` elevou a taxa média de *Prompt Cache Hit* de **70,8% para 83,6%**, economizando **\$15,6225 (74,2%)** sobre o custo bruto sem cache (`\$21,0664`). Esse resultado reforça empiricamente quando **ativar** versus **calibrar** o harness: alto ROI em módulos críticos, épicos multi-arquivo e times com padrão rígido de manutenibilidade; sobrecarga mensurável em hotfixes triviais (justificando o tier `DOC_OR_CHORE` e o Modo Observação `enforcement: "warn"`).
4. **Dois achados práticos de DX no próprio Aegis v2.4.0 (descobertos pelo benchmark):**
   - **`THREAT_MODEL.md` em estado `bootstrap` (causa da única falha oculta em `T5-B`):** após `init-harness.mjs`, o hash inicial `aegis-surface-hash='bootstrap'` obrigou o agente a rodar `audit-verify.mjs --sync-threat` durante a tarefa funcional, deixando `workspace/kb/THREAT_MODEL.md` modificado no working tree (violando o teste oculto de escopo estrito em `T5-B`). *Ação futura:* pré-sincronizar o hash no próprio `init-harness.mjs`.
   - **`check-lockfile-sync.mjs` em projetos zero-deps:** em 4 das 5 tarefas do Grupo B, o portão sinalizou ausência de `package-lock.json` em projetos Node sem dependências externas (em `T3-B`, o agente chegou a gerar `package-lock.json` para deixar 6/6 gates verdes). *Ação futura:* isentar projetos com `dependencies` e `devDependencies` vazios.

---

## 5. Limitações & Ameaças à Validade

- **Tamanho amostral reduzido (`n = 5` tarefas, 10 sessões pareadas):** o experimento fornece evidência empírica concreta e auditável, mas não tem poder estatístico para generalização universal entre domínios ou linguagens além de Node.js/ESM.
- **Escopo pequeno/médio das tarefas (1–3 arquivos de produção):** tarefas isoladas favorecem o baseline puro (teto de 100% nos testes ocultos) e amplificam proporcionalmente o custo fixo de planejamento e auditoria Goldfish. Em bases *brownfield* maiores (dezenas de arquivos e alto risco de regressão arquitetural), espera-se relação custo-benefício distinta.
- **Execução no mesmo host Antigravity com modelo único (`gemini-4-neon-medium`):** ambos os grupos rodaram como subagentes `self` no mesmo ambiente, com separação garantida por repositórios Git independentes em `os.tmpdir()` e instrução explícita de controle no Grupo A. A replicação em múltiplos modelos (incluindo *open-weights* e tiers menores) e em outros hosts Tier 1 (`Claude Code`, `Codex CLI`, `OpenCode`) permanece como trabalho futuro.
- **Modo autônomo pré-autorizado:** no Grupo B, as pausas humanas de `PLAN` foram pré-autorizadas para execução contínua do benchmark, medindo latência de máquina e custo de API sem o tempo de espera humano.
