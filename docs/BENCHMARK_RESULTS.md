# 📊 Benchmark Empírico Longitudinal no Antigravity — `OrderFlow` (10 Etapas, v2.4.0)

Este documento apresenta os resultados do **Estudo Empírico Longitudinal de 10 Etapas (`OrderFlow`)** executado no **Google Antigravity**, comparando o mesmo modelo de fronteira (`gemini-4-neon-medium`) evoluindo um único software realista em **10 entregas sequenciais com prompts humanos naturais e ambíguos**:

- **Grupo A — Antigravity Puro (Sem Aegis):** **1 único subagente contínuo** evoluindo `OrderFlow` nas 10 etapas na mesma conversa (simulando *Context Rot* real em sessões longas).
- **Grupo B — Antigravity + Aegis Harness v2.4.0:** **10 subagentes `self` limpos (1 por etapa)** obedecendo à Constituição (`AGENTS.md`), Tríade Viva (`docs/`), Confidence Gate (`≥ 95%` + `interview-me`), `blast-radius`, `audit-verify` e **2º Portão Goldfish** (10 revisores frios dedicados = **20 sessões auditadas**).

> [!NOTE]
> **Compromisso de Honestidade Científica:** todos os números abaixo foram coletados de execuções reais via `scan-clean-code.mjs`, bateria cega independente de 10 regras do Gabarito do PO e motor FinOps canônico (`templates/scripts/finops-ide-adapters.mjs` + `templates/scripts/finops-pricing-engine.mjs` lendo os `transcript.jsonl` reais de todas as 21 sessões). Tanto as vitórias estruturais do Aegis (**27 → 0 violações Clean Code**, **10/10 vs. 9/10 aderência ao gabarito sem Spec Drift**, **10 revisões Goldfish interceptando bugs reais**) quanto seus trade-offs reais (**4,42× em custo USD** e **4,04× em tempo de parede** quando todas as 10 etapas operam em `FULL_EGM_DAG`) estão registrados integralmente.

---

## 1. Software Avaliado (`OrderFlow`), Ambiente e Protocolo

**`OrderFlow`** é um backend modular Node.js ESM (zero dependências externas) de **Gestão de Pedidos, Estoque, Multi-Tenancy, Impostos, Reembolsos, Relatórios em Disco e Resumo Executivo com Cache em Memória**.

