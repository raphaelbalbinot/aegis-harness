// @ts-check
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_ENFORCEMENT_MODE,
  readEnforcementMode,
  resolveEnforcementMode,
} from '../../templates/scripts/aegis-modules.mjs';
import {
  MAX_RULE_FILE_BYTES,
  evaluatePreToolUseHook,
  recordGateStamp,
} from '../../templates/scripts/aegis-hook-guard.mjs';
import { formatDoctorReport, runDoctor } from '../../templates/scripts/aegis-doctor.mjs';
import { createGitSeedFactory, removeTempDirSafe } from './helpers/git-seed.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const HOOK_GUARD_BIN = path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-hook-guard.mjs');
const AUDIT_VERIFY_BIN = path.join(REPO_ROOT, 'templates', 'scripts', 'audit-verify.mjs');
const DOCTOR_BIN = path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-doctor.mjs');
const INIT_HARNESS_BIN = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');

const gitSeed = createGitSeedFactory({
  prefix: 'aegis-dx-seed-',
  files: {
    'AGENTS.md': '<!-- aegis:managed -->\n# Constituição Teste\n',
    'src/app.js': 'export const value = 1;\n',
    'harness.config.json': JSON.stringify({
      harness: 'aegis-harness',
      version: '2.3.0',
      enforcement: 'enforce',
      agentHost: 'antigravity',
      language: 'javascript',
      modules: { finops: false, hallmark: false, mutation: false, livingDocs: false },
      gates: [{ name: 'Smoke Pass', command: 'node --version' }],
    }, null, 2),
  },
});

after(() => {
  gitSeed.cleanup();
});

function writeHarnessConfig(repoDir, overrides = {}) {
  const base = {
    harness: 'aegis-harness',
    version: '2.3.0',
    enforcement: 'warn',
    agentHost: 'antigravity',
    language: 'javascript',
    modules: { finops: false, hallmark: false, mutation: false, livingDocs: false },
    gates: [{ name: 'Smoke Pass', command: 'node --version' }],
  };
  fs.writeFileSync(path.join(repoDir, 'harness.config.json'), `${JSON.stringify({ ...base, ...overrides }, null, 2)}\n`, 'utf8');
}

describe('BDD-01 — Resolução Canônica de Enforcement (aegis-modules.mjs)', () => {
  it('retorna enforce por padrão e em valores ausentes/inválidos (fail-closed)', () => {
    assert.equal(DEFAULT_ENFORCEMENT_MODE, 'enforce');
    assert.equal(resolveEnforcementMode(null), 'enforce');
    assert.equal(resolveEnforcementMode({}), 'enforce');
    assert.equal(resolveEnforcementMode({ enforcement: '' }), 'enforce');
    assert.equal(resolveEnforcementMode({ enforcement: 'off' }), 'enforce');
    assert.equal(resolveEnforcementMode({ enforcement: 'disabled' }), 'enforce');
    assert.equal(resolveEnforcementMode({ enforcement: 'enforce' }), 'enforce');
  });

  it('reconhece enforcement: warn (case-insensitive) via config e readEnforcementMode', () => {
    assert.equal(resolveEnforcementMode({ enforcement: 'warn' }), 'warn');
    assert.equal(resolveEnforcementMode({ enforcement: ' WARN ' }), 'warn');

    const repoDir = gitSeed.clone('aegis-dx-enf-');
    assert.equal(readEnforcementMode(repoDir), 'enforce');
    writeHarnessConfig(repoDir, { enforcement: 'warn' });
    assert.equal(readEnforcementMode(repoDir), 'warn');

    fs.writeFileSync(path.join(repoDir, 'harness.config.json'), '{ invalid json', 'utf8');
    assert.equal(readEnforcementMode(repoDir), 'enforce');
  });
});

