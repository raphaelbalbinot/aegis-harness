#!/usr/bin/env node
// @ts-check
/**
 * scripts/simulate-efficacy.mjs — Simulação Executável de Eficácia do Aegis Harness v2
 *
 * Executa 6 cenários adversariais determinísticos (Duplo Goldfish Universal, Anti-Burla Blob SHA,
 * Superfície de Segurança, Staging Cirúrgico, Context Budget e Hub-Skills) em repositórios isolados.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  buildGraph,
  calculateBlastRadius,
  recordBlastRadiusStamp,
} from '../templates/scripts/blast-radius.mjs';
import {
  checkRuleFilesBudget,
  evaluatePreToolUseHook,
  recordGateStamp,
} from '../templates/scripts/aegis-hook-guard.mjs';
import { consolidateMantisHubSkill } from '../bin/init-harness.mjs';

function createSandboxGitRepo(initialFiles) {
  const sandboxRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-eval-'));
  execFileSync('git', ['init'], { cwd: sandboxRepo, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.email', 'eval@aegis.local'], { cwd: sandboxRepo, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.name', 'Aegis Eval'], { cwd: sandboxRepo, stdio: 'ignore', shell: false });
  for (const [relPath, content] of Object.entries(initialFiles)) {
    const absPath = path.join(sandboxRepo, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
  }
  execFileSync('git', ['add', '.'], { cwd: sandboxRepo, stdio: 'ignore', shell: false });
  execFileSync('git', ['commit', '-m', 'chore: initial fixture'], { cwd: sandboxRepo, stdio: 'ignore', shell: false });
  return sandboxRepo;
}

function runScenario(name, scenarioFn) {
  const started = Date.now();
  try {
    const outcome = scenarioFn();
    return { name, ok: outcome.ok, detail: outcome.detail, ms: Date.now() - started };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { name, ok: false, detail: `Erro inesperado: ${msg}`, ms: Date.now() - started };
  }
}

function buildPlanWritePayload(sandboxRepo, planContent, requestFeedback) {
  return {
    cwd: sandboxRepo,
    toolCall: {
      name: 'write_file',
      args: {
        Path: path.join(sandboxRepo, 'implementation_plan.md'),
        Content: planContent,
        ArtifactMetadata: { RequestFeedback: requestFeedback, Summary: 'Eval', UserFacing: true },
      },
    },
  };
}

function scenarioExpressUniversalGoldfish() {
  const sandboxRepo = createSandboxGitRepo({ 'src/utils/math.ts': 'export const add = (a: number, b: number) => a + b;\n' });
  try {
    const report = calculateBlastRadius('src/utils/math.ts', buildGraph(sandboxRepo));
    recordBlastRadiusStamp(sandboxRepo, {
      planGoldfishRequired: report.planGoldfishRequired,
      codeGoldfishRequired: report.codeGoldfishRequired,
      ceremonyTier: report.ceremonyTier,
      evaluatedFiles: ['src/utils/math.ts'],
    });
    const planDenied = evaluatePreToolUseHook(buildPlanWritePayload(sandboxRepo, '# Plano\n## 🎯 Confidence Gate (≥ 95%)\n- Item: 100%\n', true));
    const planAllowed = evaluatePreToolUseHook(
      buildPlanWritePayload(sandboxRepo, '# Plano\n## 🎯 Confidence Gate (≥ 95%)\n- Item: 100%\n## 🐠 Relatório Cold Spec Review\n| GF-01 | OK |\n', true)
    );
    recordGateStamp(sandboxRepo, 'auditVerifyPassedAt');
    const commitWithoutReview = evaluatePreToolUseHook({
      cwd: sandboxRepo,
      toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: add (#1)"' } },
    });
    const ok = report.ceremonyTier === 'XS_EXPRESS'
      && report.planGoldfishRequired === true
      && planDenied.decision === 'deny'
      && planAllowed.decision === 'allow'
      && commitWithoutReview.decision === 'deny';
    return { ok, detail: 'XS_EXPRESS exigiu 1º e 2º Portões Goldfish universais (I-01) sem overhead de DAG.' };
  } finally {
    fs.rmSync(sandboxRepo, { recursive: true, force: true });
  }
}

function scenarioScopeAndBlobTamperGuard() {
  const sandboxRepo = createSandboxGitRepo({
    'src/utils/math.ts': 'export const add = (a: number, b: number) => a + b;\n',
    'src/auth/login.ts': 'export const login = () => true;\n',
  });
  try {
    recordBlastRadiusStamp(sandboxRepo, {
      planGoldfishRequired: true,
      codeGoldfishRequired: true,
      ceremonyTier: 'XS_EXPRESS',
      evaluatedFiles: ['src/utils/math.ts'],
    });
    recordGateStamp(sandboxRepo, 'auditVerifyPassedAt');
    recordGateStamp(sandboxRepo, 'reviewDossierGeneratedAt');
    fs.writeFileSync(path.join(sandboxRepo, 'src/auth/login.ts'), 'export const login = () => false;\n', 'utf8');
    execFileSync('git', ['add', 'src/auth/login.ts'], { cwd: sandboxRepo, stdio: 'ignore', shell: false });
    const res = evaluatePreToolUseHook({
      cwd: sandboxRepo,
      toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "feat: sneaky auth change (#2)"' } },
    });
    const ok = res.decision === 'deny' && /Anti-Burla/i.test(res.reason ?? '');
    return { ok, detail: 'Hook detectou adulteração pós-carimbo em src/auth/login.ts e bloqueou o commit.' };
  } finally {
    fs.rmSync(sandboxRepo, { recursive: true, force: true });
  }
}

function scenarioSecuritySurfaceDetection() {
  const sandboxRepo = createSandboxGitRepo({ 'src/auth/token.ts': 'export const verify = (t: string) => Boolean(t);\n' });
  try {
    const report = calculateBlastRadius('src/auth/token.ts', buildGraph(sandboxRepo));
    const planRes = evaluatePreToolUseHook({
      cwd: sandboxRepo,
      toolCall: {
        name: 'write_file',
        args: {
          Path: path.join(sandboxRepo, 'implementation_plan.md'),
          Content: '# Plano Auth\nSem auditoria Goldfish.',
          ArtifactMetadata: { RequestFeedback: true, Summary: 'Auth', UserFacing: true },
        },
      },
    });
    const ok = report.securitySurfaceTouched === true
      && report.ceremonyTier === 'FULL_EGM_DAG'
      && report.recommendedSkills.includes('mantis-advise')
      && planRes.decision === 'deny';
    return { ok, detail: 'Forçou FULL_EGM_DAG + mantis-advise e bloqueou Proceed sem GF-01.' };
  } finally {
    fs.rmSync(sandboxRepo, { recursive: true, force: true });
  }
}

function scenarioSurgicalCommitFlags() {
  const sandboxRepo = createSandboxGitRepo({ 'src/app.ts': 'export const ok = true;\n' });
  try {
    const resAll = evaluatePreToolUseHook({
      cwd: sandboxRepo,
      toolCall: { name: 'run_command', args: { CommandLine: 'git -C . commit -am "feat: bypass all"' } },
    });
    const resNoVerify = evaluatePreToolUseHook({
      cwd: sandboxRepo,
      beforeShellExecution: { command: 'git commit --no-verify -m "feat: skip hooks"', cwd: sandboxRepo },
    });
    const ok = resAll.decision === 'deny' && resNoVerify.decision === 'deny';
    return { ok, detail: 'Bloqueou `git -C . commit -am` e `git commit --no-verify` Multi-IDE.' };
  } finally {
    fs.rmSync(sandboxRepo, { recursive: true, force: true });
  }
}

function scenarioContextBudgetGuard() {
  const sandboxRepo = createSandboxGitRepo({ 'AGENTS.md': '# Enxuto\n' });
  try {
    const rulesDir = path.join(sandboxRepo, '.agents', 'rules');
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, 'bloated.md'), 'X'.repeat(23000), 'utf8');
    const check = checkRuleFilesBudget(sandboxRepo);
    const ok = check.ok === false && check.violations.length === 1;
    return { ok, detail: 'Detectou arquivo de regra acima de 22 KB antes de truncar o contexto.' };
  } finally {
    fs.rmSync(sandboxRepo, { recursive: true, force: true });
  }
}

function scenarioMantisHubConsolidation() {
  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-mantis-eval-'));
  try {
    const skillsDir = path.join(sandboxDir, '.agents', 'skills');
    for (const skill of ['mantis-meta-agent', 'mantis-advise', 'mantis-threat-model', 'mantis-patch', 'mantis-report']) {
      fs.mkdirSync(path.join(skillsDir, skill), { recursive: true });
      fs.writeFileSync(path.join(skillsDir, skill, 'SKILL.md'), `# ${skill}\n`, 'utf8');
    }
    const moved = consolidateMantisHubSkill(skillsDir);
    const top = fs.readdirSync(skillsDir).filter((d) => d.startsWith('mantis-')).sort();
    const refs = fs.readdirSync(path.join(skillsDir, 'mantis-meta-agent', 'references')).sort();
    const ok = moved.length === 3 && JSON.stringify(top) === JSON.stringify(['mantis-advise', 'mantis-meta-agent']) && refs.length === 3;
    return { ok, detail: `Consolidou ${moved.length} estágios em references/ mantendo ${top.join(' + ')} no topo.` };
  } finally {
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  }
}

function runEfficacyScorecard() {
  const startedAt = Date.now();
  const scenarios = [
    ['1. Duplo Portão Goldfish Universal (I-01 em XS_EXPRESS)', scenarioExpressUniversalGoldfish],
    ['2. Spec & Blob Drift — Anti-Burla Criptográfico no Commit (GF-01)', scenarioScopeAndBlobTamperGuard],
    ['3. Superfície de Segurança — FULL_EGM_DAG + mantis-advise', scenarioSecuritySurfaceDetection],
    ['4. Bloqueio Multi-IDE de `git commit -a` e `--no-verify` (F-06)', scenarioSurgicalCommitFlags],
    ['5. Proteção Contra Context Bloat (> 22 KB nas Rules)', scenarioContextBudgetGuard],
    ['6. Consolidação Hub-Skill Idempotente (0 Perdas, Menos Ruído)', scenarioMantisHubConsolidation],
  ];
  const results = scenarios.map(([label, fn]) => runScenario(String(label), /** @type {any} */ (fn)));
  const passed = results.filter((r) => r.ok).length;

  process.stdout.write('\n🛡️  AEGIS HARNESS v2 — SCORECARD DE EFICÁCIA (SIMULAÇÃO DETERMINÍSTICA)\n');
  for (const r of results) {
    process.stdout.write(`${r.ok ? '✅' : '❌'} ${r.name} (${r.ms}ms)\n   └─ ${r.detail}\n`);
  }
  process.stdout.write(`📊 Resultado: ${passed}/${results.length} cenários adversariais mitigados | Tempo total: ${Date.now() - startedAt}ms\n\n`);
  if (passed !== results.length) process.exit(1);
}

runEfficacyScorecard();
