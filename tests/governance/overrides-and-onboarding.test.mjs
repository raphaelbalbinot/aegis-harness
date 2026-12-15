import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { copyTemplateScripts, installGitPreCommitHook } from '../../bin/init-harness.mjs';
import { runAegisCommit } from '../../templates/scripts/aegis-commit.mjs';
import { formatDoctorReport, runDoctor } from '../../templates/scripts/aegis-doctor.mjs';
import { evaluatePreToolUseHook, recordGateStamp } from '../../templates/scripts/aegis-hook-guard.mjs';
import { readEnforcementMode, readGoldfishStrictSchema } from '../../templates/scripts/aegis-modules.mjs';
import {
  clearWarnOverride,
  completeOnboarding,
  consumeHotfixToken,
  inspectBaselineStatus,
  issueHotfixToken,
  readActiveWarnOverride,
  readOnboardingState,
  removeBaselineFile,
  setWarnOverride,
  validateHotfixToken,
  writeOnboardingState,
} from '../../templates/scripts/aegis-overrides.mjs';
import { verifyGoldfishVerdict } from '../../templates/scripts/goldfish-verifier.mjs';

const REPO_ROOT = process.cwd();
const ONE_SECOND_MS = 1000;
const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * ONE_SECOND_MS;
const TWENTY_MINUTES_MS = 20 * 60 * ONE_SECOND_MS;
const MAX_OPERATIONAL_RULE_BYTES = 2048;
const createdDirs = [];

function createGitSandbox(prefix, { withCommit = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  createdDirs.push(dir);
  execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: dir, stdio: 'ignore', shell: false });
  execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: dir, stdio: 'ignore', shell: false });
  fs.writeFileSync(path.join(dir, 'harness.config.json'), JSON.stringify({ version: '2.4.0', enforcement: 'enforce', gates: [] }, null, 2), 'utf8');
  if (withCommit) {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const v = 1;\n', 'utf8');
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore', shell: false });
    execFileSync('git', ['commit', '-m', 'chore: init'], { cwd: dir, stdio: 'ignore', shell: false });
  }
  return dir;
}

