# Plano da Nova Apresentação — Aegis Engineering Harness

Documento de especificação da nova apresentação interativa em slides web (`docs/presentation/`), preservando a apresentação anterior em `docs/keynote/`.

## Diretrizes de Design e Estrutura

- **Formato:** Página web em estilo apresentação de slides widescreen (navegação sequencial `01..12`, setas `←` / `→`, botões `Anterior` / `Próximo` e barra de progresso).
- **Sistema Visual (Hallmark v2.0):** Tema **Kiln** — editorial escuro sofisticado (`ember`) com botão para alternar modo claro (`bisque`).
- **Leitura em Duas Camadas (Público Básico + Dev Experiente):**
  - Centro do slide: narrativa acessível + **diagramas SVG limpos** (zoom progressivo).
  - Rodapé de cada slide: faixa discreta de **Camada técnica** com os identificadores reais de scripts, regras e arquivos.
- **Identidade das Etapas (Telas 04 a 09):** Cada slide de etapa exibe no topo a **caixa com o nome da etapa** destacada na trilha do ciclo de 6 etapas, seguida pelo **micro-diagrama interno** mostrando o fluxo e os loops de retorno daquela etapa.

---

## Sequência das 12 Telas

### Tela 01 — Abertura (Capa + Tese Central)
- **Conteúdo:** Título **Aegis Engineering Harness** + afirmação-chave sobre canalizar 100% da potência probabilística do LLM para dentro de trilhos determinísticos onde alucinações, regressões e dívida técnica são fisicamente bloqueadas (inspirado em Addy Osmani e Anthropic Engineering).
- **Diagrama:** `Motor Probabilístico (LLM)` → `Aegis Engineering Harness` → `Entrega Auditável`.

### Tela 02 — O Porquê (Dia 1 vs. Dia 30)
- **Conteúdo:** Por que o ciclo existe — velocidade ilusória na primeira semana (*Vibe Coding*) vs. velocidade composta e sustentável (*Aegis Harness*).
- **Diagrama:** Curva comparativa Dia 1 → Dia 30 (ponto de inflexão no Dia 7).
- **Camada técnica:** `Zero self-review bias` · `Two-Cycle Workflow` · `Travas físicas PreToolUse`.

### Tela 03 — O Mapa do Ciclo Completo (6 Etapas)
- **Conteúdo:** Diagrama panorâmico e clicável que guia a apresentação:
  1. `01 Ideação e Definição`
  2. `02 Planejamento de Implementação`
  3. `03 Construção em Fatias Isoladas`
  4. `04 Validação na Esteira Automática`
  5. `05 Auditoria a Frio`
  6. `06 Ciclo do Commit`

### Tela 04 — `[01 Ideação e Definição]`
- **Topo:** Caixa destacada `01 Ideação e Definição`.
- **Micro-diagrama:**
  `Pedido inicial` → `Entrevista de alinhamento (interview-me até ≥ 95%)` → `Refinamento condicional (idea-refine — só em features novas ou exploratórias)` → `Tríade de docs viva (PRD / Arquitetura / Regras)` *(trava: zero código enquanto debate)*.
- **Camada técnica:** `interview-me` · `idea-refine condicional` · `Regra 1.2 (zero código prematuro)` · `docs/{PRD, ARCHITECTURE, DIRETRIZES}.md`.

### Tela 05 — `[02 Planejamento de Implementação]`
- **Topo:** Caixa destacada `02 Planejamento de Implementação`.
- **Micro-diagrama:**
  `Mapa de impacto (XS vs. DAG + Mantis se sensível)` → `Reserva de arquivos` → `Mapa de Confiança (≥ 95%)` *(se `< 95%`, volta para Etapa 01)* → `Plano + Gherkin (Dado/Quando/Então)` → `1º Auditor a frio (GF-01..N)` *(se `❓ Requer decisão humana`, bloqueia e volta para Etapa 01)* → `Alocação nas Fatias DAG` → `Aprovação humana`.
- **Camada técnica:** `blast-radius` · `mantis-advise` · `plan-collision register` · `Confidence Gate ≥ 95%` · `BDD Gherkin` · `1º Portão Goldfish (veto físico ❓ Requer decisão humana)`.