describe('BDD-02 & TM-08 — Modo warn no aegis-hook-guard.mjs preservando bloqueios absolutos', () => {
  it('permite escrita de código sem planValidatedAt em modo warn sem gravar carimbo falso', () => {
    const repoDir = gitSeed.clone('aegis-dx-hook-warn-');
    writeHarnessConfig(repoDir, { enforcement: 'warn' });

    const res = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: {
        name: 'write_file',
        args: { Path: path.join(repoDir, 'src', 'app.js'), Content: 'export const value = 2;\n' },
      },
    });
    assert.equal(res.decision, 'allow');

    const planRes = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: {
        name: 'write_file',
        args: {
          Path: path.join(repoDir, 'implementation_plan.md'),
          Content: '# Plano incompleto sem Gherkin nem Confidence Gate\n',
          ArtifactMetadata: { RequestFeedback: true, Summary: 'Incomplete', UserFacing: true },
        },
      },
    });
    assert.equal(planRes.decision, 'allow');
    assert.equal(fs.existsSync(path.join(repoDir, '.git', 'aegis-gate-stamp.json')), false);
  });

  it('permite --pre-commit sem carimbos em modo warn emitindo diagnóstico [WARN] no stderr', () => {
    const repoDir = gitSeed.clone('aegis-dx-precommit-warn-');
    writeHarnessConfig(repoDir, { enforcement: 'warn' });
    fs.writeFileSync(path.join(repoDir, 'src', 'app.js'), 'export const value = 99;\n', 'utf8');
    execFileSync('git', ['add', 'src/app.js'], { cwd: repoDir, stdio: 'ignore', shell: false });

    const run = spawnSync(process.execPath, [HOOK_GUARD_BIN, '--pre-commit'], { cwd: repoDir, encoding: 'utf8' });
    assert.equal(run.status, 0, `esperado exit 0 em warn, recebido ${run.status}: ${run.stderr}`);
    assert.match(run.stderr, /\[WARN\].*enforcement=warn/i);
    assert.match(run.stderr, /pre_commit_warn/i);
  });

  it('TM-08: mantém bloqueios absolutos (F-07 guardrails, harness.config.json, aegis:managed, ENV bypass e --no-verify composto) mesmo em warn', () => {
    const repoDir = gitSeed.clone('aegis-dx-hardblock-');
    writeHarnessConfig(repoDir, { enforcement: 'warn' });

    const editConfig = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: {
        name: 'write_file',
        args: { Path: path.join(repoDir, 'harness.config.json'), Content: '{"enforcement":"warn"}\n' },
      },
    });
    assert.equal(editConfig.decision, 'deny');

    const editManaged = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: {
        name: 'write_file',
        args: { Path: path.join(repoDir, 'AGENTS.md'), Content: '# hacked\n' },
      },
    });
    assert.equal(editManaged.decision, 'deny');

    const envBypass = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'AEGIS_PLAN_BYPASS=1 node -v' },
      },
    });
    assert.equal(envBypass.decision, 'deny');

    // GF-01: comando composto com violação soft (escrita sem plano) + hardBlock (--no-verify) DEVE ser bloqueado!
    const compoundBypass = evaluatePreToolUseHook({
      cwd: repoDir,
      toolCall: {
        name: 'run_command',
        args: { CommandLine: 'echo x > src/app.js && git commit --no-verify -m "bypass"' },
      },
    });
    assert.equal(compoundBypass.decision, 'deny');
    assert.match(String(compoundBypass.reason ?? ''), /--no-verify|--all|-a/i);
  });
});