describe('Overrides Auditados, Hotfix via Chat, Onboarding Brownfield & Schema Fallback (v2.5.0 / TM-10)', () => {
  after(() => {
    for (const dir of createdDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('S1: Modo Observação temporário prevalece sem alterar harness.config.json, rejeita >90d e expira automaticamente', () => {
    const repo = createGitSandbox('aegis-warn-ovr-');
    const cfgBefore = fs.readFileSync(path.join(repo, 'harness.config.json'), 'utf8');
    assert.equal(readEnforcementMode(repo), 'enforce');

    const deniedNoConfirm = setWarnOverride({ repoRoot: repo, reason: 'migração', days: 14, confirmHuman: false });
    assert.equal(deniedNoConfirm.ok, false);
    const deniedTooLong = setWarnOverride({ repoRoot: repo, reason: 'migração', days: 91, confirmHuman: true });
    assert.equal(deniedTooLong.ok, false);
    const deniedSubagent = setWarnOverride({ repoRoot: repo, reason: 'migração', days: 14, confirmHuman: true, env: { AEGIS_SUBAGENT: '1' } });
    assert.equal(deniedSubagent.ok, false);

    const nowMs = Date.now();
    const ok = setWarnOverride({ repoRoot: repo, reason: 'onboarding legado', days: 14, confirmHuman: true, nowMs });
    assert.equal(ok.ok, true);
    assert.equal(readEnforcementMode(repo), 'warn');
    assert.equal(fs.readFileSync(path.join(repo, 'harness.config.json'), 'utf8'), cfgBefore);

    const afterExpiry = readActiveWarnOverride(repo, { nowMs: nowMs + FIFTEEN_DAYS_MS });
    assert.equal(afterExpiry.active, false);
    assert.equal(afterExpiry.expired, true);

    assert.equal(clearWarnOverride({ repoRoot: repo, reason: 'pronto' }).cleared, true);
    assert.equal(readEnforcementMode(repo), 'enforce');
  });

  it('S1: Token de hotfix é uso único, ancorado em HEAD, bloqueia UNBORN e subagente/headless', () => {
    const unbornRepo = createGitSandbox('aegis-hotfix-unborn-', { withCommit: false });
    assert.equal(issueHotfixToken({ repoRoot: unbornRepo, reason: 'INC-1', confirmHuman: true }).ok, false);

    const repo = createGitSandbox('aegis-hotfix-tok-');
    assert.equal(issueHotfixToken({ repoRoot: repo, reason: 'INC-2', confirmHuman: true, env: { AEGIS_NON_INTERACTIVE: '1' } }).ok, false);

    const nowMs = Date.now();
    const issued = issueHotfixToken({ repoRoot: repo, reason: 'INC-402\nLinha extra', confirmHuman: true, nowMs });
    assert.equal(issued.ok, true);
    assert.equal(issued.reason, 'INC-402 Linha extra');
    assert.equal(validateHotfixToken(repo, { nowMs: nowMs + ONE_SECOND_MS }).valid, true);
    assert.equal(validateHotfixToken(repo, { nowMs: nowMs + TWENTY_MINUTES_MS }).valid, false);

    const consumed = consumeHotfixToken(repo);
    assert.equal(consumed.consumed, true);
    assert.equal(validateHotfixToken(repo).valid, false);
  });

  it('S1: inspectBaselineStatus e removeBaselineFile leem schema real e reportam contagem prévia', () => {
    const repo = createGitSandbox('aegis-base-stat-');
    assert.equal(inspectBaselineStatus(repo).exists, false);
    fs.writeFileSync(
      path.join(repo, '.aegis-baseline.json'),
      JSON.stringify({ schemaVersion: 1, updatedAt: '2026-12-14T00:00:00Z', gates: { 'Clean::cmd': 12, 'Dead::cmd': 5, 'Bad::cmd': -2 } }),
      'utf8',
    );
    const status = inspectBaselineStatus(repo);
    assert.equal(status.exists, true);
    assert.equal(status.totalFrozen, 17);
    assert.equal(status.gateCount, 2);

    const removed = removeBaselineFile({ repoRoot: repo, reason: 'limpeza concluída' });
    assert.equal(removed.removed, true);
    assert.equal(removed.previousTotalFrozen, 17);
    assert.equal(inspectBaselineStatus(repo).exists, false);
  });

  it('S2: aegis-commit.mjs --hotfix injeta trailer sanitizado, consome token pós-commit, opera sem FinOps e bloqueia guardrails F-07', async () => {
    const repo = createGitSandbox('aegis-hotfix-e2e-');
    copyTemplateScripts(repo, { force: true, withFinops: false });
    assert.equal(fs.existsSync(path.join(repo, '.agents', 'scripts', 'aegis-commit.mjs')), true);
    assert.equal(fs.existsSync(path.join(repo, '.agents', 'scripts', 'aegis-overrides.mjs')), true);
    installGitPreCommitHook(repo, { force: true });

    fs.writeFileSync(path.join(repo, 'src', 'app.js'), 'export const v = 2;\n', 'utf8');
    assert.equal(issueHotfixToken({ repoRoot: repo, reason: 'INC-402\nInjetado', confirmHuman: true }).ok, true);

    const cliOut = execFileSync(
      process.execPath,
      [path.join(repo, '.agents', 'scripts', 'aegis-commit.mjs'), '--hotfix', '--reason', 'INC-402\nInjetado', '--no-post-audit-issue', '--json', '-m', 'fix(checkout): hotfix emergencial', '--', 'src/app.js'],
      { cwd: repo, encoding: 'utf8', shell: false },
    );
    const res = JSON.parse(cliOut);
    assert.equal(res.committed, true);
    assert.equal(res.hotfix, true);
    assert.equal(res.finops.reason, 'finops-module-absent');
    const commitMsg = execFileSync('git', ['log', '-1', '--pretty=%B'], { cwd: repo, encoding: 'utf8', shell: false });
    assert.match(commitMsg, /Aegis-Hotfix-Bypass: INC-402 Injetado/);
    assert.equal(validateHotfixToken(repo).valid, false, 'Token deve ser consumido após commit bem-sucedido');
    assert.equal(fs.existsSync(path.join(repo, 'scratch', 'aegis-audit-trail.jsonl')), true);

    assert.equal(issueHotfixToken({ repoRoot: repo, reason: 'INC-999', confirmHuman: true }).ok, true);
    fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({ version: '2.4.0', enforcement: 'warn', gates: [] }, null, 2), 'utf8');
    await assert.rejects(
      () => runAegisCommit({
        repoRoot: repo,
        message: 'fix: tentativa de alterar guardrail',
        files: ['harness.config.json'],
        hotfix: true,
        reason: 'INC-999',
        noPostAuditIssue: true,
        noFinops: true,
      }),
      /Hotfix bloqueado \(F-07\)/,
    );

    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '<!-- aegis:managed -->\n# Managed\n', 'utf8');
    await assert.rejects(
      () => runAegisCommit({
        repoRoot: repo,
        message: 'fix: tentativa de alterar aegis:managed',
        files: ['AGENTS.md'],
        hotfix: true,
        reason: 'INC-999',
        noPostAuditIssue: true,
        noFinops: true,
      }),
      /Hotfix bloqueado \(aegis:managed\)/,
    );

    const envBypassRes = evaluatePreToolUseHook({
      cwd: repo,
      toolCall: { name: 'run_command', args: { CommandLine: 'AEGIS_HOTFIX_COMMIT=1 git commit -m "bypass"' } },
    });
    assert.equal(envBypassRes.decision, 'deny');
  });

  it('S2: BDD-01 (ACH-01) — runAegisCommit --hotfix bloqueia in-process F-07, aegis:managed e arquivo pré-staged mesmo sem hook pre-commit', async () => {
    const repo = createGitSandbox('aegis-hotfix-nohook-');
    assert.equal(fs.existsSync(path.join(repo, '.git', 'hooks', 'pre-commit')), false);
    assert.equal(issueHotfixToken({ repoRoot: repo, reason: 'INC-777', confirmHuman: true }).ok, true);

    fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({ version: '2.4.0', enforcement: 'warn', gates: [] }, null, 2), 'utf8');
    await assert.rejects(
      () => runAegisCommit({
        repoRoot: repo,
        message: 'fix: tentativa sem hook em guardrail',
        files: ['harness.config.json'],
        hotfix: true,
        reason: 'INC-777',
        noPostAuditIssue: true,
        noFinops: true,
      }),
      /Hotfix bloqueado \(F-07\)/,
    );
    assert.equal(validateHotfixToken(repo).valid, true, 'Token não deve ser consumido em hotfix bloqueado');

    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '<!-- aegis:managed -->\n# Managed\n', 'utf8');
    await assert.rejects(
      () => runAegisCommit({
        repoRoot: repo,
        message: 'fix: tentativa sem hook em aegis:managed',
        files: ['AGENTS.md'],
        hotfix: true,
        reason: 'INC-777',
        noPostAuditIssue: true,
        noFinops: true,
      }),
      /Hotfix bloqueado \(aegis:managed\)/,
    );

    execFileSync('git', ['add', 'harness.config.json'], { cwd: repo, stdio: 'ignore', shell: false });
    fs.writeFileSync(path.join(repo, 'src', 'app.js'), 'export const v = 3;\n', 'utf8');
    await assert.rejects(
      () => runAegisCommit({
        repoRoot: repo,
        message: 'fix: tentativa via guardrail pré-staged',
        files: ['src/app.js'],
        hotfix: true,
        reason: 'INC-777',
        noPostAuditIssue: true,
        noFinops: true,
      }),
      /Hotfix bloqueado \(F-07\)/,
    );
    assert.equal(validateHotfixToken(repo).valid, true, 'Token deve permanecer intacto após bloqueio de pré-staged');
  });

  it('S2: aegis-doctor exibe warn temporário, baseline e onboarding pendente em 1 tela', () => {
    const repo = createGitSandbox('aegis-doc-ovr-');
    setWarnOverride({ repoRoot: repo, reason: 'adaptação brownfield', days: 14, confirmHuman: true });
    writeOnboardingState(repo, { brownfield: true, pending: true });
    fs.writeFileSync(path.join(repo, '.aegis-baseline.json'), JSON.stringify({ schemaVersion: 1, updatedAt: '2026-12-14T00:00:00Z', gates: { 'Lint::cmd': 9 } }), 'utf8');

    const report = runDoctor(repo);
    assert.equal(report.harnessConfig.enforcement, 'warn');
    assert.equal(report.warnOverride.active, true);
    assert.equal(report.baseline.totalFrozen, 9);
    assert.equal(report.onboarding.pending, true);
    const text = formatDoctorReport(report);
    assert.match(text, /Modo Observação Temporário: ⚠ ATIVO/);
    assert.match(text, /Baseline \(\.aegis-baseline\.json\): ✔ ATIVO \(9 linha\(s\)/);
    assert.match(text, /Onboarding Brownfield: ⚠ PENDENTE/);

    completeOnboarding({ repoRoot: repo, chosenPreset: 'baseline+warn-14d' });
    assert.equal(readOnboardingState(repo).pending, false);
  });

  it('S3: init-harness.mjs grava onboarding pendente em brownfield (não em greenfield/--upgrade) e operational-modes.md respeita orçamento < 6 KB', () => {
    const brownfield = createGitSandbox('aegis-onb-bf-', { withCommit: true });
    execFileSync(process.execPath, [path.join(REPO_ROOT, 'bin', 'init-harness.mjs'), '--target', brownfield, '--agent', 'antigravity', '--skip-skills'], {
      cwd: REPO_ROOT, stdio: 'ignore', shell: false,
    });
    assert.equal(readOnboardingState(brownfield).pending, true);
    assert.equal(readOnboardingState(brownfield).brownfield, true);

    completeOnboarding({ repoRoot: brownfield, chosenPreset: 'enforce' });
    execFileSync(process.execPath, [path.join(REPO_ROOT, 'bin', 'init-harness.mjs'), '--target', brownfield, '--agent', 'antigravity', '--upgrade', '--skip-skills'], {
      cwd: REPO_ROOT, stdio: 'ignore', shell: false,
    });
    assert.equal(readOnboardingState(brownfield).pending, false, '--upgrade não deve reabrir onboarding');

    const greenfield = createGitSandbox('aegis-onb-gf-', { withCommit: false });
    execFileSync(process.execPath, [path.join(REPO_ROOT, 'bin', 'init-harness.mjs'), '--target', greenfield, '--agent', 'antigravity', '--skip-skills'], {
      cwd: REPO_ROOT, stdio: 'ignore', shell: false,
    });
    assert.equal(readOnboardingState(greenfield).pending, false);

    const ruleBytes = fs.statSync(path.join(REPO_ROOT, 'templates', 'rules', 'operational-modes.md')).size;
    assert.ok(ruleBytes <= MAX_OPERATIONAL_RULE_BYTES, `operational-modes.md deve ficar <= 2 KB (atual: ${ruleBytes} B)`);
  });

  it('S4: verifyGoldfishVerdict degrada com WARN quando schema JSONL é desconhecido + verdict-file SHA-256 válido, mas bloqueia modelo leve e strictSchema', () => {
    const repo = createGitSandbox('aegis-gf-schema-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-schema-'));
    const extVerdictDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-verdict-ext-'));
    createdDirs.push(brainDir, extVerdictDir);

    fs.mkdirSync(path.join(repo, 'scratch'), { recursive: true });
    const dossierContent = '# Review Dossier v2.5\nDiff body\n';
    fs.writeFileSync(path.join(repo, 'scratch', 'review_prompt.md'), dossierContent, 'utf8');
    const dossierSha = crypto.createHash('sha256').update(dossierContent).digest('hex');
    recordGateStamp(repo, 'auditVerifyPassedAt');
    recordGateStamp(repo, 'reviewDossierGeneratedAt');

    const verdictPath = path.join(extVerdictDir, 'verdict.md');
    fs.writeFileSync(verdictPath, `Dossier: ${dossierSha}\nVEREDITO: APROVADO\n`, 'utf8');

    const sessId = 'sess-unknown-schema';
    const logsDir = path.join(brainDir, sessId, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      `${JSON.stringify({ v2_event: 'turn_start', meta: { engine: 'gemini-5-alpha' } })}\n${JSON.stringify({ v2_event: 'turn_end', outcome: 'ok' })}\n`,
      'utf8',
    );

    const degraded = verifyGoldfishVerdict({ rootDir: repo, host: 'antigravity', subagentId: sessId, verdictFile: verdictPath, brainDir });
    assert.equal(degraded.ok, true);
    assert.equal(degraded.degradedSchemaFallback, true);

    fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({ version: '2.4.0', goldfish: { strictSchema: true }, gates: [] }), 'utf8');
    assert.equal(readGoldfishStrictSchema(repo), true);
    const blockedStrict = verifyGoldfishVerdict({ rootDir: repo, host: 'antigravity', subagentId: sessId, verdictFile: verdictPath, brainDir });
    assert.equal(blockedStrict.ok, false);
    assert.match(blockedStrict.reason ?? '', /strictSchema/);

    fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({ version: '2.4.0', gates: [] }), 'utf8');
    fs.writeFileSync(
      path.join(logsDir, 'transcript.jsonl'),
      `${JSON.stringify({ v2_event: 'turn_start', meta: { engine: 'gemini-3.8-flash-medium' } })}\n${JSON.stringify({ v2_event: 'turn_end', outcome: 'ok' })}\n`,
      'utf8',
    );
    const blockedFast = verifyGoldfishVerdict({ rootDir: repo, host: 'antigravity', subagentId: sessId, verdictFile: verdictPath, brainDir });
    assert.equal(blockedFast.ok, false);
    assert.match(blockedFast.reason ?? '', /modelo rápido\/mini/i);
  });
});