### Tela 06 — `[03 Construção em Fatias Isoladas]`
- **Topo:** Caixa destacada `03 Construção em Fatias Isoladas`.
- **Micro-diagrama:**
  `Fatia + Trava de escopo (SHA-256)` → `Teste Gherkin (Red → Green → Refactor)` ⇄ *(2 falhas → escalona modelo)* → `Verificação de fronteira` *(reverte se tocar fora da lista)*.
- **Camada técnica:** `dag-slice-orchestrator` · `Hard Sandbox SHA-256` · `snapshot-slice / verify-slice` · `Inner Loop TDD` · `Retry Escalation`.

### Tela 07 — `[04 Validação na Esteira Automática]`
- **Topo:** Caixa destacada `04 Validação na Esteira Automática`.
- **Micro-diagrama:**
  `12 Portões (tipos, arquitetura, testes, código morto)` → `22 Regras de Código Limpo` → `Mantis Diário (Alarme de Porta Nova + Protocolo de Vacina Permanente)` → `Esteira Verde (grava carimbo)` — *(se qualquer portão falhar, bloqueia o avanço e **volta para a Etapa 03** para correção)*.
- **Camada técnica:** `audit-verify.{mjs,py}` · `ast-grep` · `knip` · `CRAP < 10` · `aegis-surface-hash` · `Threat-to-Vaccine (TM-*)`.

### Tela 08 — `[05 Auditoria a Frio]`
- **Topo:** Caixa destacada `05 Auditoria a Frio`.
- **Micro-diagrama:**
  `Dossiê automático (BDD + alterações + TM-* e vacinas + AST/CRAP)` → `2º Auditor a frio (memória zero)` → `Veredito objetivo` ⇄ *(volta para ajuste se reprovar)* → `Carimbo de aprovação`.
- **Camada técnica:** `2º Portão Goldfish` · `review.mjs` · `.git/aegis-gate-stamp.json`.

### Tela 09 — `[06 Ciclo do Commit]`
- **Topo:** Caixa destacada `06 Ciclo do Commit`.
- **Micro-diagrama:**
  `Autorização expressa do usuário` → `Guarda automático confere esteira + carimbo` → `Seleção cirúrgica (só arquivos do plano)` → `Commit salvo` → `Liberação da reserva`.
- **Camada técnica:** `Regra 1.1 (zero commit proativo)` · `aegis-hook-guard.{mjs,py}` · `git diff --cached` · `staging cirúrgico` · `plan-collision release`.

### Tela 10 — Por Baixo do Capô: Como Vive no Repositório (7 Blocos)
- **Conteúdo:** Mostra que não é servidor nem caixa-preta — são 7 blocos de arquivos e scripts locais que se integram dentro do projeto:
  1. **Constituição e Regras** (`AGENTS.md` + `.agents/rules/*.md`)
  2. **Documentação Viva** (`docs/PRD`, `ARCHITECTURE`, `DIRETRIZES`, `THREAT_MODEL`)
  3. **Skills do Aegis — Núcleo** *(4 skills próprias: Goldfish, DAG, Clean Code 22/22, MCP)*
  4. **Skills de Ecossistema — Comunidade** *(56 skills de repositórios externos: Addy Osmani, Mantis, Archify, Modern Web, Hallmark — com fallback offline)*
  5. **Motores Determinísticos** (`scripts/`: `blast-radius`, `plan-collision`, `audit-verify`, `review`)
  6. **Estado e Carimbos** (`.git/active-plans.json` + `.git/aegis-gate-stamp.json`)
  7. **Fiscais de Execução** (`.agents/hooks.json` + `aegis-hook-guard`)

### Tela 11 — Portabilidade Universal (Sem Lock-in)
- **Conteúdo:** Por ser baseado em arquivos abertos e scripts leves, funciona em qualquer assistente de IA e linguagem.
- **Diagrama:** `Constituição Única (< 22 KB)` → `8+ Assistentes (Antigravity, Claude Code, Codex, Kiro, Amazon Q, Cursor, Windsurf, Copilot)` + `Motor Dual Node/Python (TS, Python, Go, PHP, Java, Rust)`.

### Tela 12 — Fechamento & Próximo Passo
- **Conteúdo:** Resumo visual do ciclo de 6 etapas + comando de inicialização (`node bin/init-harness.mjs --agent all`) + link para a trilha teórica (`walkinglabs/learn-harness-engineering`) + botão para recomeçar a apresentação.
