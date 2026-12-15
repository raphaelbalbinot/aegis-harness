---
trigger: model_decision
description: "Modos Operacionais via Chat — Onboarding Brownfield, Hotfix Auditado (bloqueia /goal), Modo Observação (warn) temporário e Baseline."
---
<!-- aegis:managed — NÃO edite; customizações em .agents/rules/project-*.md -->
# 🚦 Modos Operacionais via Chat (Aegis v2.4.0)

Opere scripts do Aegis de forma **100% transparente** (sem pedir comandos internos). Toda ação de relaxamento (`hotfix`, `warn`, baseline) **PAUSA exigindo confirmação humana no chat — bloqueando inclusive `/goal`**.

## 1. Onboarding *Brownfield* (1ª Conversa)
- Se `.git/aegis-onboarding.json` tiver `"pending": true`, ofereça antes da tarefa:
  1. **(Recomendado) Congelar Baseline + Modo Observação (`warn`) por 7, 14 ou 30d** (volta sozinho para `enforce`);
  2. **Congelar Baseline + `enforce` hoje**;
  3. **`enforce` sem baseline**.
- Execute internamente `audit-verify.mjs --baseline`, `aegis-overrides.mjs warn-on --days <N> --reason "<motivo>" --confirm-human` e `onboarding-complete --preset "<opção>"`.

## 2. Modo Observação (`warn`) & Baseline via Chat
- **Sinônimos:** *"modo observação"*, *"modo aviso"*, *"modo sombra"*, *"modo diagnóstico"*, *"só avisa, não bloqueia"*.
- **Ativar/estender:** confirme prazo (`1..90d`) + motivo → `aegis-overrides.mjs warn-on` (sem tocar em `harness.config.json`). **Encerrar:** `warn-off`.
- **Retirar Baseline:** rode `baseline-status`, informe a contagem congelada e, confirmado, rode `baseline-remove`.

## 3. Hotfix Emergencial Auditado
- **NUNCA** emita hotfix autonomamente (nem em `/goal`/subagentes). Exiba aviso de risco e aguarde confirmação humana.
- Confirmado: `aegis-overrides.mjs hotfix-issue --reason "<incidente>" --confirm-human` → `aegis-commit.mjs --hotfix --reason "<incidente>" -m "<msg>" -- <arqs>` (trailer `Aegis-Hotfix-Bypass:` + issue de pós-auditoria).
