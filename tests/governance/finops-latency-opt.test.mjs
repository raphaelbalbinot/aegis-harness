// @ts-check
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runAegisCommit } from '../../templates/scripts/aegis-commit.mjs';
import { readGateStamp, recordGateStamp } from '../../templates/scripts/aegis-runtime-core.mjs';
import { buildGraph, calculateMultiTargetBlastRadius } from '../../templates/scripts/blast-radius.mjs';
import { loadActivePlans, registerPlanScope } from '../../templates/scripts/plan-collision.mjs';
import { generateReviewDossier } from '../../templates/scripts/review.mjs';
import { createGitSeedFactory, removeTempDirSafe } from './helpers/git-seed.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BLAST_SCRIPT = path.join(REPO_ROOT, 'templates', 'scripts', 'blast-radius.mjs');
const AUDIT_VERIFY_SCRIPT = path.join(REPO_ROOT, 'templates', 'scripts', 'audit-verify.mjs');
const MAX_CONSTITUTION_BYTES = 6 * 1024;

describe('FinOps & Latency Optimization — Grouped Commands, Semantic Goldfish & Selective Living Docs', () => {
  const seedFactory = createGitSeedFactory({
    prefix: 'aegis-finops-opt-seed-',
    files: {
      'src/math.mjs': 'export function add(a, b) { return a + b; }\n',
      'src/auth/guard.mjs': 'export function allow(role) { return role === "admin"; }\n',
      'implementation_plan.md': '# Plano\n\n## 🎯 Confidence Gate (≥ 95%)\n- Global: 98%\n\nDado X Quando Y Então Z\n',
      'harness.config.json': JSON.stringify({
        language: 'javascript',
        autoSyncStacks: false,
        enforcement: 'enforce',
        modules: { finops: false, hallmark: false, mutation: false, livingDocs: false },
        gates: [{ name: 'Quick Pass', command: 'node -e "process.exit(0)"' }],
      }, null, 2),
    },
  });
  /** @type {string[]} */
  const extraTempDirs = [];

  after(() => {
    seedFactory.cleanup();
    for (const dir of extraTempDirs) removeTempDirSafe(dir);
  });

  it('S1: blast-radius --register calcula impacto, grava carimbo, registra plano (#ID) e bloqueia colisão/flags inválidas', () => {
    const repo = seedFactory.clone('aegis-br-reg-');
    const singleRun = spawnSync(process.execPath, [BLAST_SCRIPT, 'src/math.mjs', '--register', '--issue', '#901', '--json'], {
      cwd: repo, encoding: 'utf8', shell: false,
    });
    assert.equal(singleRun.status, 0, singleRun.stderr);
    const singleJson = JSON.parse(singleRun.stdout);
    assert.equal(singleJson.planRegistration?.hasCollision, false);
    assert.equal(singleJson.planRegistration?.issue, '901');
    const registryAfterSingle = loadActivePlans(path.join(repo, '.git', 'active-plans.json'));
    assert.deepEqual(registryAfterSingle.plans['901']?.files, ['src/math.mjs']);

    const collisionRun = spawnSync(process.execPath, [BLAST_SCRIPT, 'src/math.mjs', 'src/auth/guard.mjs', '--register', '--issue', '902', '--json'], {
      cwd: repo, encoding: 'utf8', shell: false,
    });
    assert.equal(collisionRun.status, 1);
    const collisionJson = JSON.parse(collisionRun.stdout);
    assert.equal(collisionJson.planRegistration?.hasCollision, true);

    const missingIssue = spawnSync(process.execPath, [BLAST_SCRIPT, 'src/math.mjs', '--register', '--json'], {
      cwd: repo, encoding: 'utf8', shell: false,
    });
    assert.equal(missingIssue.status, 1);

    const protoIssue = spawnSync(process.execPath, [BLAST_SCRIPT, 'src/math.mjs', '--register', '--issue', '__proto__', '--json'], {
      cwd: repo, encoding: 'utf8', shell: false,
    });
    assert.equal(protoIssue.status, 1);
  });

  it('S1b: blast-radius calcula docsUpdateScope para mudança estrutural/segurança vs. bugfix isolado', () => {
    const repo = seedFactory.clone('aegis-br-docs-');
    const fileMap = buildGraph(repo);

    const structural = calculateMultiTargetBlastRadius(['src/auth/guard.mjs'], fileMap, {
      plannedNewPaths: ['src/services/novo.mjs'],
    });
    assert.ok(structural.docsUpdateScope?.recommendedDocs.includes('docs/ARCHITECTURE.md'));
    assert.ok(structural.docsUpdateScope?.recommendedDocs.includes('workspace/kb/THREAT_MODEL.md'));
    assert.match(structural.docsUpdateScope?.businessRuleTrigger ?? '', /nova.*mudan[cç]a|alterada/i);

    const bugfix = calculateMultiTargetBlastRadius(['src/math.mjs'], fileMap);
    assert.deepEqual(bugfix.docsUpdateScope?.recommendedDocs, []);
    assert.equal(bugfix.docsUpdateScope?.structuralChangeDetected, false);
    assert.match(bugfix.docsUpdateScope?.businessRuleTrigger ?? '', /PRD\.md/);
  });

  it('S2: audit-verify --prepare-review gera dossiê offline via --plan quando verde e pula em warnMode com desvios', () => {
    const repo = seedFactory.clone('aegis-av-prep-');
    fs.writeFileSync(path.join(repo, 'harness.config.json'), JSON.stringify({
      language: 'javascript',
      autoSyncStacks: false,
      enforcement: 'enforce',
      modules: { finops: false, hallmark: false, mutation: false, livingDocs: false },
      gates: [{ name: 'Noop Gate', command: 'node --version' }],
    }, null, 2), 'utf8');

    const okRun = spawnSync(process.execPath, [
      AUDIT_VERIFY_SCRIPT, '--root', repo, '--prepare-review', '--plan', 'implementation_plan.md', '--files', 'src/math.mjs',
    ], { cwd: repo, encoding: 'utf8', shell: false });
    assert.equal(okRun.status, 0, okRun.stderr);
    const stamp = readGateStamp(repo);
    assert.ok(stamp?.auditVerifyPassedAt, 'auditVerifyPassedAt deve ser gravado');
    assert.ok(stamp?.reviewDossierGeneratedAt, 'reviewDossierGeneratedAt deve ser gravado por --prepare-review');
    assert.ok(fs.existsSync(path.join(repo, 'scratch', 'review_prompt.md')));

    const warnRepo = seedFactory.clone('aegis-av-warn-');
    fs.writeFileSync(path.join(warnRepo, 'harness.config.json'), JSON.stringify({
      language: 'javascript',
      autoSyncStacks: false,
      enforcement: 'warn',
      modules: { finops: false, hallmark: false, mutation: false, livingDocs: false },
      gates: [{ name: 'Failing Gate', command: 'node nonexistent-script-for-warn-test.mjs' }],
    }, null, 2), 'utf8');

    const warnRun = spawnSync(process.execPath, [
      AUDIT_VERIFY_SCRIPT, '--root', warnRepo, '--prepare-review', '--plan', 'implementation_plan.md',
    ], { cwd: warnRepo, encoding: 'utf8', shell: false });
    assert.equal(warnRun.status, 0, warnRun.stderr);
    assert.equal(fs.existsSync(path.join(warnRepo, 'scratch', 'review_prompt.md')), false, 'warnMode com desvios não deve gerar dossiê enganoso');
  });

  it('S2b: review.mjs reflete status real do carimbo auditVerifyPassedAt e foca o 2º Goldfish no semântico', () => {
    const repo = seedFactory.clone('aegis-rev-focus-');
    const unstampedPrompt = generateReviewDossier({
      rootDir: repo, planPath: 'implementation_plan.md', files: 'src/math.mjs',
    });
    assert.match(unstampedPrompt, /audit-verify n[aã]o carimbado neste HEAD/i);

    recordGateStamp(repo, 'auditVerifyPassedAt');
    const stampedPrompt = generateReviewDossier({
      rootDir: repo, planPath: 'implementation_plan.md', files: 'src/math.mjs', skipCleanCodeScan: true,
    });
    assert.match(stampedPrompt, /auditVerifyPassedAt/i);
    assert.match(stampedPrompt, /j[aá] validados deterministicamente a \$0/i);
    assert.match(stampedPrompt, /compatibilidade zumbi|seguran[cç]a sem[aâ]ntica/i);
  });

  it('S3: aegis-commit --issue libera plan-collision pós-commit (idempotente e preservado em falha)', async () => {
    const repo = seedFactory.clone('aegis-commit-rel-');
    registerPlanScope({ issue: '903', files: ['src/math.mjs'], rootDir: repo });
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 0; }\n', 'utf8');

    const res = await runAegisCommit({
      repoRoot: repo, message: 'feat(math): noop update (#903)', files: ['src/math.mjs'], issue: '#903', noFinops: true,
    });
    assert.equal(res.committed, true);
    assert.equal(res.planReleased, true);
    const afterCommit = loadActivePlans(path.join(repo, '.git', 'active-plans.json'));
    assert.equal(afterCommit.plans['903'], undefined);

    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return b + a; }\n', 'utf8');
    const idempotent = await runAegisCommit({
      repoRoot: repo, message: 'feat(math): idempotent release (#904)', files: ['src/math.mjs'], issue: '904', noFinops: true,
    });
    assert.equal(idempotent.committed, true);
    assert.equal(idempotent.planReleased, true);

    registerPlanScope({ issue: '905', files: ['src/math.mjs'], rootDir: repo });
    await assert.rejects(
      () => runAegisCommit({ repoRoot: repo, message: 'feat: empty commit fail', files: ['src/math.mjs'], issue: '905', noFinops: true }),
    );
    const afterFail = loadActivePlans(path.join(repo, '.git', 'active-plans.json'));
    assert.ok(afterFail.plans['905'], 'Plano deve permanecer registrado se o commit falhar');
  });

  it('S4: Constituição e skill Goldfish padronizam define_subagent read-only sem MCPs dentro do teto < 6 KB', () => {
    const skillText = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'egm-goldfish-review', 'SKILL.md'), 'utf8');
    assert.match(skillText, /EnableWriteTools:\s*false/);
    assert.match(skillText, /EnableMCPTools:\s*false/);
    assert.match(skillText, /EnableSubagentTools:\s*false/);
    assert.match(skillText, /--prepare-review/);

    for (const rel of ['AGENTS.md', 'templates/AGENTS.template.md']) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      const bytes = Buffer.byteLength(content, 'utf8');
      assert.ok(bytes < MAX_CONSTITUTION_BYTES, `${rel} excedeu 6 KB (${bytes} bytes)`);
      assert.match(content, /--register/);
      assert.match(content, /--prepare-review/);
      assert.match(content, /nova ou alterada/i);
    }
  });
});
