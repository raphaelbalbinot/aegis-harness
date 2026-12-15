---
name: "✨ Feature / Fatia Vertical (BDD Gherkin + TDD)"
about: "Proposta de nova funcionalidade, evolução arquitetural ou fatia vertical seguindo o Aegis Harness (AGENTS.md)"
title: "feat(escopo): "
labels: ["enhancement"]
assignees: []
---
<!-- aegis:managed — NÃO edite; crie templates próprios em .github/ISSUE_TEMPLATE/ se necessário -->

## 🎯 Objetivo

Descreva de forma clara e objetiva o que será construído e por quê:

1. **Entregável / Capacidade 1:** ...
2. **Entregável / Capacidade 2:** ...

---

## 🧭 Classificação Preventiva nos 5 Eixos Técnicos (`AGENTS.md`)

- [ ] **Eixo A (Infraestrutura & Cloud Serverless):** Workers, filas assíncronas, storage, CI/CD, timeouts longos.
- [ ] **Eixo B (Segurança & Hardening / CWE):** Sanitização, autenticação, isolamento multilocatário, regras de acesso.
- [ ] **Eixo C (Lógica de Domínio & Motores Core/IA):** Regras de negócio centrais, pipelines e orquestradores.
- [ ] **Eixo D (Interface & Experiência do Usuário):** Páginas, componentes, formulários, i18n, acessibilidade WCAG 2.2 e Core Web Vitals.
- [ ] **Eixo E (Persistência & Telemetria):** Banco de dados, sincronização de estado, esquemas e observabilidade/FinOps.

---

## 📂 Arquivos Impactados & Blast Radius (`blast-radius`)

### 1. Documentação Canônica (`docs/` — Tríade Viva):
- [ ] `docs/PRD.md`
- [ ] `docs/ARCHITECTURE.md`

### 2. Código de Produção:
- `src/...` — Descrição da alteração

### 3. Testes Automatizados por Contexto de Domínio (Proibido `issue-*.test.*`):
- `tests/<dominio>/<contexto-semantico>.test.*`

---

## ⚖️ Alternativas Arquiteturais Consideradas — Boost Trade-off Matrix

| Critério | Opção A (Escolhida) | Opção B (Alternativa) |
| :--- | :--- | :--- |
| **Complexidade & Acoplamento** | ... | ... |
| **Latência & Performance** | ... | ... |
| **Custo Operacional** | ... | ... |
| **Risco de Regressão** | ... | ... |

---

## 🧪 Critérios de Aceite em Formato BDD Gherkin (1:1 com TDD)

```gherkin
Funcionalidade: [Nome da Funcionalidade]

  Cenário: [Título do Cenário 1 — Caminho Feliz / Regra Principal]
    Dado que [contexto ou estado inicial do sistema]
    Quando [ação executada, rota chamada ou função invocada]
    Então [resultado observável e verificável na asserção do teste]
    E [efeito colateral esperado, persistência, telemetria ou invariante garantida]
```

---

## ✅ Checklist Final de Verificação (`Outer Loop`)

- [ ] Documentação `docs/` sincronizada (`PRD.md`, `ARCHITECTURE.md`)
- [ ] Auditoria Clean Code Incremental (`scan-clean-code.mjs --changed`)
- [ ] Esteira Determinística Completa (`audit-verify` com saída `0`)
- [ ] 2º Portão EGM Goldfish (`node .agents/scripts/audit-verify.mjs --prepare-review --issue <ID>` + `node .agents/scripts/review.mjs --verify-goldfish`) com veredito `APROVADO`