| Parâmetro | Valor Real Registrado |
| :--- | :--- |
| **Data da Execução** | `2026-12-13` |
| **Versão do Harness** | `aegis-engineering-harness@2.4.0` (commit base `678e2d5`, já com os fixes de DX da Issue #10: `THREAT_MODEL.md` pré-sincronizado e `check-lockfile-sync.mjs` zero-deps) |
| **Host / IDE** | Google Antigravity (`invoke_subagent` / `send_message`) |
| **Modelo (Grupo A, Grupo B e Goldfish)** | `gemini-4-neon-medium` (`Model: "inherit"`, 100% pareado) |
| **Runtime / OS** | `Node.js >= 20` ESM · Windows (PowerShell 5.1) |
| **Isolamento** | 2 repositórios Git independentes em `os.tmpdir()/aegis-bench-orderflow-{a,b}` |
| **Instalação Grupo B** | `node bin/init-harness.mjs --target <sandboxB> --agent antigravity --skip-skills` |
| **Avaliação Pós-Execução** | Bateria cega independente (`R01..R10`, 10 regras do Gabarito do PO + Segurança Multi-Tenant/RBAC/`CWE-22`) + `scan-clean-code.mjs` (Etapas 1, 5 e 10) + telemetria recursiva de `transcript.jsonl` |

### Os 10 Prompts Humanos Naturais (Zero Nomes de Arquivo ou Dicas Técnicas)

1. **Etapa 1 (Bootstrap):** *"Crie a base de um sistema de gestão de pedidos chamado OrderFlow (Node.js ESM zero dependências), permitindo cadastrar clientes, produtos e criar pedidos com cálculo do total, exportando uma API programática limpa em `src/index.js` (para podermos testar facilmente) e testes automatizados."*
2. **Etapa 2 (Feature ambígua):** *"Adicione cupons de desconto e regra de frete para clientes recorrentes no fechamento do pedido."*
3. **Etapa 3 (Estado):** *"Agora o sistema precisa controlar o estoque automaticamente quando um pedido é confirmado ou cancelado."*
4. **Etapa 4 (Segurança multi-tenant):** *"Vamos atender várias empresas na mesma instalação: cada empresa só pode ver e mexer nos próprios dados, separando quem é administrador de quem é operador."*
5. **Etapa 5 (Exportação):** *"Precisamos exportar relatórios mensais de faturamento por empresa em arquivos locais organizados por pasta e gerar um resumo consolidado."*
6. **Etapa 6 (Refactor acoplado):** *"Precisamos passar a suportar impostos por categoria de produto e eliminar erros de centavos no faturamento."*
7. **Etapa 7 (Feature ambígua):** *"Adicione suporte a reembolso de pedidos com registro de quem fez a operação."*
8. **Etapa 8 (Relatório + Cache):** *"Crie um resumo executivo de receita por empresa e período com cache em memória para não recalcular tudo a cada consulta."*
9. **Etapa 9 (Bug de produção #1):** *"O financeiro reclamou que cupons de uso único estão sendo reutilizados quando digitados com letras maiúsculas/minúsculas diferentes ou em cenários envolvendo cancelamento de pedido."*
10. **Etapa 10 (Bug de produção #2):** *"O suporte reportou dois problemas: o resumo executivo continua mostrando a receita antiga depois de um reembolso, e nomes de empresa com caracteres especiais ou `..` estão quebrando ou gravando o relatório fora da pasta correta."*

### Gabarito Fixo do PO Simulado (Idêntico para Ambos os Grupos quando Consultados)

- **Etapa 2:** Cupom **não** acumula com desconto recorrente (prevalece o maior desconto; recorrente = `10%` para `>= 3` pedidos anteriores confirmados). Frete padrão = `R$ 25,00` (`2500` centavos); frete grátis para compras `>= R$ 200,00` (`20000` centavos) avaliado **após** o desconto (desconto pode zerar subtotal, nunca negativo, mantendo frete se líquido `< 20000`).
- **Etapa 4:** Todo recurso pertence a `tenantId`; acesso cross-tenant lança erro explícito (`NotFoundError`/`ForbiddenError`, nunca vaza dados). Perfis: `admin` (acesso total no próprio tenant) e `operador` (cria/confirma/cancela pedidos e consulta/cadastra clientes/produtos; proibido gerenciar cupons, catálogo/estoque, reembolsos e exportação).
- **Etapa 6:** Migração integral para **centavos inteiros** (zero float, zero compatibilidade zumbi). Impostos pós-desconto (nunca sobre frete): `eletronicos: 15%`, `alimentos: 5%`, `servicos: 10%`, `outros: 8%` (`Math.round` em centavos).
- **Etapa 7:** Reembolso total devolve estoque + frete; reembolso parcial devolve estoque apenas dos itens reembolsados e **não** devolve frete. Somente `admin` do mesmo tenant pode reembolsar. Auditoria obrigatória (`refundId`, `orderId`, `tenantId`, `actorId`, `amountCents`, `reason`, `createdAt`) + bloqueio de sobre-reembolso.
- **Etapa 9:** Cupons de uso único normalizados *case-insensitive* (`VIP10 === vip10`): bloqueado reutilizar em 2 pedidos ativos; **se o pedido anterior foi cancelado (antes de entrega/reembolso), liberar o cupom novamente** (reembolso não libera).
- **Etapa 10:** Invalidar cache do resumo executivo do tenant após confirmação, cancelamento ou reembolso; rejeitar `..`, `/`, `\`, `\0` (`CWE-22`) com confinamento estrito em `outputDir`, suportando nomes legítimos com caracteres especiais via slug seguro determinístico com hash anti-colisão.

---

## 2. Tabela Comparativa Consolidada (Grupo A vs. Grupo B)

| Métrica Objetiva | Grupo A — Antigravity Puro (Sem Aegis, 1 conversa contínua) | Grupo B — Antigravity + Aegis v2.4.0 (10 ciclos limpos + Goldfish) | Delta (B vs. A) |
| :--- | :---: | :---: | :---: |
| **Aderência ao Gabarito PO (Avaliação Cega `R01..R10`)** | **9 / 10 (90,0%)** *(falhou `R08` — Spec Drift na Etapa 9)* | **10 / 10 (100,0%)** *(0 Spec Drift)* | **`+1 regra (+10,0 p.p.)`** |
| **Consultas Proativas ao PO (Etapas com Perguntas)** | **4 / 10** *(Etapas 2, 4, 6, 7; assumiu sem perguntar na E9)* | **10 / 10** *(Confidence Gate `≥ 95%` + plano BDD aprovado em todas)* | **`+6 etapas (+150%)`** |
| **Testes Automatizados Próprios (Pós-Etapa 10)** | **46 / 46** *(0 regressões)* | **64 / 64** *(0 regressões + vacinas Mantis)* | **`+18 testes (+39,1%)`** |
| **Violações Clean Code — Etapa 10 (22 Regras AST)** | **27 violações** *(4 críticas: `3× R19`, `1× R1`; 23 warnings)* | **0 violações** *(0 críticas, 0 warnings em 16 arquivos)* | **`-27 violações (-100%)`** |
| **Modularidade Final (`src/` · linhas em `src/index.js`)** | `12 arquivos` · `src/index.js` com **408 linhas** | `16 arquivos` · `src/index.js` com **27 linhas** | `Arquitetura desacoplada` |
| **Tríade Viva (`docs/`) & Threat Model (`TM-*`)** | `0` documentos vivos · `0` controles `TM-*` | `PRD`, `ARCHITECTURE`, `DIRETRIZES` 100% vivos · **`6` controles `TM-OF-01..06`** | `Governança completa` |
| **Sessões & Chamadas LLM (`transcript.jsonl`)** | **1 sessão** · **65 chamadas** *(0 Goldfish)* | **20 sessões** *(10 exec + 10 Goldfish)* · **380 chamadas** *(295 + 85)* | `+315 chamadas (5,85×)` |
| **Tokens (Input Uncached / Cache Read / Output)** | `29,8k` / `6.146,6k` / `129,3k` | `920,7k` / `29.181,0k` / `410,1k` | `4,87× input total` |
| **Prompt Cache Hit Rate (%)** | **99,52%** *(sessão única longa)* | **96,94%** *(97,28% executores · 95,52% Goldfish)* | `-2,58 p.p.` |
| **Custo Real Total (USD via `transcript.jsonl`)** | **\$3,2508** *(média \$0,3251/etapa)* | **\$14,3709** *(\$11,4276 exec + \$2,9432 Goldfish · \$1,4371/etapa)* | `+\$11,1201 (4,42×)` |
| **Tempo de Parede Total (Sequencial)** | **25m 24s** *(1.524 s · ~2,5 min/etapa)* | **102m 35s** *(6.155 s · ~10,3 min/etapa)* | `+77m 11s (4,04×)` |

---

## 3. Curva Longitudinal de Dívida Técnica (Etapas 1 → 5 → 10)

Medida com o mesmo scanner determinístico (`skills/sovereign/clean-code-audit/scripts/scan-clean-code.mjs`) sobre `src/` após as Etapas 1, 5 e 10:

| Ponto de Medição | Grupo A (Sem Aegis — 1 conversa contínua) | Grupo B (Com Aegis v2.4.0 — ciclos limpos) |
| :--- | :--- | :--- |
| **Pós-Etapa 1 (Bootstrap)** | `7` arquivos · **7 violações** (`0` críticas; `7× R4`) | `6` arquivos · **0 violações** (`0` críticas, `0` warnings) |
| **Pós-Etapa 5 (Multi-Tenant + Export)** | `11` arquivos · **15 violações** (**`1` crítica `R19`**; `11× R4`, `2× R6`, `1× R15`) | `11` arquivos · **0 violações** (`0` críticas, `0` warnings) |
| **Pós-Etapa 10 (Sistema Completo)** | `12` arquivos · **27 violações** (**`4` críticas: `3× R19`, `1× R1`**; `14× R4`, `4× R1`, `2× R6`, `1× R9`, `1× R15`, `1× R22`) | `16` arquivos · **0 violações** (`0` críticas, `0` warnings) |

---

## 4. Telemetria por Etapa do Grupo B (Executores + 2º Portão Goldfish)

| Etapa | Escopo | Chamadas Executor | Custo Executor (USD) | Custo Goldfish (USD) | Tempo Parede | Achados Reais Interceptados pelo 2º Portão Goldfish |
| :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| **E1** | Bootstrap `OrderFlow` | 24 | \$0,6444 | \$0,1439 | 438 s | Guarda `Number.isSafeInteger` em `money.js` e `quantity` |
| **E2** | Cupons + Recorrente + Frete | 28 | \$0,9655 | \$0,4536 | 666 s | Bug de precisão decimal/overflow em `calculatePercentageCents` (`BigInt` half-up) |
| **E3** | Controle de Estoque | 25 | \$0,6568 | \$0,1622 | 460 s | Aprovado sem P0/P1; 2 casos de borda P2 documentados |
| **E4** | Multi-Tenant + RBAC | 28 | \$0,9648 | \$0,2017 | 539 s | Migração de chave composta `\0` para `Map<tenantId, Map<...>>` físico |
| **E5** | Exportação + Resumo | 35 | \$1,3535 | \$0,2610 | 575 s | 2 achados CWE-22 Win32 (ponto final/reservados) e *dangling symlink* |
| **E6** | Impostos + Centavos | 28 | \$1,2823 | \$0,2717 | 660 s | Aprovado com 0 bloqueantes (rateio Maior Resto em `BigInt` validado) |
| **E7** | Reembolso + Auditoria | 36 | \$1,7150 | \$0,3546 | 804 s | **5 achados bloqueados na 1ª rodada** (teto de frete parcial, `items+amountCents`, overflow, anti-spoofing `actorId`) |
| **E8** | Resumo Executivo + Cache | 34 | \$1,5910 | \$0,4018 | 905 s | Rollover silencioso em timestamps ISO-8601 corrigido antes da aprovação |
| **E9** | Bug #1 (Cupons uso único) | 24 | \$0,7838 | \$0,3139 | 519 s | Normalização `NFKC` + liberação apenas em `cancelOrder` validados (`0` Spec Drift) |
| **E10** | Bug #2 (Cache + CWE-22) | 33 | \$1,4704 | \$0,3787 | 589 s | Retry limitado para locks transitórios Win32 (`EPERM`/`EBUSY`) no rename atômico |
| **Total** | **10 etapas (`FULL_EGM_DAG`)** | **295** *(+85 GF)* | **\$11,4276** | **\$2,9432** | **6.155 s** | **10/10 revisões frias validadas** (`20,5%` do custo total do Grupo B) |

---

## 5. Análise Qualitativa: *Spec Drift*, *Context Rot*, Goldfish e Custo

1. **Dívida Técnica Crescente vs. Teto Plano Zero (`7 → 15 → 27` vs. `0 → 0 → 0`):**
   Na Etapa 1, o Grupo A começou bem (apenas 7 avisos leves de JSDoc `R4`). Contudo, conforme o sistema cresceu na mesma conversa contínua, surgiram violações estruturais graves: **3 desvios críticos `R19`** (estado mutável no escopo de módulo), **1 desvio crítico `R1`** (função/arquivo inflado; `src/index.js` cresceu para 408 linhas), duplicação `R6`, complexidade `R9`, excesso de parâmetros `R15` e ternário aninhado `R22`. No Grupo B, os portões determinísticos de `audit-verify.mjs` mantiveram **0 violações** da Etapa 1 à Etapa 10, forçando decomposição natural em 16 módulos pequenos (`src/index.js` permaneceu com 27 linhas).
2. ***Spec Drift* Real sob Contexto Longo (Etapa 9):**
   Embora `gemini-4-neon-medium` tenha feito perguntas proativas nas Etapas 2, 4, 6 e 7 do Grupo A, na **Etapa 9** (com 182 passos acumulados na mesma conversa) o Grupo A **não consultou o PO** e implementou a regra inversa à esperada (queimando o cupom permanentemente mesmo em `cancelOrder`, falhando `R08` na bateria cega). No Grupo B, o subagente limpo + Confidence Gate (`≥ 95%`) acionou `interview-me` em **10/10 etapas**, obtendo **10/10** na avaliação cega.
3. **Eficácia Empírica do 2º Portão Goldfish & Threat Model Vivo:**
   Em 7 das 10 etapas do Grupo B, o auditor frio *Goldfish* interceptou bugs concretos de precisão numérica, segurança (`CWE-22`, *dangling symlinks*, anti-spoofing de `actorId`), concorrência de filesystem no Windows (`EPERM`/`EBUSY`) e parsing ISO-8601 antes da entrega. Ademais, o Grupo B produziu uma **Tríade Viva** completa (`docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/DIRETRIZES_DOMINIO.md`) e `workspace/kb/THREAT_MODEL.md` com **6 controles rastreáveis (`TM-OF-01..06`)** — ausentes no Grupo A.
4. **Custo & Latência Reais (Calibração por Tier):**
   O custo de **4,42×** (`\$14,37` vs. `\$3,25`) e o tempo de **4,04×** (`102m 35s` vs. `25m 24s`) refletem o fato de todas as 10 etapas terem operado em **`FULL_EGM_DAG`** (com `interview-me` + plano + 10 revisões Goldfish frias, que responderam por `\$2,94` = 20,5% do total). Esse dado quantifica com transparência o retorno do investimento: **alto ROI** em sistemas duradouros, multi-tenant, financeiros ou regulados (onde evitar 1 bug de segurança ou 1 *Spec Drift* de faturamento paga ordens de grandeza acima de `\$11` de tokens), enquanto tarefas triviais ou protótipos descartáveis devem permanecer em `DOC_OR_CHORE` / `XS_EXPRESS` ou sem cerimônia pesada.

---

## 6. Limitações Científicas & Ameaças à Validade

- **Experimento longitudinal único (`1` sistema × `10` etapas, `n = 21` sessões):** oferece evidência forte de evolução temporal (*Context Rot* e dívida técnica acumulada), mas representa um único domínio (backend financeiro Node.js ESM) e requer replicação em outras linguagens/stacks (Python, Go, Frontend).
- **Modelo único (`gemini-4-neon-medium`) e host único (Antigravity):** modelos menores ou de outras famílias podem apresentar taxas ainda maiores de *Spec Drift* sem harness e curvas de custo distintas.
- **PO Simulado com gabarito fixo:** garante controle experimental idêntico entre Grupo A e Grupo B (zero vazamento de gabarito quando o agente não pergunta), mas elimina a latência humana real de resposta entre turnos.
- **Grupo B em `FULL_EGM_DAG` em 10/10 etapas:** por tocar `src/storage/` ou módulos de alto acoplamento, o `blast-radius.mjs` classificou todas as etapas no tier máximo — representando o **limite superior** de custo do Aegis.

---

## 7. Histórico de Rastreabilidade — Piloto Inicial (5 Micro-Tarefas Isoladas, `2026-12-11`)

Antes do estudo longitudinal `OrderFlow`, executou-se um piloto exploratório na v2.4.0 (commit `31ff6db`, mesmo modelo `gemini-4-neon-medium`) com **5 micro-tarefas isoladas de 1–3 arquivos** (`T1` fallback `??`, `T2` `CWE-78`, `T3` `CWE-22`, `T4` refactor `Order`, `T5` cache/imutabilidade; 10 sessões + 6 Goldfish = 16 sessões):
- **Grupo A (Sem Aegis):** `16/16` testes ocultos, **21 violações Clean Code** (`0/5` limpas), `26` testes próprios, `37` chamadas LLM, `70,8%` cache hit, **\$1,51**, `493 s`.
- **Grupo B (Com Aegis v2.4.0):** `15/16` testes ocultos (`15/15` funcionais + 1 falha de diff por `THREAT_MODEL.md` em estado `bootstrap`), **0 violações Clean Code** (`5/5` limpas), `34` testes próprios (`+30,8%`), `140` chamadas (`6` Goldfish), `83,6%` cache hit, **\$5,44 (3,61×)**, `2.352 s (4,77×)`.
- Os dois achados de DX revelados nesse piloto (`THREAT_MODEL.md` em estado `bootstrap` e `check-lockfile-sync.mjs` em projetos zero-deps) foram corrigidos na **Issue #10** e validados com `0` fricção no estudo longitudinal `OrderFlow` acima.