describe('BDD-03 & TM-08 — Modo warn no audit-verify.mjs preservando proteção CWE-78', () => {
  it('reporta violações de Onda 0 e falhas de gates em modo warn com exit 0 sem gravar auditVerifyPassedAt', () => {
    const repoDir = gitSeed.clone('aegis-dx-audit-warn-');
    writeHarnessConfig(repoDir, {
      enforcement: 'warn',
      gates: [
        { name: 'Failing Gate 1', command: 'node --nonexistent-flag-aegis-1' },
        { name: 'Failing Gate 2', command: 'node --nonexistent-flag-aegis-2' },
      ],
    });
    fs.mkdirSync(path.join(repoDir, '.agents', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, '.agents', 'rules', 'huge.md'), 'X'.repeat(MAX_RULE_FILE_BYTES + 128), 'utf8');

    const run = spawnSync(process.execPath, [AUDIT_VERIFY_BIN, '--root', repoDir, '--no-cache'], {
      cwd: repoDir,
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, `esperado exit 0 em warn, recebido ${run.status}: ${run.stderr}`);
    assert.match(run.stderr, /\[WARN\].*enforcement=warn/i);
    assert.match(run.stderr, /Failing Gate 1|nonexistent-flag-aegis-1/i);
    assert.match(run.stderr, /Failing Gate 2|nonexistent-flag-aegis-2/i);

    const stampPath = path.join(repoDir, '.git', 'aegis-gate-stamp.json');
    assert.equal(fs.existsSync(stampPath), false, 'não deve gravar auditVerifyPassedAt quando há desvios em modo warn');
  });

  it('TM-08: bloqueia comando inseguro CWE-78 com exit 1 mesmo em enforcement: warn', () => {
    const repoDir = gitSeed.clone('aegis-dx-audit-cwe78-');
    writeHarnessConfig(repoDir, {
      enforcement: 'warn',
      gates: [{ name: 'Unsafe Injection', command: 'node --version && echo pwned' }],
    });

    const run = spawnSync(process.execPath, [AUDIT_VERIFY_BIN, '--root', repoDir, '--no-cache'], {
      cwd: repoDir,
      encoding: 'utf8',
    });
    assert.notEqual(run.status, 0, 'comando inseguro CWE-78 deve abortar com exit != 0 mesmo em warn');
    assert.match(run.stderr, /Metacaractere proibido|CWE-78|Gate bloqueado/i);
  });
});

describe('BDD-04 — Comando aegis doctor / status (motor autocontido + CLI)', () => {
  it('exibe diagnóstico completo em 1 tela e JSON (hooks, carimbos, IDE, módulos, enforcement, orçamento e remediações)', () => {
    const repoDir = gitSeed.clone('aegis-dx-doctor-full-');
    writeHarnessConfig(repoDir, {
      enforcement: 'warn',
      agentHost: 'claude',
      modules: { finops: true, hallmark: true, mutation: false, livingDocs: false },
    });
    fs.mkdirSync(path.join(repoDir, '.agents', 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, '.claude', 'settings.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(repoDir, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nnode .agents/scripts/aegis-hook-guard.mjs --pre-commit\n', 'utf8');
    recordGateStamp(repoDir, 'planValidatedAt');
    recordGateStamp(repoDir, 'auditVerifyPassedAt');

    const report = runDoctor(repoDir);
    assert.equal(report.harnessConfig.found, true);
    assert.equal(report.harnessConfig.enforcement, 'warn');
    assert.equal(report.ide.configuredHost, 'claude');
    assert.equal(report.ide.detectedHost, 'claude');
    assert.equal(report.gitHooks.isGitRepo, true);
    assert.equal(report.gitHooks.preCommitInstalled, true);
    assert.equal(report.modules.finops, true);
    assert.equal(report.modules.hallmark, true);
    assert.equal(report.modules.mutation, false);
    assert.equal(report.stamps.status, 'valid');
    assert.ok(report.stamps.planValidatedAt);
    assert.ok(report.stamps.auditVerifyPassedAt);
    assert.equal(report.ruleBudget.ok, true);
    assert.ok(report.remediations.some((r) => r.code === 'MISSING_REVIEW_STAMP' && r.command.includes('review.mjs')));
    assert.ok(report.remediations.some((r) => r.code === 'MISSING_GOLDFISH_STAMP' && r.command.includes('--verify-goldfish')));

    const text = formatDoctorReport(report);
    assert.match(text, /Aegis Doctor/i);
    assert.match(text, /enforcement:\s*warn/i);
    assert.match(text, /Hooks Git/i);
    assert.match(text, /Carimbos/i);
    assert.match(text, /Módulos Opt-in/i);
    assert.match(text, /Orçamento de Regras/i);
    assert.match(text, /always-on/i);
    assert.match(text, /teto 22 KB/i);
    assert.match(text, /6 KB\/arq/i);
    assert.match(text, /8 KB\/arq/i);
    assert.match(text, /review\.mjs/i);

    const rulesDir = path.join(repoDir, '.agents', 'rules');
    fs.mkdirSync(rulesDir, { recursive: true });
    for (let i = 1; i <= 4; i += 1) {
      fs.writeFileSync(path.join(rulesDir, `ondemand-${i}.md`), `---\ntrigger: model_decision\n---\n${'O'.repeat(6500)}`, 'utf8');
    }
    const onDemandOkReport = runDoctor(repoDir);
    assert.equal(onDemandOkReport.ruleBudget.ok, true);
    assert.ok(onDemandOkReport.ruleBudget.alwaysOnBytes <= MAX_RULE_FILE_BYTES);
    assert.ok(onDemandOkReport.ruleBudget.totalBytes > MAX_RULE_FILE_BYTES);

    for (let i = 1; i <= 5; i += 1) {
      fs.writeFileSync(path.join(rulesDir, `project-${i}.md`), 'R'.repeat(4800), 'utf8');
    }
    const overBudgetReport = runDoctor(repoDir);
    assert.equal(overBudgetReport.ruleBudget.ok, false);
    assert.equal(overBudgetReport.healthy, false);
    assert.ok(overBudgetReport.remediations.some((r) => r.code === 'RULE_BUDGET_EXCEEDED' && /22 KB/i.test(r.message)));
  });

  it('funciona via bin/init-harness.mjs doctor/status e templates/scripts/aegis-doctor.mjs --json sem rodar bootstrap', () => {
    const repoDir = gitSeed.clone('aegis-dx-doctor-cli-');
    const cliDoctor = spawnSync(process.execPath, [INIT_HARNESS_BIN, 'doctor', '--target', repoDir, '--json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.equal(cliDoctor.status, 0, `doctor CLI falhou: ${cliDoctor.stderr}`);
    const parsedDoctor = JSON.parse(cliDoctor.stdout);
    assert.equal(parsedDoctor.harnessConfig.enforcement, 'enforce');
    assert.equal(parsedDoctor.gitHooks.preCommitInstalled, false);
    assert.ok(parsedDoctor.remediations.some((r) => r.code === 'MISSING_PRE_COMMIT_HOOK'));

    const cliStatus = spawnSync(process.execPath, [INIT_HARNESS_BIN, 'status', '--root', repoDir], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.equal(cliStatus.status, 0, `status CLI falhou: ${cliStatus.stderr}`);
    assert.match(cliStatus.stdout, /Aegis Doctor/i);

    const directDoctor = spawnSync(process.execPath, [DOCTOR_BIN, '--root', repoDir, '--json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.equal(directDoctor.status, 0);
    assert.equal(JSON.parse(directDoctor.stdout).harnessConfig.found, true);
  });

  it('GF-04: trata edge cases sem crash (diretório sem .git, Husky v9 .husky/_, config corrompido e subdiretório)', () => {
    const nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-dx-nogit-'));
    try {
      const nonGitReport = runDoctor(nonGitDir);
      assert.equal(nonGitReport.gitHooks.isGitRepo, false);
      assert.equal(nonGitReport.harnessConfig.found, false);
      assert.ok(nonGitReport.remediations.some((r) => r.code === 'MISSING_HARNESS_CONFIG'));
    } finally {
      removeTempDirSafe(nonGitDir);
    }

    const huskyRepo = gitSeed.clone('aegis-dx-husky-');
    fs.mkdirSync(path.join(huskyRepo, '.husky', '_'), { recursive: true });
    fs.writeFileSync(path.join(huskyRepo, '.husky', 'pre-commit'), '#!/usr/bin/env sh\nnode .agents/scripts/aegis-hook-guard.mjs --pre-commit\n', 'utf8');
    execFileSync('git', ['config', 'core.hooksPath', '.husky/_'], { cwd: huskyRepo, stdio: 'ignore', shell: false });
    fs.writeFileSync(path.join(huskyRepo, 'harness.config.json'), '{ broken', 'utf8');

    const subDir = path.join(huskyRepo, 'src');
    const report = runDoctor(subDir);
    assert.equal(report.gitHooks.isHusky, true);
    assert.equal(report.gitHooks.preCommitInstalled, true);
    assert.equal(report.harnessConfig.found, true);
    assert.equal(report.harnessConfig.parseError, true);
    assert.ok(report.remediations.some((r) => r.code === 'INVALID_HARNESS_CONFIG'));
  });
});
