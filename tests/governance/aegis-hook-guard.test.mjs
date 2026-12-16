// @ts-check
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DELETED_BLOB_SHA,
  MAX_ONDEMAND_RULE_FILE_BYTES,
  MAX_RULE_FILE_BYTES,
  checkRuleFilesBudget,
  checkSkillsFrontmatterBudget,
  computeWorkspaceBlobMap,
  diagnoseParallelIssueBlocker,
  evaluatePreToolUseHook,
  recordGateStamp,
  resolveGitDir,
  resolveRepoRoot,
} from '../../templates/scripts/aegis-hook-guard.mjs';
import { computeIssueFinOpsMarkdown } from '../../templates/scripts/aegis-finops-telemetry.mjs';
import { createShellCommandGuard } from '../../templates/scripts/aegis-shell-guard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

function createTempWorkspace() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-hook-guard-'));
  fs.mkdirSync(path.join(tmpDir, '.git'), { recursive: true });
  return tmpDir;
}

describe('aegis-hook-guard.mjs — Guardrail Determinístico Nativo (GF-01, GF-02, GF-03, GF-04)', () => {
  it('Cenário 1: valida orçamento estrito (< 22 KB) e estrutura compacta de templates/AGENTS.template.md', () => {
    const tplPath = path.join(REPO_ROOT, 'templates', 'AGENTS.template.md');
    const tplBytes = fs.statSync(tplPath).size;
    assert.ok(
      tplBytes <= MAX_RULE_FILE_BYTES,
      `templates/AGENTS.template.md (${tplBytes} B) deve ter <= ${MAX_RULE_FILE_BYTES} B`
    );
    const MAX_COMPACT_CONSTITUTION_BYTES = 5200;
    const tplText = fs.readFileSync(tplPath, 'utf8');
    assert.ok(tplBytes <= MAX_COMPACT_CONSTITUTION_BYTES, `templates/AGENTS.template.md v2 (${tplBytes} B) deve ser enxuto (<= ${MAX_COMPACT_CONSTITUTION_BYTES} B)`);
    assert.match(tplText, /## 🧭 0\. Roteamento Modular/);
    assert.match(tplText, /RequestFeedback:\s*false/);
    assert.match(tplText, /BDD Gherkin/i);
    assert.doesNotMatch(tplText, /Cloud Run/i);
    assert.doesNotMatch(tplText, /Firestore/i);
  });

  it('Cenário 1b: checkRuleFilesBudget reprova arquivo AGENTS.md ou .agents/rules/*.md acima de 22 KB', () => {
    const tmpDir = createTempWorkspace();
    try {
      fs.writeFileSync(path.join(tmpDir, 'AGENTS.md'), '# Curto\n', 'utf8');
      const okCheck = checkRuleFilesBudget(tmpDir);
      assert.equal(okCheck.ok, true);

      const rulesDir = path.join(tmpDir, '.agents', 'rules');
      fs.mkdirSync(rulesDir, { recursive: true });
      fs.writeFileSync(path.join(rulesDir, 'oversized.md'), 'A'.repeat(MAX_RULE_FILE_BYTES + 100), 'utf8');
      const failCheck = checkRuleFilesBudget(tmpDir);
      assert.equal(failCheck.ok, false);
      assert.equal(failCheck.violations.length, 1);
      assert.match(failCheck.violations[0].file, /oversized\.md/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cenário 1c: BDD-02 (ACH-02) — checkRuleFilesBudget impõe AGENTS.md <= 6 KB, módulos <= 6 KB/arq e soma cumulativa <= 22 KB', () => {
    const tmpAgents = createTempWorkspace();
    const tmpModule = createTempWorkspace();
    const tmpCumulative = createTempWorkspace();
    try {
      fs.writeFileSync(path.join(tmpAgents, 'AGENTS.md'), 'A'.repeat(6200), 'utf8');
      const agentsRes = checkRuleFilesBudget(tmpAgents);
      assert.equal(agentsRes.ok, false);
      assert.equal(agentsRes.violations.length, 1);
      assert.equal(agentsRes.violations[0].kind, 'agents_root');

      const rulesDirMod = path.join(tmpModule, '.agents', 'rules');
      fs.mkdirSync(rulesDirMod, { recursive: true });
      fs.writeFileSync(path.join(tmpModule, 'AGENTS.md'), '# Ok\n', 'utf8');
      fs.writeFileSync(path.join(rulesDirMod, 'big-mod.md'), 'B'.repeat(6200), 'utf8');
      const modRes = checkRuleFilesBudget(tmpModule);
      assert.equal(modRes.ok, false);
      assert.equal(modRes.violations.length, 1);
      assert.equal(modRes.violations[0].kind, 'rule_module');

      const rulesDirCum = path.join(tmpCumulative, '.agents', 'rules');
      fs.mkdirSync(rulesDirCum, { recursive: true });
      fs.writeFileSync(path.join(tmpCumulative, 'AGENTS.md'), 'C'.repeat(2000), 'utf8');
      for (let i = 1; i <= 5; i += 1) {
        fs.writeFileSync(path.join(rulesDirCum, `project-${i}.md`), 'D'.repeat(4500), 'utf8');
      }
      const cumRes = checkRuleFilesBudget(tmpCumulative);
      assert.equal(cumRes.ok, false);
      assert.equal(cumRes.violations.length, 1);
      assert.equal(cumRes.violations[0].kind, 'cumulative_budget');
      assert.match(cumRes.error ?? '', /22 KB/i);
    } finally {
      fs.rmSync(tmpAgents, { recursive: true, force: true });
      fs.rmSync(tmpModule, { recursive: true, force: true });
      fs.rmSync(tmpCumulative, { recursive: true, force: true });
    }
  });

  it('Cenário 1d: BDD-02 — checkRuleFilesBudget separa always-on (<= 22 KB) de on-demand (trigger: model_decision|glob <= 8 KB/arq)', () => {
    const tmpOk = createTempWorkspace();
    const tmpOverOnDemand = createTempWorkspace();
    const tmpBypassAgents = createTempWorkspace();
    try {
      const rulesOk = path.join(tmpOk, '.agents', 'rules');
      fs.mkdirSync(rulesOk, { recursive: true });
      fs.writeFileSync(path.join(tmpOk, 'AGENTS.md'), 'A'.repeat(5000), 'utf8');
      for (let i = 1; i <= 5; i += 1) {
        const header = i % 2 === 0
          ? '---\ntrigger: "glob" # css/tsx\n---\n'
          : '\uFEFF---\r\ntrigger: model_decision\r\n---\r\n';
        fs.writeFileSync(path.join(rulesOk, `mod-${i}.md`), `${header}${'M'.repeat(6500)}`, 'utf8');
      }
      const okRes = checkRuleFilesBudget(tmpOk);
      assert.equal(okRes.ok, true, `Múltiplos on-demand <= 8 KB somando > 22 KB devem passar: ${okRes.error ?? ''}`);
      assert.equal(okRes.alwaysOnBytes, 5000);
      assert.ok(okRes.bytes > MAX_RULE_FILE_BYTES);
      assert.equal(okRes.maxOnDemandBytes, MAX_ONDEMAND_RULE_FILE_BYTES);

      const rulesOver = path.join(tmpOverOnDemand, '.agents', 'rules');
      fs.mkdirSync(rulesOver, { recursive: true });
      fs.writeFileSync(path.join(tmpOverOnDemand, 'AGENTS.md'), '# Ok\n', 'utf8');
      fs.writeFileSync(
        path.join(rulesOver, 'huge-ondemand.md'),
        `---\ntrigger: model_decision\n---\n${'X'.repeat(MAX_ONDEMAND_RULE_FILE_BYTES + 100)}`,
        'utf8',
      );
      const overRes = checkRuleFilesBudget(tmpOverOnDemand);
      assert.equal(overRes.ok, false);
      assert.equal(overRes.violations.length, 1);
      assert.equal(overRes.violations[0].kind, 'rule_module_ondemand');
      assert.match(overRes.error ?? '', /8 KB/i);

      // GF-02: AGENTS.md nunca pode virar on-demand mesmo com frontmatter trigger: model_decision
      fs.writeFileSync(
        path.join(tmpBypassAgents, 'AGENTS.md'),
        `---\ntrigger: model_decision\n---\n${'Z'.repeat(6200)}`,
        'utf8',
      );
      const bypassRes = checkRuleFilesBudget(tmpBypassAgents);
      assert.equal(bypassRes.ok, false);
      assert.equal(bypassRes.violations[0].kind, 'agents_root');
    } finally {
      fs.rmSync(tmpOk, { recursive: true, force: true });
      fs.rmSync(tmpOverOnDemand, { recursive: true, force: true });
      fs.rmSync(tmpBypassAgents, { recursive: true, force: true });
    }
  });

  it('Cenário 4a: write_file em implementation_plan.md com RequestFeedback: false (rascunho frio) é permitido', () => {
    const res = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: {
          Path: 'C:/tmp/brain/123/implementation_plan.md',
          Content: '# Rascunho Frio\nSem Goldfish ainda.',
          ArtifactMetadata: { RequestFeedback: false, Summary: 'Draft', UserFacing: true },
        },
      },
    });
    assert.equal(res.decision, 'allow');
  });

  it('Cenário 4b: write_file em implementation_plan.md com RequestFeedback: true SEM tabela Goldfish é BLOQUEADO (deny)', () => {
    const res = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: {
          Path: 'C:/tmp/brain/123/implementation_plan.md',
          Content: '# Plano Sem Goldfish\n## 🎯 Confidence Gate (≥ 95%)\n- Escopo e arquitetura: 100%\n\n## Cenários BDD\nDado X Quando Y Então Z\n',
          ArtifactMetadata: { RequestFeedback: true, Summary: 'Ready', UserFacing: true },
        },
      },
    });
    assert.equal(res.decision, 'deny');
    assert.match(res.reason ?? '', /Cold Spec Review/i);
  });

  it('Cenário 4c: edit_file parcial em implementation_plan.md com RequestFeedback: true simula arquivo no disco (GF-02)', () => {
    const tmpDir = createTempWorkspace();
    const planFile = path.join(tmpDir, 'implementation_plan.md');
    try {
      // Caso 1: Arquivo no disco já tem Confidence Gate + Gherkin + relatório Goldfish e o edit_file só altera o topo
      fs.writeFileSync(
        planFile,
        '# Plano\nStatus: DRAFT\n\n## 🎯 Confidence Gate (≥ 95%)\n- Escopo: 98%\n\n## Cenários Gherkin\nDado X Quando Y Então Z\n\n## Acervo Documental\n- Avaliado\n\n## 🐠 Relatório Cold Spec Review (EGM Goldfish)\n| **GF-01** | Cat | Achado | OK | Proceed |\n',
        'utf8'
      );
      const allowRes = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'edit_file',
          args: {
            Path: planFile,
            Target: 'Status: DRAFT',
            Replacement: 'Status: APPROVED',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Approved', UserFacing: true },
          },
        },
      });
      assert.equal(allowRes.decision, 'allow', 'Deve permitir edit_file quando o arquivo resultante contém GF-01');

      // Caso 2: Arquivo no disco NÃO tem relatório Goldfish e o edit_file também não o adiciona
      fs.writeFileSync(planFile, '# Plano\nStatus: DRAFT\n', 'utf8');
      const denyRes = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'edit_file',
          args: {
            Path: planFile,
            Target: 'Status: DRAFT',
            Replacement: 'Status: READY_WITHOUT_GF',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Bad', UserFacing: true },
          },
        },
      });
      assert.equal(denyRes.decision, 'deny', 'Deve bloquear edit_file quando o arquivo resultante não contém GF-01');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cenário 5: run_command com git commit exige carimbos merged auditVerifyPassedAt e reviewDossierGeneratedAt (GF-03)', () => {
    const tmpDir = createTempWorkspace();
    try {
      // 1. Sem carimbo algum -> deny
      const noStampRes = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'git commit -m "feat(core): test (#1)"' },
        },
      });
      assert.equal(noStampRes.decision, 'deny');

      // 2. Apenas auditVerifyPassedAt gravado (sem review) -> deny
      recordGateStamp(tmpDir, 'auditVerifyPassedAt');
      const halfStampRes = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'git commit -m "feat(core): test (#1)"' },
        },
      });
      assert.equal(halfStampRes.decision, 'deny');

      // 3. Apenas reviewDossierGeneratedAt sem goldfishApprovedAt -> deny (Anti-Teatro 2º Goldfish)
      recordGateStamp(tmpDir, 'reviewDossierGeneratedAt');
      const noGoldfishRes = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'git commit -m "feat(core): test (#1)"' },
        },
      });
      assert.equal(noGoldfishRes.decision, 'deny');
      assert.match(noGoldfishRes.reason ?? '', /goldfishApprovedAt/i);

      // 4. Merge JSON com goldfishApprovedAt -> allow!
      recordGateStamp(tmpDir, 'goldfishApprovedAt');
      const fullStampRes = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'run_command',
          args: { CommandLine: 'git commit -m "feat(core): test (#1)"' },
        },
      });
      assert.equal(fullStampRes.decision, 'allow');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cenário 6: v2 exige Gherkin + interview-me + resumo enxuto, bloqueia git commit -a e libera Fast-Path Tier 0 no plano', () => {
    const tplText = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'AGENTS.template.md'), 'utf8');
    assert.match(tplText, /interview-me/i, 'AGENTS.template.md deve acionar interview-me para dúvidas de requisito');
    assert.match(tplText, /BDD Gherkin/i, 'AGENTS.template.md deve exigir Gherkin em 100% dos planos');
    assert.match(tplText, /resumo executivo/i, 'AGENTS.template.md deve exigir resumo executivo no chat');
    assert.match(tplText, /Confidence Gate.*95%/i, 'AGENTS.template.md deve exigir Confidence Gate >= 95%');

    const tmpDir = createTempWorkspace();
    try {
      const commitAllDeny = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -am "feat: bypass"' } },
      });
      assert.equal(commitAllDeny.decision, 'deny', 'git commit -a deve ser bloqueado');

      fs.writeFileSync(
        path.join(tmpDir, '.git', 'aegis-gate-stamp.json'),
        JSON.stringify({
          blastRadiusEvaluation: {
            planGoldfishRequired: false,
            codeGoldfishRequired: true,
            ceremonyTier: 'XS_EXPRESS',
            evaluatedFiles: ['src/utils/math.ts'],
            evaluatedAt: Date.now(),
          },
        }),
        'utf8'
      );
      const fastPathWithoutGf = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(tmpDir, 'implementation_plan.md'),
            Content: '# Plano Tier 0\n## 🎯 Confidence Gate (≥ 95%)\n- Escopo isolado: 100%\n\n## Cenários Gherkin\nDado X Quando Y Então Z',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Tier 0', UserFacing: true },
          },
        },
      });
      assert.equal(fastPathWithoutGf.decision, 'allow', 'BDD-05: XS_EXPRESS com Confidence >= 95% + Gherkin dispensa 1º Goldfish');

      const missingGherkinDeny = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(tmpDir, 'implementation_plan.md'),
            Content: '# Plano Sem Gherkin\n## 🎯 Confidence Gate (≥ 95%)\n- Escopo isolado: 100%\n## 🐠 Relatório Cold Spec Review\n| GF-01 | OK |\n',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Sem Gherkin', UserFacing: true },
          },
        },
      });
      assert.equal(missingGherkinDeny.decision, 'deny', 'Deve bloquear RequestFeedback: true sem cláusulas Dado/Quando/Então mesmo em XS_EXPRESS');
      assert.match(missingGherkinDeny.reason ?? '', /Gherkin/i);

      const fastPathWithGf = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(tmpDir, 'implementation_plan.md'),
            Content: '# Plano XS_EXPRESS (Tier 0)\n## 🎯 Confidence Gate (≥ 95%)\n- Escopo isolado: 100%\n## Cenários Gherkin\nDado X Quando Y Então Z\n## 🐠 Relatório Cold Spec Review\n| GF-01 | OK |\n',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Tier 0', UserFacing: true },
          },
        },
      });
      assert.equal(fastPathWithGf.decision, 'allow', 'XS_EXPRESS com Confidence Gate >= 95% + Gherkin deve liberar RequestFeedback: true');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cenário 9: Confidence Gate (>= 95%) bloqueia RequestFeedback: true sem seção ou com qualquer ponto < 95% mesmo em XS_EXPRESS', () => {
    const tmpDir = createTempWorkspace();
    try {
      fs.writeFileSync(
        path.join(tmpDir, '.git', 'aegis-gate-stamp.json'),
        JSON.stringify({
          blastRadiusEvaluation: {
            planGoldfishRequired: false,
            codeGoldfishRequired: true,
            ceremonyTier: 'XS_EXPRESS',
            evaluatedFiles: ['src/utils/math.ts'],
            evaluatedAt: Date.now(),
          },
        }),
        'utf8'
      );

      // 1. Sem seção Confidence Gate -> deny mesmo em XS_EXPRESS
      const missingGate = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(tmpDir, 'implementation_plan.md'),
            Content: '# Plano XS_EXPRESS\n## Cenários Gherkin\nDado X Quando Y Então Z',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Tier 0', UserFacing: true },
          },
        },
      });
      assert.equal(missingGate.decision, 'deny');
      assert.match(missingGate.reason ?? '', /Confidence Gate/i);

      // 2. Com item 85% (< 95%) -> deny
      const lowPct = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(tmpDir, 'implementation_plan.md'),
            Content: '# Plano\n## 🎯 Confidence Gate (≥ 95%)\n- Etapa 1: 100%\n- Etapa 2 (GPU L4): 85%\n',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Low', UserFacing: true },
          },
        },
      });
      assert.equal(lowPct.decision, 'deny');
      assert.match(lowPct.reason ?? '', /85%/);

      // 3. Com texto literal "< 95%" -> deny
      const literalLt = evaluatePreToolUseHook({
        cwd: tmpDir,
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(tmpDir, 'implementation_plan.md'),
            Content: '# Plano\n## 🎯 Confidence Gate (≥ 95%)\n- Etapa 2: < 95% (em aberto)\n',
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Open', UserFacing: true },
          },
        },
      });
      assert.equal(literalLt.decision, 'deny');
      assert.match(literalLt.reason ?? '', /< 95%/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cenário 7: diagnoseParallelIssueBlocker detecta arquivo de outra Issue paralela em schemas Node e Python sem auto-colisão (GF-09, GF-10)', () => {
    const tmpDir = createTempWorkspace();
    const plansPath = path.join(tmpDir, '.git', 'active-plans.json');
    try {
      // 1. Apenas 1 issue ativa e currentIssueId vazio -> NÃO deve acusar falso positivo (GF-10)
      fs.writeFileSync(
        plansPath,
        JSON.stringify({ plans: { '29': { issue: '29', files: ['src/my-file.ts'] } } }),
        'utf8'
      );
      const singleNoId = diagnoseParallelIssueBlocker(tmpDir, 'FAIL src/my-file.ts', '');
      assert.equal(singleNoId.blockedByParallelIssue, false);

      // 2. Duas issues no schema Node (plans) -> detecta bloqueio pela Issue #30
      fs.writeFileSync(
        plansPath,
        JSON.stringify({
          plans: {
            '29': { issue: '29', files: ['src/issue29.ts'] },
            '30': { issue: '30', files: ['tests/audio/test_production_acoustic_auditor.py'] },
          },
        }),
        'utf8'
      );
      const nodeCol = diagnoseParallelIssueBlocker(
        tmpDir,
        'AssertionError in tests/audio/test_production_acoustic_auditor.py:42',
        '29'
      );
      assert.equal(nodeCol.blockedByParallelIssue, true);
      assert.deepEqual(nodeCol.conflictingIssues, ['30']);
      assert.match(nodeCol.banner, /BLOQUEIO POR ISSUE PARALELA EM ANDAMENTO/);

      // 3. Schema Python top-level (awencanto GF-09) -> detecta bloqueio pela Issue #31
      fs.writeFileSync(
        plansPath,
        JSON.stringify({
          slices: {},
          '29': { issue: '29', files: ['AGENTS.md'] },
          '31': { issue: '31', files: ['app/services/localized_acoustic_auditor.py'] },
        }),
        'utf8'
      );
      const pyCol = diagnoseParallelIssueBlocker(
        tmpDir,
        '[R14] app\\services\\localized_acoustic_auditor.py:129',
        '29'
      );
      assert.equal(pyCol.blockedByParallelIssue, true);
      assert.deepEqual(pyCol.conflictingIssues, ['31']);
      assert.deepEqual(pyCol.matchedFiles, ['app/services/localized_acoustic_auditor.py']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cenário 8: computeIssueFinOpsMarkdown gera Tabela 1 por Fase e Tabela 2 filtrando apenas modelos utilizados (calls > 0, sem Tabela 3 — GF-13, GF-14)', () => {
    const sampleSteps = [
      {
        type: 'PLANNER_RESPONSE',
        phase: 'DEFINE & PLAN',
        model: 'gemini-4-argon-low',
        input_tokens: 10000,
        cache_read_tokens: 200000,
        output_tokens: 2000,
      },
      {
        type: 'PLANNER_RESPONSE',
        phase: 'BUILD',
        model: 'gemini-4-hydrogen',
        input_tokens: 20000,
        cache_read_tokens: 400000,
        output_tokens: 5000,
      },
      {
        type: 'PLANNER_RESPONSE',
        phase: 'REVIEW',
        model: 'gemini-4-argon-low',
        input_tokens: 5000,
        cache_read_tokens: 100000,
        output_tokens: 1000,
      },
    ];

    const markdown = computeIssueFinOpsMarkdown(sampleSteps);
    assert.match(markdown, /## 💰 Telemetria FinOps da Entrega/);
    assert.match(markdown, /DEFINE & PLAN/);
    assert.match(markdown, /BUILD/);
    assert.match(markdown, /REVIEW/);
    assert.match(markdown, /TOTAL DESTA ISSUE/);
    assert.match(markdown, /gemini-4-hydrogen/);
    assert.match(markdown, /gemini-4-argon-low/);
    assert.doesNotMatch(
      markdown,
      /gemini-4-carbon/,
      'Modelos com 0 chamadas (gemini-4-carbon) NÃO devem aparecer na Tabela 2 (GF-14)'
    );
    assert.doesNotMatch(markdown, /Últimas 5 Horas/i, 'Não deve existir Tabela 3 de janela renovável');
  });

  it('Cenário 10: Multi-IDE (Claude Code Write/Bash, OpenCode) + F-07 Guardrail Protection + GF-06 Deleted Blobs', async () => {
    const { execFileSync } = await import('node:child_process');
    const { buildOpenCodeHookPayload } = await import('../../templates/opencode/plugins/aegis-hook-guard.mjs');

    // 1. Claude Code Write sem GF-01 -> hookSpecificOutput.permissionDecision = deny
    const claudeDeny = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      tool_name: 'Write',
      tool_input: {
        file_path: 'C:/tmp/implementation_plan.md',
        content: '# Plano Final\n## 🎯 Confidence Gate (≥ 95%)\n- Item: 100%\n',
      },
    });
    assert.equal(claudeDeny.decision, 'deny');
    assert.equal(claudeDeny.hookSpecificOutput?.permissionDecision, 'deny');

    // 2. Claude Code Bash com --no-verify -> decision = deny
    const claudeBashDeny = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      tool_name: 'Bash',
      tool_input: { command: 'git -C . commit --no-verify -m "feat: bypass"' },
    });
    assert.equal(claudeBashDeny.decision, 'deny');
    assert.equal(claudeBashDeny.hookSpecificOutput?.permissionDecision, 'deny');

    // 3. Mensagem citada mencionando "git commit -a" em outro comando ou commit NÃO causa falso positivo de flag -a
    const echoAllow = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: { name: 'run_command', args: { CommandLine: 'echo "never run git commit -a"' } },
    });
    assert.equal(echoAllow.decision, 'allow');

    // 4. Proteção F-07 contra sobrescrita autônoma de harness.config.json e .agents/hooks.json
    const guardrailDeny = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: { name: 'write_file', args: { Path: 'C:/proj/harness.config.json', Content: '{}' } },
    });
    assert.equal(guardrailDeny.decision, 'deny');

    // 5. OpenCode multiedit + âncora de rascunho apenas nas 5 primeiras linhas (F-13, F-29, BDD-07)
    const openCodePayload = buildOpenCodeHookPayload(
      REPO_ROOT,
      { tool: 'multiedit' },
      { args: { filePath: 'implementation_plan.md', edits: [{ oldString: 'a', newString: '\n\n\n\n\n\nStatus: DRAFT no corpo' }] } }
    );
    assert.equal(openCodePayload?.host, 'opencode');
    const openCodeMultiRes = evaluatePreToolUseHook(openCodePayload);
    assert.equal(openCodeMultiRes.decision, 'deny', 'multiedit OpenCode sem âncora de rascunho nas 5 primeiras linhas deve exigir validação completa');

    // 6. Deleção rastreada no staging (GF-06 DELETED_BLOB_SHA) + Paridade aegis-hook-guard.py
    const gitTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-del-blob-'));
    try {
      execFileSync('git', ['init'], { cwd: gitTmp, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: gitTmp, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: gitTmp, stdio: 'ignore' });
      fs.writeFileSync(path.join(gitTmp, 'obsolete.txt'), 'bye\n', 'utf8');
      execFileSync('git', ['add', '.'], { cwd: gitTmp, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: gitTmp, stdio: 'ignore' });

      execFileSync('git', ['rm', 'obsolete.txt'], { cwd: gitTmp, stdio: 'ignore' });
      fs.writeFileSync(path.join(gitTmp, 'added.txt'), 'verified line\n', 'utf8');
      execFileSync('git', ['add', 'added.txt'], { cwd: gitTmp, stdio: 'ignore' });
      recordGateStamp(gitTmp, 'planValidatedAt');
      recordGateStamp(gitTmp, 'auditVerifyPassedAt');
      recordGateStamp(gitTmp, 'reviewDossierGeneratedAt');
      recordGateStamp(gitTmp, 'goldfishApprovedAt');

      const allowDeletedCommit = evaluatePreToolUseHook({
        cwd: gitTmp,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "chore: remove obsolete"' } },
      });
      assert.equal(allowDeletedCommit.decision, 'allow', 'GF-06: deleção carimbada com DELETED_BLOB_SHA deve passar');
    } finally {
      fs.rmSync(gitTmp, { recursive: true, force: true });
    }
  });

  it('Cenário 11: veto físico do 1º Goldfish bloqueia RequestFeedback: true com "❓ Requer decisão humana" e mantém constituição enxuta', () => {
    const planWithAmbiguity = [
      '# Plano com Ambiguidade Aberta',
      '## 🎯 Confidence Gate (≥ 95%)',
      '- Escopo: 98%',
      '## Cenários BDD',
      'Dado X Quando Y Então Z',
      '## 🐠 Relatório Cold Spec Review (EGM Goldfish)',
      '| **GF-01** | UX | Fluxo indefinido | ❓ Requer decisão humana |',
    ].join('\n');

    const denyNode = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: {
          Path: 'C:/tmp/brain/123/implementation_plan.md',
          Content: planWithAmbiguity,
          ArtifactMetadata: { RequestFeedback: true, Summary: 'Ready', UserFacing: true },
        },
      },
    });
    assert.equal(denyNode.decision, 'deny');
    assert.match(denyNode.reason ?? '', /interview-me/i);

    const tplText = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'AGENTS.template.md'), 'utf8');
    const skillText = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'egm-goldfish-review', 'SKILL.md'), 'utf8');
    assert.match(tplText, /idea-refine/);
    assert.match(skillText, /Requer decisão humana/);
  });

  it('Cenário 12: Dogfooding — harness.config.json, package.json e .git/hooks/pre-commit ativos na raiz', async () => {
    const cfgPath = path.join(REPO_ROOT, 'harness.config.json');
    assert.ok(fs.existsSync(cfgPath), 'harness.config.json deve existir na raiz do aegis-harness');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    assert.equal(cfg.autoSyncStacks, false, 'autoSyncStacks deve ser false na raiz do próprio harness');
    assert.ok(Array.isArray(cfg.gates) && cfg.gates.length >= 5, 'Deve definir os gates de Test Naming, Architecture Boundaries, Dead Code, Clean Code e testes');
    const gateCmds = cfg.gates.map((g) => String(g.command ?? ''));
    assert.ok(gateCmds.some((c) => c.includes('check-test-naming-governance.mjs')), 'Deve ativar check-test-naming-governance.mjs na raiz');
    assert.ok(gateCmds.some((c) => c.includes('check-architecture-boundaries.mjs')), 'Deve ativar check-architecture-boundaries.mjs na raiz');
    assert.ok(gateCmds.some((c) => c.includes('check-dead-code.mjs')), 'Deve ativar check-dead-code.mjs na raiz');
    const allowedStarts = new Set(['node', 'npm', 'npx', 'python', 'pytest']);
    for (const gate of cfg.gates) {
      const bin = String(gate.command ?? '').trim().split(/\s+/)[0];
      assert.ok(allowedStarts.has(bin), `Executável '${bin}' deve pertencer à allowlist`);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.match(String(pkg.scripts?.precommit ?? ''), /audit-verify\.mjs/);
    assert.match(String(pkg.scripts?.['dogfood:skills'] ?? ''), /dogfood-skills\.mjs/);
    const hookPath = path.join(REPO_ROOT, '.git', 'hooks', 'pre-commit');
    if (fs.existsSync(hookPath)) {
      assert.match(fs.readFileSync(hookPath, 'utf8'), /aegis-hook-guard\.mjs --pre-commit/);
    }
    // Dogfooding 100%: constituição, rules (< 22 KB), hooks Tier 1 (Antigravity, Claude Code, Codex CLI, OpenCode) (GF-01..GF-03)
    for (const rel of ['AGENTS.md', 'CLAUDE.md', '.agents/hooks.json', '.claude/settings.json', '.opencode/plugins/aegis-hook-guard.mjs']) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, rel)), `Dogfooding 100%: ${rel} deve existir na raiz`);
    }
    assert.equal(fs.existsSync(path.join(REPO_ROOT, '.cursor', 'hooks.json')), false, 'Issue #2: .cursor/hooks.json removido');
    assert.equal(fs.existsSync(path.join(REPO_ROOT, '.kiro', 'steering', 'aegis.md')), false, 'Issue #2: .kiro/steering/aegis.md removido');
    assert.equal(checkRuleFilesBudget(REPO_ROOT).ok, true, 'Orçamento de AGENTS.md + .agents/rules/ na raiz deve respeitar < 22 KB');
    const rootHooks = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.agents', 'hooks.json'), 'utf8'));
    const hookCmd = String(rootHooks['aegis-governance-guard']?.PreToolUse?.[0]?.hooks?.[0]?.command ?? '');
    assert.equal(hookCmd, 'node ../templates/scripts/aegis-hook-guard.mjs', 'GF-02: .agents/hooks.json deve usar caminho relativo ao cwd .agents/');
    const [hookBin, ...hookArgs] = hookCmd.split(/\s+/);
    const hookExec = spawnSync(hookBin === 'node' ? process.execPath : hookBin, hookArgs, {
      cwd: path.join(REPO_ROOT, '.agents'),
      shell: false,
      input: JSON.stringify({ cwd: REPO_ROOT, toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } }),
      encoding: 'utf8',
    });
    assert.equal(hookExec.status, 0, `GF-02: .agents/hooks.json deve executar com sucesso a partir de cwd=.agents/: ${hookExec.stderr}`);
    assert.deepEqual(JSON.parse(hookExec.stdout.trim()), { decision: 'allow' }, 'GF-02: hook na raiz deve retornar {"decision":"allow"} para git status');
    const { AegisHookGuardPlugin } = await import('../../.opencode/plugins/aegis-hook-guard.mjs');
    const openCodePlugin = await AegisHookGuardPlugin({ directory: REPO_ROOT });
    assert.equal(typeof openCodePlugin['tool.execute.before'], 'function', 'GF-03: plugin OpenCode deve resolver templates/scripts/aegis-hook-guard.mjs em runtime');
    assert.match(fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8'), /^\.agents\/skills\/$/m, 'GF-01: .agents/skills/ deve estar no .gitignore');
    assert.match(fs.readFileSync(path.join(REPO_ROOT, '.npmignore'), 'utf8'), /^\/\.agents\/$/m, 'GF-01: /.agents/ deve estar no .npmignore para não duplicar tarball');
    const { hydrateDogfoodSkills } = await import('../../scripts/dogfood-skills.mjs');
    const tmpSkills = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-dogfood-skills-'));
    try {
      const hydrated = hydrateDogfoodSkills({ harnessRoot: REPO_ROOT, targetSkillsDir: tmpSkills, print: () => {} });
      assert.equal(hydrated.hubs.length, 15, 'GF-03/BDD-02: hydrateDogfoodSkills deve consolidar os 15 Hub-Skills offline');
    } finally {
      fs.rmSync(tmpSkills, { recursive: true, force: true });
    }
  });

  it('Cenário 13: Cobertura BDD 1:1 por fatia bloqueia DAG com >= 3 fatias e poucos cenários Gherkin', () => {
    const weakDagPlan = [
      '# Plano 4 Fatias com 2 Cenários',
      '## 🎯 Confidence Gate (≥ 95%)',
      '- Escopo: 98%',
      '## Cenários BDD',
      'Cenário: Fluxo genérico 1',
      'Dado X Quando Y Então Z',
      'Cenário: Fluxo genérico 2',
      'Dado A Quando B Então C',
      '## 🕸️ Grafo de Dependências entre Fatias (DAG Execution Plan)',
      '```mermaid',
      'flowchart LR',
      '  F1 --> F2',
      '```',
      '| Fatia | Onda | depends_on |',
      '| **Fatia 1** | Onda 1 | [] |',
      '| **Fatia 2** | Onda 2 | [Fatia 1] |',
      '| **Fatia 3** | Onda 2 | [Fatia 1] |',
      '| **Fatia 4** | Onda 3 | [Fatia 2, Fatia 3] |',
      '## 🐠 Relatório Cold Spec Review',
      '| **GF-01** | OK |',
    ].join('\n');

    const denyNode = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: {
          Path: 'C:/tmp/brain/999/implementation_plan.md',
          Content: weakDagPlan,
          ArtifactMetadata: { RequestFeedback: true, Summary: 'Weak BDD', UserFacing: true },
        },
      },
    });
    assert.equal(denyNode.decision, 'deny');
    assert.match(denyNode.reason ?? '', /Cobertura BDD insuficiente/i);

    const strongDagPlan = `${weakDagPlan}\nBDD-01, BDD-02, BDD-03, BDD-04\n## Acervo Documental\n- Avaliado`;
    const allowNode = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: {
          Path: 'C:/tmp/brain/999/implementation_plan.md',
          Content: strongDagPlan,
          ArtifactMetadata: { RequestFeedback: true, Summary: 'Full BDD', UserFacing: true },
        },
      },
    });
    assert.equal(allowNode.decision, 'allow');
  });

  it('Cenário 14: Plano multi-fatia sem Grafo de Dependências, Mermaid de Ondas ou depends_on é bloqueado', () => {
    const checkBoth = (planContent, expectedRegex) => {
      const payload = {
        cwd: REPO_ROOT,
        toolCall: {
          name: 'write_file',
          args: {
            Path: 'C:/tmp/brain/998/implementation_plan.md',
            Content: planContent,
            ArtifactMetadata: { RequestFeedback: true, Summary: 'Check DAG', UserFacing: true },
          },
        },
      };
      const nodeRes = evaluatePreToolUseHook(payload);
      assert.equal(nodeRes.decision, 'deny');
      assert.match(nodeRes.reason ?? '', expectedRegex);
    };

    const flatSlicesPlan = [
      '# Plano Multi-Fatia Sem Ondas',
      '## 🎯 Confidence Gate (≥ 95%)',
      '- Escopo: 98%',
      '## Cenários BDD',
      'Dado X Quando Y Então Z (BDD-01, BDD-02, BDD-03)',
      '### Fatia 1 — Contrato',
      '### Fatia 2 — Serviço',
      '### Fatia 3 — API',
      '## 🐠 Relatório Cold Spec Review',
      '| **GF-01** | OK |',
    ].join('\n');
    checkBoth(flatSlicesPlan, /Grafo de Dependências/i);

    const fullEgmNoHeadings = [
      '# Plano FULL_EGM_DAG sem cabeçalhos de fatia',
      '## 🎯 Confidence Gate (≥ 95%)',
      '- Escopo: 98%',
      '## Cenários BDD',
      'Dado X Quando Y Então Z',
      '## 🐠 Relatório Cold Spec Review',
      '| **GF-01** | OK |',
    ].join('\n');
    checkBoth(fullEgmNoHeadings, /Grafo de Dependências/i);

    const noMermaidPlan = `${flatSlicesPlan}\n## 🕸️ Grafo de Dependências\n| Fatia | Onda | depends_on |\n| **Fatia 1** | Onda 1 | [] |`;
    checkBoth(noMermaidPlan, /mermaid/i);

    const noDependsOnPlan = `${flatSlicesPlan}\n## 🕸️ Grafo de Dependências\n\`\`\`mermaid\nflowchart LR\n  F1 --> F2\n\`\`\`\n| Fatia | Onda |\n| **Fatia 1** | Onda 1 |`;
    checkBoth(noDependsOnPlan, /depends_on/i);
  });

  it('Cenário 15: Plan-Before-Code Gate bloqueia código sem planValidatedAt, libera docs/, grava stamp ao validar plano e fecha bypass no commit (BDD-01..03, GF-01..05)', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-plan-gate-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo, stdio: 'ignore' });
      fs.writeFileSync(path.join(tmpRepo, 'README.md'), '# init\n', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

      // 1. Escrita direta em src/ sem plano validado deve ser NEGADA (BDD-01)
      const denyCode = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'write_file', args: { Path: path.join(tmpRepo, 'src', 'service.ts'), Content: 'export const x = 1;\n' } },
      });
      assert.equal(denyCode.decision, 'deny');
      assert.match(denyCode.reason, /Plan-Before-Code Gate/i);

      // 2. Escrita em docs/PRD.md antes do plano deve ser PERMITIDA (BDD-01)
      const allowDocs = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'write_file', args: { Path: path.join(tmpRepo, 'docs', 'PRD.md'), Content: '# PRD\n' } },
      });
      assert.equal(allowDocs.decision, 'allow');

      // 3. Commit de código sem planValidatedAt nem blastRadiusEvaluation deve ser NEGADO (BDD-03)
      fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'src', 'service.ts'), 'export const x = 1;\n', 'utf8');
      execFileSync('git', ['add', 'src/service.ts'], { cwd: tmpRepo, stdio: 'ignore' });
      recordGateStamp(tmpRepo, 'auditVerifyPassedAt');
      recordGateStamp(tmpRepo, 'reviewDossierGeneratedAt');
      recordGateStamp(tmpRepo, 'goldfishApprovedAt');
      const denyCommitNoPlan = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: bypass plan"' } },
      });
      assert.equal(denyCommitNoPlan.decision, 'deny');
      assert.match(denyCommitNoPlan.reason, /planValidatedAt|blastRadiusEvaluation/i);

      // 4. Submissão de implementation_plan.md válido grava planValidatedAt sem corromper verifiedBlobs (BDD-02, GF-02, GF-05)
      const validPlan = [
        '# Plano Válido',
        '## 🎯 Confidence Gate (≥ 95%)',
        '- Escopo: 98%',
        '## Cenários BDD',
        'Dado X Quando Y Então Z',
        '## Acervo Documental',
        '- Avaliado',
        '## 🐠 Relatório Cold Spec Review (EGM Goldfish)',
        '| **GF-01** | OK | Sem pendências |',
      ].join('\n');
      const allowPlan = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: {
          name: 'write_file',
          args: { Path: path.join(os.tmpdir(), 'brain-test', 'implementation_plan.md'), Content: validPlan, ArtifactMetadata: { RequestFeedback: false } },
        },
      });
      assert.equal(allowPlan.decision, 'allow');

      // 5. Após planValidatedAt gravado, escrita em src/service.ts e commit são PERMITIDOS (BDD-02)
      const allowCodeAfterPlan = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'write_file', args: { Path: path.join(tmpRepo, 'src', 'service.ts'), Content: 'export const x = 2;\n' } },
      });
      assert.equal(allowCodeAfterPlan.decision, 'allow');
      const allowCommitAfterPlan = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: with plan"' } },
      });
      assert.equal(allowCommitAfterPlan.decision, 'allow');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('Cenário 16: Gate determinístico exige avaliação explícita do Acervo Documental fora de XS_EXPRESS antes de RequestFeedback: true', () => {
    const basePlan = [
      '# Plano Multi-Fatia',
      '## 🎯 Confidence Gate (≥ 95%)',
      '- Escopo: 98%',
      '## Cenários BDD',
      'Dado X Quando Y Então Z',
      '## 🐠 Relatório Cold Spec Review (EGM Goldfish)',
      '| **GF-01** | OK | Sem pendências |',
    ].join('\n');

    const denyWithoutAcervo = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: { Path: 'C:/tmp/brain/997/implementation_plan.md', Content: basePlan, ArtifactMetadata: { RequestFeedback: true, Summary: 'Sem Acervo', UserFacing: true } },
      },
    });
    assert.equal(denyWithoutAcervo.decision, 'deny');
    assert.match(denyWithoutAcervo.reason ?? '', /Acervo Documental/i);

    const allowWithAcervo = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: { Path: 'C:/tmp/brain/997/implementation_plan.md', Content: `${basePlan}\n## Acervo Documental\n- Revisar docs/`, ArtifactMetadata: { RequestFeedback: true, Summary: 'Com Acervo', UserFacing: true } },
      },
    });
    assert.equal(allowWithAcervo.decision, 'allow');

    const allowXsExpress = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: { Path: 'C:/tmp/brain/997/implementation_plan.md', Content: `Ceremony Tier: XS_EXPRESS\n${basePlan}`, ArtifactMetadata: { RequestFeedback: true, Summary: 'XS_EXPRESS', UserFacing: true } },
      },
    });
    assert.equal(allowXsExpress.decision, 'allow');
  });

  it('Cenário 17: BDD-05 / BDD-05b — títulos bilíngues/emoji-agnósticos, Cold Spec APROVADO/APPROVED, DOC_OR_CHORE commit sem Goldfish e proteção .agents/scripts/', () => {
    // 1. Proteção de .agents/scripts/ e .agent/scripts/ (caminhos absolutos e relativos)
    const denyAgentsScript = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: { name: 'write_file', args: { Path: '.agents/scripts/review.mjs', Content: '// tampered' } },
    });
    assert.equal(denyAgentsScript.decision, 'deny');
    const denyAgentScript = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: { name: 'write_file', args: { Path: 'C:/proj/.agent/scripts/aegis-hook-guard.mjs', Content: '// tampered' } },
    });
    assert.equal(denyAgentScript.decision, 'deny');

    // 2. Plano bilíngue sem emojis com Cold Spec APPROVED (0 findings) + Dependency Graph em inglês
    const englishCleanPlan = [
      '# Implementation Plan (FULL_EGM_DAG)',
      '## Confidence Gate',
      '- Architecture & Scope: 98%',
      '## BDD Scenarios',
      'Given a clean spec When evaluated Then it passes (BDD-01, BDD-02)',
      '## Dependency Graph',
      '```mermaid',
      'flowchart LR',
      '  S1 --> S2',
      '```',
      '| Slice | Wave | depends_on |',
      '| Slice 1 | Wave 1 | [] |',
      '| Slice 2 | Wave 2 | [Slice 1] |',
      '## Cold Spec Review',
      'Result: APPROVED (0 findings).',
      '## Acervo Documental',
      '- Checked docs/',
    ].join('\n');
    const allowEnPlan = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: { Path: 'C:/tmp/brain/en/implementation_plan.md', Content: englishCleanPlan, ArtifactMetadata: { RequestFeedback: true, Summary: 'EN', UserFacing: true } },
      },
    });
    assert.equal(allowEnPlan.decision, 'allow', 'BDD-05b: plano bilíngue sem emojis e Cold Spec APPROVED deve ser aceito');

    // 3. Bloqueio bilíngue de "Requires human decision"
    const enHumanDecisionPlan = englishCleanPlan.replace('Result: APPROVED (0 findings).', 'GF-01: Ambiguous UX — Requires human decision.');
    const denyEnHuman = evaluatePreToolUseHook({
      cwd: REPO_ROOT,
      toolCall: {
        name: 'write_file',
        args: { Path: 'C:/tmp/brain/en/implementation_plan.md', Content: enHumanDecisionPlan, ArtifactMetadata: { RequestFeedback: true, Summary: 'EN-HD', UserFacing: true } },
      },
    });
    assert.equal(denyEnHuman.decision, 'deny', 'BDD-05b: Requires human decision deve continuar bloqueando');

    // 4. Commit DOC_OR_CHORE (apenas docs/rules/README) com auditVerifyPassedAt passa SEM planValidatedAt / review / goldfish
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-doc-chore-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo, stdio: 'ignore' });
      fs.mkdirSync(path.join(tmpRepo, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'docs', 'PRD.md'), '# PRD v1\n', 'utf8');
      execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

      fs.writeFileSync(path.join(tmpRepo, 'docs', 'PRD.md'), '# PRD v2\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, 'README.md'), '# Readme\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, '.env.example'), 'PUBLIC_URL=https://aegis.test\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, '.env.sample'), 'PORT=8080\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, '.env.template'), 'LOG=info\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, '.prettierrc.json'), '{"semi":true}\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, 'docs', 'flow.mmd'), 'flowchart LR\n  A-->B\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, 'docs', 'arch.excalidraw'), '{}', 'utf8');

      // ACH-01: PreToolUse libera write_file pré-plano em .env.example e .prettierrc.json (DOC_OR_CHORE), mas bloqueia .env real e .prettierrc.cjs
      for (const choreRel of ['.env.example', '.env.sample', '.env.template', '.prettierrc.json', 'flow.excalidraw']) {
        const prePlanChore = evaluatePreToolUseHook({
          cwd: tmpRepo,
          toolCall: { name: 'write_file', args: { Path: path.join(tmpRepo, choreRel), Content: 'ok\n' } },
        });
        assert.equal(prePlanChore.decision, 'allow', `ACH-01: ${choreRel} deve ser liberado no PreToolUse pré-plano como DOC_OR_CHORE`);
      }
      for (const blockedRel of ['.env', '.env.local', '.env.example.local', '.prettierrc.cjs', 'package.json']) {
        const prePlanBlocked = evaluatePreToolUseHook({
          cwd: tmpRepo,
          toolCall: { name: 'write_file', args: { Path: path.join(tmpRepo, blockedRel), Content: 'secret\n' } },
        });
        assert.equal(prePlanBlocked.decision, 'deny', `ACH-01: ${blockedRel} deve ser bloqueado no PreToolUse sem plano`);
      }

      execFileSync('git', ['add', 'docs/PRD.md', 'README.md', '.env.example', '.env.sample', '.env.template', '.prettierrc.json', 'docs/flow.mmd', 'docs/arch.excalidraw'], { cwd: tmpRepo, stdio: 'ignore' });
      recordGateStamp(tmpRepo, 'auditVerifyPassedAt');

      const allowDocCommit = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "docs: update prd, env templates and diagrams"' } },
      });
      assert.equal(allowDocCommit.decision, 'allow', 'BDD-01/ACH-01: commit 100% DOC_OR_CHORE (.env.example + diagramas + configs estáticos) deve passar sem Goldfish');

      const preCommitCli = spawnSync(process.execPath, [path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-hook-guard.mjs'), '--pre-commit'], {
        cwd: tmpRepo, encoding: 'utf8',
      });
      assert.equal(preCommitCli.status, 0, `BDD-01/ACH-01: --pre-commit deve aceitar .env.example e diagramas sem Goldfish: ${preCommitCli.stderr}`);

      // Misturar .env real ou .prettierrc.cjs bloqueia o atalho DOC_OR_CHORE no --pre-commit
      fs.writeFileSync(path.join(tmpRepo, '.env'), 'SECRET=1\n', 'utf8');
      execFileSync('git', ['add', '-f', '.env'], { cwd: tmpRepo, stdio: 'ignore' });
      recordGateStamp(tmpRepo, 'auditVerifyPassedAt');
      const denyRealEnvPreCommit = spawnSync(process.execPath, [path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-hook-guard.mjs'), '--pre-commit'], {
        cwd: tmpRepo, encoding: 'utf8',
      });
      assert.notEqual(denyRealEnvPreCommit.status, 0, 'ACH-01: .env real jamais pode passar como DOC_OR_CHORE no --pre-commit');
      execFileSync('git', ['reset', 'HEAD', '.env'], { cwd: tmpRepo, stdio: 'ignore' });
      fs.unlinkSync(path.join(tmpRepo, '.env'));

      // Misturar arquivo de produção exige 2º Goldfish
      fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'src', 'app.ts'), 'export const app = 1;\n', 'utf8');
      execFileSync('git', ['add', 'src/app.ts'], { cwd: tmpRepo, stdio: 'ignore' });
      recordGateStamp(tmpRepo, 'auditVerifyPassedAt');
      const denyMixedCommit = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: mixed"' } },
      });
      assert.equal(denyMixedCommit.decision, 'deny', 'Commit misto com código de produção deve exigir review + 2º Goldfish');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('Cenário 18: GF-01 — exceção estritamente aditiva em docs/FINOPS_HISTORY.md libera append válido e bloqueia deleção/edição arbitrária', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-finops-gf01-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo, stdio: 'ignore' });
      fs.mkdirSync(path.join(tmpRepo, 'docs'), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
      const finopsPath = path.join(tmpRepo, 'docs', 'FINOPS_HISTORY.md');
      fs.writeFileSync(
        finopsPath,
        '# FinOps History\n| Data | Issue | Custo |\n|---|---|---|\n| 2026-12-07 | #1 | $0.10 |\n',
        'utf8'
      );
      fs.writeFileSync(path.join(tmpRepo, 'src', 'mod.ts'), 'export const v = 1;\n', 'utf8');
      execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

      // Altera src/mod.ts e grava todos os carimbos ANTES de apendar linha FinOps
      fs.writeFileSync(path.join(tmpRepo, 'src', 'mod.ts'), 'export const v = 2;\n', 'utf8');
      execFileSync('git', ['add', 'src/mod.ts'], { cwd: tmpRepo, stdio: 'ignore' });
      recordGateStamp(tmpRepo, 'planValidatedAt');
      recordGateStamp(tmpRepo, 'auditVerifyPassedAt');
      recordGateStamp(tmpRepo, 'reviewDossierGeneratedAt');
      recordGateStamp(tmpRepo, 'goldfishApprovedAt');

      // 1. Append estritamente aditivo de linha FinOps -> ALLOW
      fs.appendFileSync(finopsPath, '| 2026-12-08 | #2 | $0.14 |\n', 'utf8');
      execFileSync('git', ['add', 'docs/FINOPS_HISTORY.md'], { cwd: tmpRepo, stdio: 'ignore' });
      const allowAdditive = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: finops additive"' } },
      });
      assert.equal(allowAdditive.decision, 'allow', 'GF-01: append estritamente aditivo em docs/FINOPS_HISTORY.md deve ser permitido');

      // 2. Edição destrutiva (remove linha anterior) -> DENY
      fs.writeFileSync(
        finopsPath,
        '# FinOps History\n| Data | Issue | Custo |\n|---|---|---|\n| 2026-12-08 | #2 | $0.14 |\n',
        'utf8'
      );
      execFileSync('git', ['add', 'docs/FINOPS_HISTORY.md'], { cwd: tmpRepo, stdio: 'ignore' });
      const denyDestructive = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: finops delete"' } },
      });
      assert.equal(denyDestructive.decision, 'deny', 'GF-01: deleção de linha em docs/FINOPS_HISTORY.md deve ser bloqueada');

      // 3. Texto arbitrário não-tabela FinOps -> DENY
      fs.writeFileSync(
        finopsPath,
        '# FinOps History\n| Data | Issue | Custo |\n|---|---|---|\n| 2026-12-07 | #1 | $0.10 |\narbitrary injected text\n',
        'utf8'
      );
      execFileSync('git', ['add', 'docs/FINOPS_HISTORY.md'], { cwd: tmpRepo, stdio: 'ignore' });
      const denyArbitrary = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: finops arbitrary"' } },
      });
      assert.equal(denyArbitrary.decision, 'deny', 'GF-01: adição arbitrária fora do formato FinOps deve ser bloqueada');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('Cenário 19: BDD-06 / BDD-06b / GF-03 / GF-07 / GF-08 — fecha bypass /templates/, blindagem Shell S1/S2/S3 sem falsos positivos e re-exports core', () => {
    assert.equal(typeof resolveRepoRoot, 'function');
    assert.equal(typeof resolveGitDir, 'function');
    assert.equal(typeof computeWorkspaceBlobMap, 'function');
    assert.equal(typeof checkSkillsFrontmatterBudget, 'function');
    assert.equal(DELETED_BLOB_SHA.length, 40);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-templates-bypass-'));
    const userAppInTemplates = path.join(tmpRoot, 'templates', 'meu-app');
    fs.mkdirSync(path.join(userAppInTemplates, '.git'), { recursive: true });
    try {
      // 1. Projeto do usuário dentro de .../templates/meu-app NÃO pode sofrer bypass F-07
      const denyClonedTemplates = evaluatePreToolUseHook({
        cwd: userAppInTemplates,
        toolCall: {
          name: 'write_file',
          args: { Path: path.join(userAppInTemplates, '.agents', 'hooks.json'), Content: '{}' },
        },
      });
      assert.equal(denyClonedTemplates.decision, 'deny');
      assert.match(denyClonedTemplates.reason ?? '', /F-07/);

      // Novos módulos e hooks protegidos em PROTECTED_GUARDRAIL_SUFFIXES (GF-08, TM-06)
      for (const modName of ['aegis-runtime-core.mjs', 'aegis-project-topology.mjs', 'blast-radius-polyglot.mjs', 'clean-code-polyglot.mjs', 'finops-ide-adapters.mjs', 'hallmark-ui-sensor.mjs']) {
        const denyNewMod = evaluatePreToolUseHook({
          cwd: userAppInTemplates,
          toolCall: { name: 'write_file', args: { Path: path.join(userAppInTemplates, 'scripts', modName), Content: '// x' } },
        });
        assert.equal(denyNewMod.decision, 'deny', `Deve proteger scripts/${modName}`);
      }
      for (const protectedRel of ['.opencode/plugins/aegis-hook-guard.mjs', '.husky/pre-commit', '.githooks/pre-commit']) {
        const denyHook = evaluatePreToolUseHook({
          cwd: userAppInTemplates,
          toolCall: { name: 'write_file', args: { Path: path.join(userAppInTemplates, protectedRel), Content: '# x' } },
        });
        assert.equal(denyHook.decision, 'deny', `Deve proteger ${protectedRel} (F-07)`);
      }

      const b64ShortFlag = Buffer.from("Set-Content src/app.ts 'x'", 'utf16le').toString('base64');
      const denyPwshShortE = evaluatePreToolUseHook({
        cwd: userAppInTemplates,
        toolCall: { name: 'run_command', args: { CommandLine: `pwsh -e ${b64ShortFlag}` } },
      });
      assert.equal(denyPwshShortE.decision, 'deny', 'Deve bloquear pwsh -e <base64> antes de planValidatedAt');

      // 2. Comandos Shell maliciosos/bypass bloqueados pré-plano (Rules S1, S2, S3)
      const blockedPrePlanCmds = [
        'AEGIS_PLAN_BYPASS=1 node -e "process.stdout.write(\'1\')"',
        '$env:AEGIS_PLAN_BYPASS="1"; git status',
        'export AEGIS_ALLOW_GUARDRAIL_EDIT=1',
        'echo "{}" > .agents/hooks.json',
        'Set-Content -Path .agents/hooks.json -Value "{}"',
        'echo "export const x = 1;" > src/app.ts',
        'sed -i "s/a/b/" src/app.ts',
        'node -e "require(\'fs\').writeFileSync(\'src/app.ts\', \'1\')"',
        'python -c "open(\'src/app.ts\', \'w\').write(\'1\')"',
        'sh -c "echo x > src/app.ts"',
      ];
      for (const cmd of blockedPrePlanCmds) {
        const res = evaluatePreToolUseHook({
          cwd: userAppInTemplates,
          toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        });
        assert.equal(res.decision, 'deny', `Comando pré-plano deveria ser bloqueado: ${cmd}`);
      }

      // 3. Comandos legítimos pré-plano PERMITIDOS sem falsos positivos (BDD-06b)
      const allowedPrePlanCmds = [
        'npm test 2>&1',
        'git diff',
        'git log --pretty="%h -> %s"',
        'node .agents/scripts/blast-radius.mjs src/a.ts > scratch/out.txt',
        'pytest > /dev/null',
        'pytest 2>NUL',
        'pytest > $null',
        '"ok" | Out-File scratch/report.txt -Encoding utf8',
      ];
      for (const cmd of allowedPrePlanCmds) {
        const res = evaluatePreToolUseHook({
          cwd: userAppInTemplates,
          toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        });
        assert.equal(res.decision, 'allow', `Comando legítimo pré-plano deveria passar: ${cmd} (${res.reason ?? ''})`);
      }

      // 4. Pós-plano: node -e e redirecionamento para src/ são liberados, mas S1/S2 seguem bloqueando guardrails!
      recordGateStamp(userAppInTemplates, 'planValidatedAt');
      const allowEvalPostPlan = evaluatePreToolUseHook({
        cwd: userAppInTemplates,
        toolCall: { name: 'run_command', args: { CommandLine: 'node -e "process.stdout.write(\'4\')"' } },
      });
      assert.equal(allowEvalPostPlan.decision, 'allow');

      const denyGuardrailEvalPostPlan = evaluatePreToolUseHook({
        cwd: userAppInTemplates,
        toolCall: { name: 'run_command', args: { CommandLine: 'node -e "fs.writeFileSync(\'.agents/hooks.json\', \'{}\')"' } },
      });
      assert.equal(denyGuardrailEvalPostPlan.decision, 'deny');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Cenário 20: commit com arquivo UTF-8 acentuado em Git worktree herda planValidatedAt e valida blob NUL-safe (GF-01, GF-04)', () => {
    const mainRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-wt-main-'));
    const worktreeDir = path.join(os.tmpdir(), `aegis-wt-linked-${process.pid}-${Date.now()}`);
    try {
      execFileSync('git', ['init'], { cwd: mainRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: mainRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: mainRepo, stdio: 'ignore' });
      fs.writeFileSync(path.join(mainRepo, 'README.md'), '# root\n', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: mainRepo, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: mainRepo, stdio: 'ignore' });

      execFileSync('git', ['worktree', 'add', '-b', 'feat/utf8-wt', worktreeDir], { cwd: mainRepo, stdio: 'ignore' });
      recordGateStamp(mainRepo, 'planValidatedAt');

      fs.mkdirSync(path.join(worktreeDir, 'src'), { recursive: true });
      const accentedRel = 'src/configuração_ação.ts';
      fs.writeFileSync(path.join(worktreeDir, accentedRel), 'export const ação = "válida";\n', 'utf8');
      execFileSync('git', ['add', accentedRel], { cwd: worktreeDir, stdio: 'ignore' });

      recordGateStamp(worktreeDir, 'auditVerifyPassedAt');
      recordGateStamp(worktreeDir, 'reviewDossierGeneratedAt');
      recordGateStamp(worktreeDir, 'goldfishApprovedAt');

      const commitRes = evaluatePreToolUseHook({
        cwd: worktreeDir,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: suporte utf8 em worktree"' } },
      });
      assert.equal(commitRes.decision, 'allow', `Commit UTF-8 em worktree deve ser aprovado: ${commitRes.reason ?? ''}`);
    } finally {
      fs.rmSync(worktreeDir, { recursive: true, force: true });
      fs.rmSync(mainRepo, { recursive: true, force: true });
    }
  });

  it('Cenário 21: hooks.template.json executa sem erro de quoting via shell nativo (cmd /c no Windows / sh -c no Unix) e aceita stdin com UTF-8 BOM', () => {
    const tmpDir = createTempWorkspace();
    try {
      const agentsDir = path.join(tmpDir, '.agents');
      const scriptsDir = path.join(agentsDir, 'scripts');
      fs.mkdirSync(scriptsDir, { recursive: true });
      fs.copyFileSync(path.join(REPO_ROOT, 'templates', 'hooks.template.json'), path.join(agentsDir, 'hooks.json'));
      fs.copyFileSync(path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-hook-guard.mjs'), path.join(scriptsDir, 'aegis-hook-guard.mjs'));
      fs.copyFileSync(path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-shell-guard.mjs'), path.join(scriptsDir, 'aegis-shell-guard.mjs'));
      fs.copyFileSync(path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-modules.mjs'), path.join(scriptsDir, 'aegis-modules.mjs'));
      fs.copyFileSync(path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-overrides.mjs'), path.join(scriptsDir, 'aegis-overrides.mjs'));
      fs.copyFileSync(path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-runtime-core.mjs'), path.join(scriptsDir, 'aegis-runtime-core.mjs'));

      const hookCfg = JSON.parse(fs.readFileSync(path.join(agentsDir, 'hooks.json'), 'utf8'));
      const cmd = hookCfg['aegis-governance-guard'].PreToolUse[0].hooks[0].command;
      assert.equal(cmd, 'node scripts/aegis-hook-guard.mjs', 'Antigravity hook deve invocar script diretamente sem node -e nem aspas');
      assert.equal(cmd.includes('"'), false, 'Comando de hook não pode conter aspas duplas para não quebrar cmd /c no Windows');

      const shellBin = process.platform === 'win32' ? 'cmd.exe' : 'sh';
      const shellArgs = process.platform === 'win32' ? ['/c', cmd] : ['-c', cmd];
      const payload = JSON.stringify({
        cwd: tmpDir,
        hookEventName: 'PreToolUse',
        toolCall: { id: 't1', name: 'run_command', args: { CommandLine: 'git status' } },
      });

      const plainRes = spawnSync(shellBin, shellArgs, { cwd: agentsDir, input: payload, encoding: 'utf8' });
      assert.equal(plainRes.status, 0, `Hook deve sair com 0 via ${shellBin}: ${plainRes.stderr}`);
      assert.deepEqual(JSON.parse(plainRes.stdout.trim()), { decision: 'allow' });

      const bomRes = spawnSync(shellBin, shellArgs, { cwd: agentsDir, input: `\uFEFF${payload}`, encoding: 'utf8' });
      assert.equal(bomRes.status, 0, `Hook deve tolerar UTF-8 BOM no stdin: ${bomRes.stderr}`);
      assert.deepEqual(JSON.parse(bomRes.stdout.trim()), { decision: 'allow' });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('Cenário 22: AEGIS_BOOTSTRAP_COMMIT é bloqueado via PreToolUse de agente e no --pre-commit recusa qualquer código de produção misturado', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-bootstrap-env-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo, stdio: 'ignore' });

      // 1. PreToolUse bloqueia tentativa de agente definir AEGIS_BOOTSTRAP_COMMIT via shell
      const denyAgentShell = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'AEGIS_BOOTSTRAP_COMMIT=1 git commit -m "bypass"' } },
      });
      assert.equal(denyAgentShell.decision, 'deny');
      const denyPwshEnv = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: '$env:AEGIS_BOOTSTRAP_COMMIT="1"; git commit -m "bypass"' } },
      });
      assert.equal(denyPwshEnv.decision, 'deny');

      // 2. --pre-commit com AEGIS_BOOTSTRAP_COMMIT=1 aprova apenas artefatos de bootstrap e nega código-fonte src/
      const guardScript = path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-hook-guard.mjs');
      fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), '{}\n', 'utf8');
      execFileSync('git', ['add', 'harness.config.json'], { cwd: tmpRepo, stdio: 'ignore' });
      const okBootstrap = spawnSync(process.execPath, [guardScript, '--pre-commit'], {
        cwd: tmpRepo,
        env: { ...process.env, AEGIS_BOOTSTRAP_COMMIT: '1' },
        encoding: 'utf8',
      });
      assert.equal(okBootstrap.status, 0, 'Deve aprovar commit exclusivo de artefatos de bootstrap com AEGIS_BOOTSTRAP_COMMIT=1');

      fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'src', 'app.ts'), 'export const x = 1;\n', 'utf8');
      execFileSync('git', ['add', 'src/app.ts'], { cwd: tmpRepo, stdio: 'ignore' });
      const denyMixed = spawnSync(process.execPath, [guardScript, '--pre-commit'], {
        cwd: tmpRepo,
        env: { ...process.env, AEGIS_BOOTSTRAP_COMMIT: '1' },
        encoding: 'utf8',
      });
      assert.equal(denyMixed.status, 1, 'Deve bloquear AEGIS_BOOTSTRAP_COMMIT=1 quando há código de produção misturado');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('Cenário 23: PreToolUse bloqueia git commit direto do agente quando docs/FINOPS_HISTORY.md e aegis-commit.mjs estão ativos sem docs/FINOPS_HISTORY.md staged', () => {
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-finops-guard-'));
    try {
      execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo, stdio: 'ignore' });
      fs.mkdirSync(path.join(tmpRepo, 'docs'), { recursive: true });
      fs.mkdirSync(path.join(tmpRepo, '.agents', 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(tmpRepo, 'docs', 'FINOPS_HISTORY.md'), '# FinOps\n\n| Data |\n| :--- |\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, '.agents', 'scripts', 'aegis-commit.mjs'), '// wrapper\n', 'utf8');
      fs.writeFileSync(path.join(tmpRepo, 'README.md'), '# init\n', 'utf8');
      execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

      // Altera apenas README.md sem atualizar docs/FINOPS_HISTORY.md
      fs.writeFileSync(path.join(tmpRepo, 'README.md'), '# updated\n', 'utf8');
      execFileSync('git', ['add', 'README.md'], { cwd: tmpRepo, stdio: 'ignore' });
      recordGateStamp(tmpRepo, 'planValidatedAt');
      recordGateStamp(tmpRepo, 'auditVerifyPassedAt');
      recordGateStamp(tmpRepo, 'reviewDossierGeneratedAt');
      recordGateStamp(tmpRepo, 'goldfishApprovedAt');

      const denyDirect = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "docs: update readme"' } },
      });
      assert.equal(denyDirect.decision, 'deny', 'Deve bloquear git commit direto quando aegis-commit.mjs e FINOPS_HISTORY.md existem');
      assert.match(denyDirect.reason ?? '', /aegis-commit\.mjs/, 'Mensagem de bloqueio deve orientar uso de aegis-commit.mjs');

      // GF-01: --pre-commit interno disparado por aegis-commit.mjs (--no-finops / no-delta-steps / gitignored FINOPS_HISTORY) NÃO pode gerar deadlock
      const guardScript = path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-hook-guard.mjs');
      const preCommitRes = spawnSync(process.execPath, [guardScript, '--pre-commit'], {
        cwd: tmpRepo,
        env: { ...process.env, AEGIS_POST_COMMIT_ACTIVE: '1' },
        encoding: 'utf8',
      });
      assert.equal(preCommitRes.status, 0, 'GF-01: --pre-commit disparado por aegis-commit.mjs não deve causar deadlock mesmo sem docs/FINOPS_HISTORY.md staged');

      // Quando docs/FINOPS_HISTORY.md recebe append válido e é staged, o commit é liberado
      fs.appendFileSync(path.join(tmpRepo, 'docs', 'FINOPS_HISTORY.md'), '| 2026-12-09 | `issue` | docs: update readme | `1` | `0` | `1k` | `90%` | `100` | **`US$ 0.01`** | `0` | `1s` | - | - |\n', 'utf8');
      execFileSync('git', ['add', 'docs/FINOPS_HISTORY.md'], { cwd: tmpRepo, stdio: 'ignore' });
      const allowWithFinOps = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "docs: update readme"' } },
      });
      assert.equal(allowWithFinOps.decision, 'allow', 'Deve liberar quando docs/FINOPS_HISTORY.md recebeu append FinOps válido');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('Cenário 24: PreToolUse protege arquivos aegis:managed (AGENTS.md, rules, ISSUE_TEMPLATE) em repos consumidores e isenta project-*.md e repo aegis-harness (BDD-01..03)', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-managed-guard-'));
    try {
      const consumerRepo = path.join(tmpRoot, 'consumer-app');
      fs.mkdirSync(consumerRepo, { recursive: true });
      execFileSync('git', ['init'], { cwd: consumerRepo, stdio: 'ignore' });
      fs.mkdirSync(path.join(consumerRepo, '.agents', 'rules'), { recursive: true });
      fs.mkdirSync(path.join(consumerRepo, '.github', 'ISSUE_TEMPLATE'), { recursive: true });
      fs.mkdirSync(path.join(consumerRepo, '.github', 'workflows'), { recursive: true });
      fs.mkdirSync(path.join(consumerRepo, 'packages', 'web'), { recursive: true });
      fs.mkdirSync(path.join(consumerRepo, 'docs'), { recursive: true });

      fs.writeFileSync(path.join(consumerRepo, 'AGENTS.md'), '<!-- aegis:managed -->\n# AGENTS\n', 'utf8');
      fs.writeFileSync(path.join(consumerRepo, '.agents', 'rules', 'issue-workflow.md'), '---\ntrigger: model_decision\n---\n<!-- aegis:managed -->\n# Rules\n', 'utf8');
      fs.writeFileSync(path.join(consumerRepo, '.agents', 'rules', 'project-custom.md'), '# Regras locais do projeto\n', 'utf8');
      fs.writeFileSync(path.join(consumerRepo, '.github', 'ISSUE_TEMPLATE', '01-feature-slice.md'), '---\nname: feat\n---\n<!-- aegis:managed -->\n', 'utf8');
      fs.writeFileSync(path.join(consumerRepo, '.github', 'ISSUE_TEMPLATE', 'config.yml'), '# aegis:managed\nblank_issues_enabled: false\n', 'utf8');
      fs.writeFileSync(path.join(consumerRepo, '.github', 'workflows', 'audit.yml'), 'name: CI\n', 'utf8');
      fs.writeFileSync(path.join(consumerRepo, 'docs', 'notes.md'), 'Documentando o marcador `<!-- aegis:managed -->` em prosa.\n', 'utf8');
      recordGateStamp(consumerRepo, 'planValidatedAt');

      // 1. Bloqueia write_file / edit_file em arquivos gerenciados
      for (const relTarget of ['AGENTS.md', '.agents/rules/issue-workflow.md', '.github/ISSUE_TEMPLATE/01-feature-slice.md', '.github/ISSUE_TEMPLATE/config.yml']) {
        const res = evaluatePreToolUseHook({
          cwd: consumerRepo,
          toolCall: { name: 'edit_file', args: { Path: path.join(consumerRepo, relTarget), Target: 'a', Replacement: 'b' } },
        });
        assert.equal(res.decision, 'deny', `Deve bloquear edição em arquivo gerenciado: ${relTarget}`);
        assert.match(res.reason ?? '', /project-<tema>\.md/, 'Deve orientar gravação em .agents/rules/project-<tema>.md');
      }

      // 2. Bloqueia redirecionamento shell relativo (de subdiretório cwd), rm e node -e pós-plano (GF-02, GF-05)
      const denySubdirRedirect = evaluatePreToolUseHook({
        cwd: path.join(consumerRepo, 'packages', 'web'),
        toolCall: { name: 'run_command', args: { CommandLine: 'echo x > ../../AGENTS.md' } },
      });
      assert.equal(denySubdirRedirect.decision, 'deny', 'GF-05: redirecionamento relativo a partir de subdiretório deve ser bloqueado');

      const denyRm = evaluatePreToolUseHook({
        cwd: consumerRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'rm .agents/rules/issue-workflow.md' } },
      });
      assert.equal(denyRm.decision, 'deny', 'Deve bloquear rm em rule gerenciada');

      const denyInline = evaluatePreToolUseHook({
        cwd: consumerRepo,
        toolCall: { name: 'run_command', args: { CommandLine: 'node -e "require(\'fs\').writeFileSync(\'AGENTS.md\', \'hack\')"' } },
      });
      assert.equal(denyInline.decision, 'deny', 'GF-02: node -e pós-plano referenciando AGENTS.md gerenciado deve ser bloqueado');

      // 3. Libera project-*.md, workflow CI sem marcador e docs/ que citam o marcador em prosa (GF-01)
      for (const allowedRel of ['.agents/rules/project-custom.md', '.github/workflows/audit.yml', 'docs/notes.md']) {
        const ok = evaluatePreToolUseHook({
          cwd: consumerRepo,
          toolCall: { name: 'write_file', args: { Path: path.join(consumerRepo, allowedRel), Content: '# ok\n' } },
        });
        assert.equal(ok.decision, 'allow', `Deve liberar arquivo não-gerenciado: ${allowedRel}`);
      }

      // 4. Isenção total no próprio repositório aegis-harness (dono dos arquivos)
      const aegisOwnRes = evaluatePreToolUseHook({
        cwd: REPO_ROOT,
        toolCall: { name: 'edit_file', args: { Path: path.join(REPO_ROOT, 'AGENTS.md'), Target: 'a', Replacement: 'b' } },
      });
      assert.equal(aegisOwnRes.decision, 'allow', 'Repositório-fonte aegis-harness deve poder editar seus próprios arquivos gerenciados');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('Cenário 25: BDD-07 / GF-06 — OpenCode adapter nativo (host: opencode) em aegis-hook-guard.mjs e paridade byte-a-byte entre plugins OpenCode', async () => {
    const tplPluginPath = path.join(REPO_ROOT, 'templates', 'opencode', 'plugins', 'aegis-hook-guard.mjs');
    const rootPluginPath = path.join(REPO_ROOT, '.opencode', 'plugins', 'aegis-hook-guard.mjs');
    const tplPluginBuf = fs.readFileSync(tplPluginPath);
    const rootPluginBuf = fs.readFileSync(rootPluginPath);
    assert.deepEqual(tplPluginBuf, rootPluginBuf, 'GF-06/BDD-07: templates/opencode/plugins/aegis-hook-guard.mjs e .opencode/plugins/aegis-hook-guard.mjs devem ser 100% idênticos byte-a-byte');
    const pluginSource = tplPluginBuf.toString('utf8');
    assert.doesNotMatch(pluginSource, /DRAFT_HEADER_RE|hasAnchoredDraftMarker/, 'GF-06: plugin OpenCode fino não deve duplicar DRAFT_HEADER_RE nem hasAnchoredDraftMarker');
    assert.match(pluginSource, /templates.*scripts.*aegis-hook-guard\.mjs/, 'GF-06: GUARD_CANDIDATES deve incluir o 4º candidato templates/scripts/aegis-hook-guard.mjs');

    const { buildOpenCodeHookPayload } = await import('../../templates/opencode/plugins/aegis-hook-guard.mjs');
    const tmpRepo = createTempWorkspace();
    try {
      // 1. write e patch com cabeçalho rascunho em implementation_plan.md -> allow (via isDraftPlanHeader único)
      const draftWrite = evaluatePreToolUseHook(
        buildOpenCodeHookPayload(tmpRepo, { tool: 'write' }, { args: { filePath: path.join(tmpRepo, 'implementation_plan.md'), content: 'Status: DRAFT\n# Rascunho\n' } })
      );
      assert.equal(draftWrite.decision, 'allow');

      const draftPatch = evaluatePreToolUseHook(
        buildOpenCodeHookPayload(tmpRepo, { tool: 'patch' }, { args: { path: path.join(tmpRepo, 'implementation_plan.md'), patch: '<!-- aegis-draft -->\n# Patch draft\n' } })
      );
      assert.equal(draftPatch.decision, 'allow');

      // 2. write final em implementation_plan.md sem GF-01 -> deny
      const finalInvalid = evaluatePreToolUseHook(
        buildOpenCodeHookPayload(tmpRepo, { tool: 'write' }, { args: { filePath: path.join(tmpRepo, 'implementation_plan.md'), content: '# Plano Final sem Gate\n' } })
      );
      assert.equal(finalInvalid.decision, 'deny');

      // 3. edit e multiedit simulando arquivo existente com oldString / newString
      const planPath = path.join(tmpRepo, 'implementation_plan.md');
      fs.writeFileSync(
        planPath,
        'Status: DRAFT\n## 🎯 Confidence Gate (≥ 95%)\n- Item: 99%\n## Cenários BDD\nDado A Quando B Então C\n## Acervo Documental\n- OK\n## 🐠 Relatório Cold Spec Review\n| GF-01 | APROVADO |\n',
        'utf8'
      );
      const editValid = evaluatePreToolUseHook(
        buildOpenCodeHookPayload(tmpRepo, { tool: 'edit' }, { args: { filePath: planPath, oldString: 'Status: DRAFT', newString: 'Status: READY' } })
      );
      assert.equal(editValid.decision, 'allow');

      fs.writeFileSync(planPath, 'Status: DRAFT\n# Sem seções\n', 'utf8');
      const multiInvalid = evaluatePreToolUseHook(
        buildOpenCodeHookPayload(tmpRepo, { tool: 'multiedit' }, { args: { filePath: planPath, edits: [{ oldString: 'Status: DRAFT', newString: 'Status: READY' }] } })
      );
      assert.equal(multiInvalid.decision, 'deny');

      // 4. bash / shell antes de planValidatedAt (que foi gravado pelo editValid acima -> limpamos stamp para testar bloqueio)
      fs.rmSync(path.join(tmpRepo, '.git', 'aegis-gate-stamp.json'), { force: true });
      const bashBlocked = evaluatePreToolUseHook(
        buildOpenCodeHookPayload(tmpRepo, { tool: 'bash' }, { args: { command: 'echo "x" > src/app.ts' } })
      );
      assert.equal(bashBlocked.decision, 'deny');

      const shellAllowed = evaluatePreToolUseHook(
        buildOpenCodeHookPayload(tmpRepo, { tool: 'shell' }, { args: { command: 'git status' } })
      );
      assert.equal(shellAllowed.decision, 'allow');

      // Read-only tool retorna null no builder
      assert.equal(buildOpenCodeHookPayload(tmpRepo, { tool: 'read' }, { args: { filePath: 'README.md' } }), null);
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('Cenário 26: BDD-08 / GF-05 — Hardening Shell Write & Eval Guard (PowerShell -EncodedCommand/-Command sem aspas/[IO.File]/New-Item/ni, deno eval e bun -e/-p)', () => {
    const tmpRepo = createTempWorkspace();
    try {
      const encSafe = Buffer.from('Write-Output "hi"', 'utf16le').toString('base64');
      const encGuardrail = Buffer.from('Set-Content .agents/hooks.json "{}"', 'utf16le').toString('base64');

      // 1. Bloqueios obrigatórios ANTES de planValidatedAt
      const prePlanBlocked = [
        `powershell -EncodedCommand ${encSafe}`,
        `pwsh -enc ${encSafe}`,
        `powershell.exe -ec ${encSafe}`,
        'pwsh -Command Set-Content src/a.ts x',
        'powershell -c Add-Content src/a.ts y',
        'pwsh -c "[System.IO.File]::WriteAllText(\'src/a.ts\',\'x\')"',
        'powershell -Command "[IO.File]::AppendAllText(\'src/a.ts\',\'x\')"',
        'pwsh -c "[System.IO.File]::Delete(\'src/a.ts\')"',
        'New-Item -Path src/new.ts -ItemType File',
        'ni src/short.ts',
        'New-Item -Path src -Name created.ts',
        'deno eval "Deno.writeTextFileSync(\'src/a.ts\', \'1\')"',
        'deno --allow-write eval "Deno.writeTextFileSync(\'src/a.ts\', \'1\')"',
        'bun -e "await Bun.write(\'src/a.ts\', \'1\')"',
        'bun --eval "console.log(1)"',
        'bun -p "1+1"',
      ];
      for (const cmd of prePlanBlocked) {
        const res = evaluatePreToolUseHook({
          cwd: tmpRepo,
          toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        });
        assert.equal(res.decision, 'deny', `BDD-08: comando deveria ser bloqueado antes de planValidatedAt: ${cmd}`);
      }

      // 2. Comandos read-only / test runners liberados ANTES de planValidatedAt (zero falsos positivos!)
      const prePlanAllowed = [
        'powershell -Command "Get-ChildItem src"',
        'pwsh -Command Get-ChildItem src',
        'pwsh -c "Test-Path src/a.ts"',
        'New-Item -Path scratch/tmp.txt -ItemType File',
        'ni docs/notes.md',
        'deno test',
        'deno check src/mod.ts',
        'bun test',
        'bun run test',
      ];
      for (const cmd of prePlanAllowed) {
        const res = evaluatePreToolUseHook({
          cwd: tmpRepo,
          toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        });
        assert.equal(res.decision, 'allow', `BDD-08: comando read-only/runner deveria ser permitido: ${cmd} (${res.reason ?? ''})`);
      }

      // 3. Pós-planValidatedAt: guardrails seguem protegidos contra -EncodedCommand, -Command sem aspas, [IO.File], ni, deno eval e bun -e!
      recordGateStamp(tmpRepo, 'planValidatedAt');
      const postPlanGuardrailBlocked = [
        `pwsh -EncodedCommand ${encGuardrail}`,
        'pwsh -Command Set-Content .agents/hooks.json "{}"',
        'pwsh -c "[System.IO.File]::WriteAllText(\'harness.config.json\', \'{}\')"',
        'ni .agents/scripts/evil.mjs',
        'deno eval "Deno.writeTextFileSync(\'.agents/hooks.json\', \'{}\')"',
        'bun -e "await Bun.write(\'harness.config.json\', \'{}\')"',
      ];
      for (const cmd of postPlanGuardrailBlocked) {
        const res = evaluatePreToolUseHook({
          cwd: tmpRepo,
          toolCall: { name: 'run_command', args: { CommandLine: cmd } },
        });
        assert.equal(res.decision, 'deny', `BDD-08: mutação de guardrail pós-plano deveria ser bloqueada: ${cmd}`);
      }

      // Pós-plano com comando seguro -EncodedCommand ou escrita em src/ deve ser liberado
      const postPlanSafeEnc = evaluatePreToolUseHook({
        cwd: tmpRepo,
        toolCall: { name: 'run_command', args: { CommandLine: `pwsh -enc ${encSafe}` } },
      });
      assert.equal(postPlanSafeEnc.decision, 'allow');
    } finally {
      fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it('Issue #15 BDD-02: aegis-shell-guard.mjs extraído preserva F-07 nos novos submódulos e propaga DI em subshells recursivos', () => {
    // 1. Proteção F-07 explícita para scripts/aegis-shell-guard.mjs e scripts/blast-radius-heuristics.mjs
    for (const protectedPath of [
      '.agents/scripts/aegis-shell-guard.mjs',
      'scripts/aegis-shell-guard.mjs',
      '.agents/scripts/blast-radius-heuristics.mjs',
      'scripts/blast-radius-heuristics.mjs',
      '.agents/scripts/aegis-hub-index.mjs',
      'scripts/aegis-hub-index.mjs',
    ]) {
      const denyWrite = evaluatePreToolUseHook({
        cwd: REPO_ROOT,
        toolCall: { name: 'write_file', args: { Path: protectedPath, Content: '// tampered\n' } },
      });
      assert.equal(denyWrite.decision, 'deny', `F-07 deve bloquear escrita em ${protectedPath}`);
      assert.match(denyWrite.reason ?? '', /F-07/i);

      const denyShell = evaluatePreToolUseHook({
        cwd: REPO_ROOT,
        toolCall: { name: 'run_command', args: { CommandLine: `echo "// x" > ${protectedPath}` } },
      });
      assert.equal(denyShell.decision, 'deny', `F-07 deve bloquear redirect shell em ${protectedPath}`);
    }

    // 2. Factory createShellCommandGuard propaga deps em subshells recursivos (GF-05)
    const guard = createShellCommandGuard({
      protectedGuardrailSuffixes: ['scripts/aegis-shell-guard.'],
      isProtectedGuardrailPath: (target) => target.includes('scripts/aegis-shell-guard.'),
      isInsideRepoTemplatesDir: () => false,
      isManagedAegisFile: () => false,
      buildManagedFileDenyMessage: (t) => `managed:${t}`,
      findManagedTargetInInlineEval: () => '',
      hasValidPlanAuthorization: () => true,
      isPrePlanAllowedPath: () => true,
      buildDenyDecision: (reason) => ({ decision: 'deny', reason }),
      softDenyOrWarn: (_root, reason) => ({ decision: 'deny', reason }),
    });
    const nestedDeny = guard.evaluateShellCommandGuard('bash -c "echo x > scripts/aegis-shell-guard.mjs"', REPO_ROOT);
    assert.equal(nestedDeny?.decision, 'deny');
    assert.match(nestedDeny?.reason ?? '', /F-07/i);
  });
});
