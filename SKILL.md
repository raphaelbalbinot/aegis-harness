---
name: aegis-harness
description: Instala e configura automaticamente o Aegis Engineering Harness v2.1 (Motor Unificado Node.js >= 20 com 2 analisadores AST Python condicionais para projetos Python/políglotas, Arquitetura Constitucional Hub & Spoke AGENTS.md < 22 KB + Seção 0 Universal Multi-Agent Routing para 8+ IDEs, Tríade docs/, Padrão EGM Elephant-Goldfish Universal com Protocolo Semáforo + bloqueio físico de BDD Gherkin em aegis-hook-guard.mjs, Auto-Imunização Mantis com Alarme de Porta Nova aegis-surface-hash + Vacina Permanente Threat-to-Vaccine em audit-verify.mjs, 81 Agent Skills em 15 Hubs incluindo `database-hub`, `engineering-craft`, `skill-studio`, Hallmark v2.0 e deep-research, suporte políglota para 10 linguagens e flag --upgrade). Use quando o usuário pedir "instale o aegis-harness", "inicialize meu harness neste projeto" ou "atualize o engineering harness aqui".
---

# 🛡️ Aegis Harness — Inicializador Políglota de Governança & Skills

Esta skill instala o **Aegis Engineering Harness** em qualquer repositório (TypeScript/JavaScript, Python, Go, Rust, Java/Kotlin ou C#).

## Como Executar a Instalação Automática

1. **Executar o Bootstrapper Políglota (com Auto-Detecção ou Flag `--agent`):**
   Rode o comando abaixo apontando `--target` para a raiz do projeto atual do usuário e informando a ferramenta agêntica (`--agent antigravity`, `--agent claude`, `--agent codex` ou `--agent all`; se omitido, o bootstrapper auto-detecta pela pasta `.gemini`/`.agents`/`.claude`):
   ```powershell
   node "C:\Users\s023319089\Documents\Projetos\aegis-harness\bin\init-harness.mjs" --target "." --agent antigravity
   ```
   *(Se o repositório estiver clonado em `~/.gemini/config/skills/aegis-harness`, use `~/.gemini/config/skills/aegis-harness/bin/init-harness.mjs`).*

2. **O que o Bootstrapper faz sozinho:**
   - **Auto-Detecção Cirúrgica de Host Agêntico (`detectAgentHost`):** Quando `--agent antigravity` (ou `--agent codex`) é utilizado ou auto-detectado via `.gemini`/`.agents`/`.agent`, cria apenas `AGENTS.md`, `.agents/skills/`, `.agents/hooks.json` e `scripts/` — **sem poluir o repositório com `CLAUDE.md` nem `.claude/agents/`**. Quando `--agent claude` ou `--agent all` é solicitado, instala também a ponte `CLAUDE.md` + `.claude/agents/{goldfish-auditor,slice-executor}.md`.
   - **Detecção Automática de Stack:** Inspeciona `package.json`, `tsconfig.json`, `pyproject.toml`, `go.mod`, `Cargo.toml` ou `pom.xml`, além das pastas de código (`src/`, `app/`, `pkg/`) para inferir a linguagem, frameworks e domínios de teste semânticos.
   - **Upstream-First com Local Snapshot Fallback:** Tenta baixar a versão mais recente das skills públicas no GitHub (`addyosmani/agent-skills`, `addyosmani/web-quality-skills`, `tt-a1i/archify`, `google/mantis`) e cai automaticamente para o cache local (`skills/fallback-cache/`) se estiver offline ou sob proxy restrito.
   - **Instalação das Skills & Consolidação `Mantis Hub-Skill`:** Instala `using-agent-skills`, `egm-goldfish-review` (Duplo Portão EGM com Protocolo Semáforo), `dag-slice-orchestrator` (Orquestração Reativa por Grafo DAG de Fatias com `Single-Execution Gate Protocol`, Hard Sandbox `snapshot-slice`/`verify-slice` e Roteamento de 3 Tiers `flash`/`inherit`/`pro`), `clean-code-audit` (22 regras + scanner AST), `skill-studio` (`skill-creator` + validação automática `SkillSpector`/semântica), `database-hub` (PostgreSQL `timescale/pg-aiguide`, MariaDB, MySQL, Prisma, Firebase), `safe-anything`, `deep-research`, `archify` (5 abas 3D) e a suíte defensiva Mantis consolidada em `mantis-advise` + `mantis-meta-agent` (`references/`).
   - **Geração da Constituição *Hub & Spoke* (`AGENTS.md` `< 22 KB` + `.agents/rules/` + Tríade `docs/`) e Motores (`scripts/`):** Cria `AGENTS.md` na raiz (com a **Seção 0 Universal Multi-Agent Routing** para **Antigravity, AWS Kiro, Amazon Q, Claude Code, Codex, Cursor, Windsurf e Copilot**, respeitando o teto de `22.000 bytes` por arquivo de regra), instala `.agents/hooks.json` + `scripts/aegis-hook-guard.mjs` (Protocolo Semáforo `RequestFeedback: false -> true` e carimbo `.git/aegis-gate-stamp.json`), gera `workspace/kb/THREAT_MODEL.md` (`aegis-surface-hash`), os modelos de `docs/PRD.md`, `docs/ARCHITECTURE.md` e `docs/DIRETRIZES_DOMINIO.md`, `harness.config.json` e instala o motor unificado Node.js (`review.mjs`, `review-context-signals.mjs`, `audit-repo.mjs`, `plan-collision.mjs`, `blast-radius.mjs`, `audit-verify.mjs`, `living-docs-check.mjs`, `test-integrity-guard.mjs`, `mcp-config-audit.mjs`, `aegis-diff-mutator.mjs`, `check-lockfile-sync.mjs`, `check-test-naming-governance.mjs`, além dos 2 analisadores AST Python `check-architecture-boundaries.py` e `check-dead-code.py` apenas em projetos com Python).

3. **Se o Diretório Alvo Estiver Vazio (Projeto do Zero):**
   - Faça apenas **1 pergunta** ao usuário (estilo `/grill-me`): qual será a linguagem/framework principal, os módulos de domínio do novo sistema e qual ferramenta agêntica o projeto utiliza (`antigravity` por padrão no Antigravity, ou `claude`/`codex`/`all`), e em seguida rode o `init-harness.mjs --target "." --agent <escolha>`.
