// @ts-check
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { copyTemplateScripts, installGitPreCommitHook } from '../../bin/init-harness.mjs';
import { parseAegisCommitArgs, runAegisCommit } from '../../templates/scripts/aegis-commit.mjs';
import { checkBlastRadiusScopeAlignment } from '../../templates/scripts/audit-verify.mjs';
import { readGateStamp, recordGateStamp } from '../../templates/scripts/aegis-runtime-core.mjs';
import { checkRuleFilesBudget } from '../../templates/scripts/aegis-hook-guard.mjs';
import { resolveOrchestrationConfig } from '../../templates/scripts/aegis-modules.mjs';
import { buildGraph, calculateMultiTargetBlastRadius } from '../../templates/scripts/blast-radius.mjs';
import {
  detectAntigravityModel31Bug,
  isFastExecutionModel,
  readActiveSessionContextWindow,
  verifyHostReviewSession,
} from '../../templates/scripts/finops-ide-adapters.mjs';
import { loadActivePlans, registerPlanScope } from '../../templates/scripts/plan-collision.mjs';
import { generateReviewDossier } from '../../templates/scripts/review.mjs';
import { generatePlanReviewDossier } from '../../templates/scripts/plan-review-dossier.mjs';
import { createGitSeedFactory, removeTempDirSafe } from './helpers/git-seed.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BLAST_SCRIPT = path.join(REPO_ROOT, 'templates', 'scripts', 'blast-radius.mjs');
const AUDIT_VERIFY_SCRIPT = path.join(REPO_ROOT, 'templates', 'scripts', 'audit-verify.mjs');
const MAX_CONSTITUTION_BYTES = 6 * 1024;
const MAX_COMPACT_AGENTS_BYTES = 6000;
const MAX_TEMPLATE_AGENTS_BYTES = 5200;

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
        gates: [{ name: 'Quick Pass', command: 'node --version' }],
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
    assert.match(skillText, /--prepare-plan-review/);
    assert.match(skillText, /scratch\/plan_review_dossier\.md/);

    const hookText = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-hook-guard.mjs'), 'utf8');
    assert.match(hookText, /scripts\/plan-review-dossier\./);

    for (const rel of ['AGENTS.md', 'templates/AGENTS.template.md']) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      const bytes = Buffer.byteLength(content, 'utf8');
      assert.ok(bytes < MAX_CONSTITUTION_BYTES, `${rel} excedeu 6 KB (${bytes} bytes)`);
      assert.match(content, /--register/);
      assert.match(content, /--prepare-review/);
      assert.match(content, /--prepare-plan-review/);
      assert.match(content, /recommendedTestCommand/);
      assert.match(content, /nova ou alterada/i);
    }
  });

  it('S5: audit-verify Onda 0 bloqueia código fora do blast-radius (< 1s), respeita isenções/stale e modo warn', () => {
    const repo = seedFactory.clone('wave0-blast-scope-');
    // Sem carimbo de blast-radius: skip limpo (sem falso positivo em CI/unit tests)
    const noStampRes = checkBlastRadiusScopeAlignment(repo, ['src/helper-extra.mjs']);
    assert.equal(noStampRes.ok, true);
    assert.equal(noStampRes.skipped, true);

    recordGateStamp(repo, 'blastRadiusEvaluatedAt', {
      blastRadiusEvaluation: { evaluatedFiles: ['src/math.mjs'], ceremonyTier: 'FULL_EGM_DAG' },
    });

    // Arquivo novo fora do escopo (ex.: criado durante REFACTOR) bloqueia na Onda 0 via CLI
    fs.writeFileSync(path.join(repo, 'src', 'helper-extra.mjs'), 'export const extra = 1;\n', 'utf8');
    const blocked = spawnSync(process.execPath, [AUDIT_VERIFY_SCRIPT], { cwd: repo, encoding: 'utf8' });
    assert.notEqual(blocked.status, 0, 'Onda 0 deve falhar imediatamente para arquivo fora do blast-radius');
    assert.match(blocked.stderr, /blast_radius_scope_drift/);
    assert.match(blocked.stderr, /src\/helper-extra\.mjs/);
    assert.match(blocked.stderr, /--new/);
    assert.match(blocked.stderr, /\.gitignore/);

    // Comparação case-sensitive (GF-02) e arquivos isentos (docs/scratch)
    const caseMismatch = checkBlastRadiusScopeAlignment(repo, ['src/Math.mjs']);
    assert.equal(caseMismatch.ok, false);
    const exemptRes = checkBlastRadiusScopeAlignment(repo, ['docs/README.md', 'scratch/tmp.log', 'src/math.mjs']);
    assert.equal(exemptRes.ok, true);

    // Enforcement=warn emite [WARN] e prossegue (exit 0)
    const cfgPath = path.join(repo, 'harness.config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, enforcement: 'warn' }, null, 2), 'utf8');
    const warned = spawnSync(process.execPath, [AUDIT_VERIFY_SCRIPT], { cwd: repo, encoding: 'utf8' });
    assert.equal(warned.status, 0, `Warn mode deve prosseguir: ${warned.stderr}`);
    assert.match(warned.stderr, /\[WARN\].*blast_radius_scope_drift/);

    // Carimbo stale (HEAD avançou após blast-radius): skip limpo (GF-04)
    fs.unlinkSync(path.join(repo, 'src', 'helper-extra.mjs'));
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 0; }\n', 'utf8');
    execFileSync('git', ['add', 'src/math.mjs'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: advance head'], { cwd: repo, stdio: 'ignore' });
    const staleRes = checkBlastRadiusScopeAlignment(repo, ['src/auth/guard.mjs']);
    assert.equal(staleRes.ok, true);
    assert.equal(staleRes.skipped, true);
  });

  it('S6: blast-radius --prepare-plan-review gera dossiê seguro (single/multi), valida fail-closed pré-carimbo e redige segredos/binários', () => {
    const repo = seedFactory.clone('plan-dossier-');

    // Fail-closed pré-carimbo: sem --plan, --out fora de scratch/, --plan não-.md (GF-01, GF-02, GF-04)
    const noPlan = spawnSync(process.execPath, [BLAST_SCRIPT, 'src/math.mjs', '--prepare-plan-review', '--json'], { cwd: repo, encoding: 'utf8' });
    assert.notEqual(noPlan.status, 0);
    assert.equal(fs.existsSync(path.join(repo, '.git', 'aegis-gate-stamp.json')), false, 'Falha pré-carimbo não deve gravar stamp');

    const badOut = spawnSync(
      process.execPath,
      [BLAST_SCRIPT, 'src/math.mjs', '--register', '--issue', '998', '--prepare-plan-review', '--plan', 'implementation_plan.md', '--out', '../fora.md', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.notEqual(badOut.status, 0);
    assert.equal(fs.existsSync(path.join(repo, '.git', 'aegis-gate-stamp.json')), false);
    assert.equal(fs.existsSync(path.join(repo, '.git', 'active-plans.json')), false, 'Falha pré-carimbo não deve registrar colisão');

    // Escape de scratch/ via symlink/junction para raiz do repo (GF-01)
    fs.mkdirSync(path.join(repo, 'scratch'), { recursive: true });
    fs.symlinkSync(repo, path.join(repo, 'scratch', 'escape-dir'), process.platform === 'win32' ? 'junction' : 'dir');
    const symlinkEscape = spawnSync(
      process.execPath,
      [BLAST_SCRIPT, 'src/math.mjs', '--prepare-plan-review', '--plan', 'implementation_plan.md', '--out', 'scratch/escape-dir/AGENTS.md', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.notEqual(symlinkEscape.status, 0, 'Escape via symlink em scratch/ deve ser bloqueado');
    fs.unlinkSync(path.join(repo, 'scratch', 'escape-dir'));

    const badPlan = spawnSync(
      process.execPath,
      [BLAST_SCRIPT, 'src/math.mjs', '--prepare-plan-review', '--plan', 'src/math.mjs', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.notEqual(badPlan.status, 0);
    assert.equal(fs.existsSync(path.join(repo, '.git', 'aegis-gate-stamp.json')), false);

    // Single-target (GF-03)
    const singleRun = spawnSync(
      process.execPath,
      [BLAST_SCRIPT, 'src/math.mjs', '--prepare-plan-review', '--plan', 'implementation_plan.md', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(singleRun.status, 0, `Single-target falhou: ${singleRun.stderr}`);
    const singleJson = JSON.parse(singleRun.stdout);
    assert.equal(singleJson.planReviewDossier?.path, 'scratch/plan_review_dossier.md');
    assert.ok(singleJson.planReviewDossier?.bytes > 100);
    assert.deepEqual(singleJson.planReviewDossier?.targetFilesIncluded, ['src/math.mjs']);

    // Multi-target com --new, alvo inexistente ({ error }), arquivo grande truncado, sensível, template .env.example e binário (GF-02/GF-03/GF-06)
    const bigLines = Array.from({ length: 500 }, (_, i) => `export const line${i} = ${i};`).join('\n');
    fs.writeFileSync(path.join(repo, 'src', 'big.mjs'), `${bigLines}\n`, 'utf8');
    fs.writeFileSync(path.join(repo, '.env'), 'SECRET_KEY=topsecret\n', 'utf8');
    fs.writeFileSync(path.join(repo, '.env.example'), 'PUBLIC_API_URL=https://example.test\n', 'utf8');
    fs.mkdirSync(path.join(repo, '.agents', 'rules'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.agents', 'skills', 'billing-domain'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.agents', 'rules', 'project-tax.md'), '---\ndescription: Regras fiscais do cliente.\n---\n# Tax\n', 'utf8');
    fs.writeFileSync(path.join(repo, '.agents', 'skills', 'billing-domain', 'SKILL.md'), '---\nname: billing-domain\ndescription: Cálculo de faturas B2B.\n---\n# Billing\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'bin.dat'), Buffer.from([0x00, 0x01, 0x02, 0x61]));

    const multiRun = spawnSync(
      process.execPath,
      [
        BLAST_SCRIPT, 'src/math.mjs', 'src/big.mjs', '.env', '.env.example', 'src/bin.dat', 'src/nao-existe.mjs',
        '--new', 'src/new-helper.mjs',
        '--prepare-plan-review', '--plan', 'implementation_plan.md', '--json', '--compact',
      ],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(multiRun.status, 0, `Multi-target falhou: ${multiRun.stderr}`);
    const multiJson = JSON.parse(multiRun.stdout);
    assert.ok(multiJson.planReviewDossier?.truncatedFiles?.includes('src/big.mjs'));
    assert.equal(multiJson.projectCustomSkills?.length, 1);
    assert.equal(multiJson.projectCustomSkills[0].name, 'billing-domain');
    assert.equal(multiJson.requiredProjectRules?.length, 1);
    assert.equal(multiJson.requiredProjectRules[0].name, 'project-tax');
    const dossierText = fs.readFileSync(path.join(repo, 'scratch', 'plan_review_dossier.md'), 'utf8');
    assert.match(dossierText, /Confidence Gate/);
    assert.match(dossierText, /export function add/);
    assert.match(dossierText, /line0 \(L1\)/);
    assert.match(dossierText, /Alvo não resolvido/);
    assert.match(dossierText, /src\/new-helper\.mjs/);
    assert.match(dossierText, /CONTEÚDO OMITIDO POR SEGURANÇA/);
    assert.doesNotMatch(dossierText, /SECRET_KEY=topsecret/);
    assert.match(dossierText, /PUBLIC_API_URL=https:\/\/example\.test/, 'GF-02: .env.example real deve ser incluído com segurança no dossiê');
    assert.match(dossierText, /project-tax/, 'Dossiê do 1º Goldfish deve destacar requiredProjectRules');
    assert.match(dossierText, /billing-domain/, 'Dossiê do 1º Goldfish deve destacar projectCustomSkills');
    assert.match(dossierText, /CONTEÚDO BINÁRIO OMITIDO/);
    assert.match(dossierText, /<!-- aegis:static-prefix-end -->/);
    assert.ok(dossierText.indexOf('<!-- aegis:static-prefix-end -->') < dossierText.indexOf('## 1. Resumo Determinístico'));

    // ACH-02 (BDD-02 / GF-02 / TM-14): Symlink .env.sample -> .env (ou mock lstatSync em Windows sem Developer Mode) jamais vaza segredo no dossiê
    const sampleLinkPath = path.join(repo, '.env.sample');
    let realSymlinkCreated = false;
    try {
      fs.symlinkSync(path.join(repo, '.env'), sampleLinkPath);
      realSymlinkCreated = true;
    } catch {
      fs.writeFileSync(sampleLinkPath, 'SECRET_KEY=topsecret\n', 'utf8');
    }
    const origLstat = fs.lstatSync;
    if (!realSymlinkCreated) {
      fs.lstatSync = /** @type {any} */ ((targetPath, ...rest) => {
        const st = origLstat.call(fs, targetPath, ...rest);
        if (String(targetPath).replace(/\\/g, '/').endsWith('/.env.sample')) {
          return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { isSymbolicLink: () => true });
        }
        return st;
      });
    }
    try {
      generatePlanReviewDossier({
        repoRoot: repo,
        planPath: 'implementation_plan.md',
        blastReport: { ceremonyTier: 'FULL_EGM_DAG', targets: [{ target: '.env.sample', layer: 'UTILS', riskLevel: 'LOW' }] },
      });
    } finally {
      fs.lstatSync = origLstat;
    }
    const symlinkDossier = fs.readFileSync(path.join(repo, 'scratch', 'plan_review_dossier.md'), 'utf8');
    assert.match(symlinkDossier, /CONTEÚDO OMITIDO POR SEGURANÇA/, 'ACH-02: .env.sample symlinkado para .env deve ser omitido por segurança');
    assert.doesNotMatch(symlinkDossier, /SECRET_KEY=topsecret/, 'ACH-02: segredo jamais pode vazar via symlink em template .env.*');
  });

  it('S7: blast-radius XS_EXPRESS cirúrgico, --compact (GF-02) e orçamento ai-finops.md (BDD-01..03, BDD-05)', () => {
    const repo = seedFactory.clone('compact-surgical-');
    fs.writeFileSync(path.join(repo, 'src', 'filter-helper.mjs'), 'export function filterStatus(x) { return x; }\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'src', 'entry.mjs'), "import { filterStatus } from './filter-helper.mjs';\nexport const run = () => filterStatus('paid');\n", 'utf8');

    const surgical = spawnSync(
      process.execPath,
      [BLAST_SCRIPT, 'src/filter-helper.mjs', 'src/entry.mjs', '--json'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(surgical.status, 0, surgical.stderr);
    const surgicalJson = JSON.parse(surgical.stdout);
    assert.equal(surgicalJson.ceremonyTier, 'XS_EXPRESS', 'BDD-01: mudança cirúrgica (<=2 arqs, <=1 consumidor, sem segurança) deve ser XS_EXPRESS');
    assert.equal(surgicalJson.planGoldfishRequired, false);
    assert.equal(surgicalJson.codeGoldfishRequired, true);

    const secRun = spawnSync(process.execPath, [BLAST_SCRIPT, 'src/auth/guard.mjs', '--json'], { cwd: repo, encoding: 'utf8' });
    assert.equal(secRun.status, 0, secRun.stderr);
    assert.equal(JSON.parse(secRun.stdout).ceremonyTier, 'FULL_EGM_DAG');

    const fullRun = spawnSync(process.execPath, [BLAST_SCRIPT, 'src/filter-helper.mjs', 'src/entry.mjs', '--json'], { cwd: repo, encoding: 'utf8' });
    const compactRun = spawnSync(
      process.execPath,
      [BLAST_SCRIPT, 'src/filter-helper.mjs', 'src/entry.mjs', '--register', '--issue', '77', '--json', '--compact'],
      { cwd: repo, encoding: 'utf8' },
    );
    assert.equal(compactRun.status, 0, compactRun.stderr);
    assert.ok(compactRun.stdout.length < fullRun.stdout.length, '--compact deve reduzir o tamanho do stdout');
    const compactJson = JSON.parse(compactRun.stdout);
    assert.equal(compactJson.ceremonyTier, 'XS_EXPRESS');
    assert.equal(compactJson.targets[0].exportedSymbols, undefined);
    assert.equal(compactJson.planRegistration?.issue, '77');

    const MAX_RULE_FILE_BYTES = 6144;
    const aiFinopsSize = fs.statSync(path.join(REPO_ROOT, 'templates', 'rules', 'ai-finops.md')).size;
    assert.ok(aiFinopsSize < MAX_RULE_FILE_BYTES, `ai-finops.md deve ficar < 6 KB (atual: ${aiFinopsSize} B)`);
  });

  it('BDD-03 / BDD-04 (Issue #21): aegis-commit Passo 0 --verify-goldfish (+ --verdict-file), sensor 80K rotateSessionRecommended, cold start e detector gemini-3.1', async () => {
    const repo = seedFactory.clone('aegis-commit-gf-sensor-');
    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-commit-brain-'));
    const extVerdictDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-commit-ext-v-'));
    extraTempDirs.push(brainDir, extVerdictDir);

    // 1. Detector determinístico Antigravity gemini-3.1* (bug do alias Model: "pro") sem falso positivo em gemini-3.10
    const bug31 = detectAntigravityModel31Bug([
      { model: 'gemini-4-neon-high' },
      { model: 'models/gemini-3.1-pro-preview' },
      { model: 'gemini-3.10-future' },
    ]);
    assert.equal(bug31.detected, true);
    assert.deepEqual(bug31.offendingModels, ['models/gemini-3.1-pro-preview']);
    assert.match(bug31.recommendation, /inherit/i);
    assert.equal(detectAntigravityModel31Bug('gemini-3.10-flash').detected, false);

    // 2. Cold start (repositório sem sessão ativa de IDE): contextTokens = 0 e rotateSessionRecommended = false (GF-02)
    const emptyWindow = readActiveSessionContextWindow({ host: 'antigravity', brainDir, repoRoot: repo });
    assert.equal(emptyWindow.contextTokens, 0);
    assert.equal(emptyWindow.sessionId, null);

    // 3. Parse CLI de --verify-goldfish com <id> e sem <id> (--verdict-file) (GF-03)
    const parsedWithId = parseAegisCommitArgs(['--verify-goldfish', 'gf-123', '--host', 'antigravity', '-m', 'feat: ok', '--', 'src/math.mjs']);
    assert.equal(parsedWithId.verifyGoldfish, true);
    assert.equal(parsedWithId.subagentId, 'gf-123');
    const parsedVerdictOnly = parseAegisCommitArgs(['--verify-goldfish', '--verdict-file', extVerdictDir, '-m', 'feat: ok', '--', 'src/math.mjs']);
    assert.equal(parsedVerdictOnly.verifyGoldfish, true);
    assert.equal(parsedVerdictOnly.subagentId, undefined);
    assert.equal(parsedVerdictOnly.verdictFile, path.resolve(extVerdictDir));

    // 4. Passo 0 síncrono: reprova ANTES de staging, FinOps ou releasePlanScope quando veredito é REPROVADO ou scratch/ (CWE-22)
    copyTemplateScripts(repo, { force: true });
    execFileSync('git', ['add', '.agents/scripts'], { cwd: repo, stdio: 'ignore', shell: false });
    execFileSync('git', ['commit', '-m', 'chore: install hook scripts'], { cwd: repo, stdio: 'ignore', shell: false });
    installGitPreCommitHook(repo, { force: true });
    registerPlanScope({ issue: '21', files: ['src/math.mjs'], rootDir: repo });
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 1; }\n', 'utf8');
    generateReviewDossier({ rootDir: repo, planPath: 'implementation_plan.md', files: 'src/math.mjs' });
    recordGateStamp(repo, 'blastRadiusEvaluatedAt', {
      blastRadiusEvaluation: { ceremonyTier: 'FULL_EGM_DAG', evaluatedFiles: ['src/math.mjs'] },
    });
    recordGateStamp(repo, 'planValidatedAt');
    recordGateStamp(repo, 'auditVerifyPassedAt');
    recordGateStamp(repo, 'reviewDossierGeneratedAt');

    const badGfId = 'gf-rejected-21';
    const badLogs = path.join(brainDir, badGfId, '.system_generated', 'logs');
    fs.mkdirSync(badLogs, { recursive: true });
    fs.writeFileSync(
      path.join(badLogs, 'transcript.jsonl'),
      [
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-3.1-pro', tool_calls: [{ name: 'read_file', args: { Path: 'scratch/review_prompt.md' } }] }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-3.1-pro', content: 'REPROVADO: falta teste.' }),
      ].join('\n'),
      'utf8',
    );

    const commitCli = path.join(REPO_ROOT, 'templates', 'scripts', 'aegis-commit.mjs');
    const failedCli = spawnSync(
      process.execPath,
      [commitCli, '--verify-goldfish', badGfId, '--brain-dir', brainDir, '--no-finops', '--issue', '21', '-m', 'feat: blocked', '--', 'src/math.mjs'],
      { cwd: repo, encoding: 'utf8', shell: false },
    );
    assert.equal(failedCli.status, 1, 'CLI deve abortar com exit 1 quando Goldfish está REPROVADO');
    assert.equal(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: repo, encoding: 'utf8', shell: false }).trim(), '', 'Passo 0 não deve fazer git add em caso de falha');
    assert.ok(loadActivePlans(path.join(repo, '.git', 'active-plans.json')).plans['21'], 'Plano não deve ser liberado em falha do Passo 0');

    // 5. Sessão ativa com >= 80K tokens + Goldfish APROVADO -> carimba goldfishApprovedAt, passa no pre-commit e emite headSha + rotateSessionRecommended: true
    const canonicalRepo = fs.realpathSync.native(repo);
    const activeConvId = 'active-session-80k';
    const activeLogs = path.join(brainDir, activeConvId, '.system_generated', 'logs');
    fs.mkdirSync(activeLogs, { recursive: true });
    const nowIso = new Date(Date.now() + 3000).toISOString();
    fs.writeFileSync(
      path.join(activeLogs, 'transcript.jsonl'),
      [
        JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: nowIso, content: `Workspace: ${canonicalRepo}` }),
        JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: nowIso, model: 'gemini-4-neon-high', input_tokens: 1000, cache_read_tokens: 0, output_tokens: 100 }),
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(
      path.join(activeLogs, 'transcript_full.jsonl'),
      [
        JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: nowIso, content: `Workspace: ${canonicalRepo}` }),
        JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: nowIso, model: 'gemini-3.1-pro-preview', input_tokens: 12000, cache_read_tokens: 70000, output_tokens: 3000 }),
      ].join('\n'),
      'utf8',
    );

    const goodGfId = 'gf-approved-21';
    const goodLogs = path.join(brainDir, goodGfId, '.system_generated', 'logs');
    fs.mkdirSync(goodLogs, { recursive: true });
    fs.writeFileSync(
      path.join(goodLogs, 'transcript.jsonl'),
      [
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-3.1-pro-preview', tool_calls: [{ name: 'read_file', args: { Path: 'scratch/review_prompt.md' } }] }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-3.1-pro-preview', content: 'Auditoria concluída. APROVADO' }),
      ].join('\n'),
      'utf8',
    );
    const reviewInspect = verifyHostReviewSession({ host: 'antigravity', sessionId: goodGfId, brainDir });
    assert.equal(reviewInspect.ok, true);
    assert.equal(reviewInspect.antigravityModel31Bug?.detected, true, 'verifyHostReviewSession deve sinalizar bug gemini-3.1 no Antigravity');

    const okOutcome = await runAegisCommit({
      repoRoot: repo,
      message: 'feat(math): verified commit (#21)',
      files: ['src/math.mjs'],
      issue: '21',
      verifyGoldfish: true,
      subagentId: goodGfId,
      brainDir,
      noFinops: true,
    });
    assert.equal(okOutcome.committed, true);
    assert.equal(okOutcome.headSha, okOutcome.commitHash);
    assert.ok(okOutcome.headSha.length >= 40);
    assert.equal(okOutcome.contextTokens, 85000);
    assert.equal(okOutcome.contextLimitTokens, 80000);
    assert.equal(okOutcome.rotateSessionRecommended, true);
    assert.equal(okOutcome.antigravityModel31Bug?.detected, true);
    assert.equal(okOutcome.planReleased, true);

    // 6. Custom orchestration.contextLimitTokens em harness.config.json + --verdict-file externo com SHA-256
    const cfg = JSON.parse(fs.readFileSync(path.join(repo, 'harness.config.json'), 'utf8'));
    fs.writeFileSync(
      path.join(repo, 'harness.config.json'),
      JSON.stringify({ ...cfg, orchestration: { contextLimitTokens: 100000 } }, null, 2),
      'utf8',
    );
    execFileSync('git', ['add', 'harness.config.json'], { cwd: repo, stdio: 'ignore', shell: false });
    execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'commit', '-m', 'chore: set contextLimitTokens 100k'], { cwd: repo, stdio: 'ignore', shell: false });

    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 2; }\n', 'utf8');
    generateReviewDossier({ rootDir: repo, planPath: 'implementation_plan.md', files: 'src/math.mjs' });
    recordGateStamp(repo, 'blastRadiusEvaluatedAt', {
      blastRadiusEvaluation: { ceremonyTier: 'FULL_EGM_DAG', evaluatedFiles: ['src/math.mjs'] },
    });
    recordGateStamp(repo, 'planValidatedAt');
    recordGateStamp(repo, 'auditVerifyPassedAt');
    recordGateStamp(repo, 'reviewDossierGeneratedAt');

    const dossierSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, 'scratch', 'review_prompt.md'))).digest('hex');
    const extVerdictFile = path.join(extVerdictDir, 'gf_verdict.md');
    fs.writeFileSync(extVerdictFile, `SHA-256: ${dossierSha}\nAPROVADO\n`, 'utf8');

    const customLimitCli = spawnSync(
      process.execPath,
      [commitCli, '--verify-goldfish', '--verdict-file', extVerdictFile, '--brain-dir', brainDir, '--no-finops', '--json', '-m', 'feat(math): custom limit (#21)', '--', 'src/math.mjs'],
      { cwd: repo, encoding: 'utf8', shell: false },
    );
    assert.equal(customLimitCli.status, 0, `CLI --verdict-file falhou: ${customLimitCli.stderr}`);
    const parsedCliOut = JSON.parse(customLimitCli.stdout);
    assert.equal(parsedCliOut.contextTokens, 85000);
    assert.equal(parsedCliOut.contextLimitTokens, 100000);
    assert.equal(parsedCliOut.rotateSessionRecommended, false);
  });

  it('BDD-01..04 (Issues #22 & #24): Orquestração Híbrida Dual-Slot 80K/100K, guarda helium, resolveOrchestrationConfig e paridade de regras/orçamentos', async () => {
    // 1. resolveOrchestrationConfig: defaults fail-safe, safeInteger > 0 e Set(['tiered', 'inherit']) anti-prototype (GF-01, GF-02)
    assert.deepEqual(resolveOrchestrationConfig(null), { contextLimitTokens: 80000, flashContextLimitTokens: 100000, subagentModelStrategy: 'tiered' });
    assert.deepEqual(resolveOrchestrationConfig({ orchestration: { contextLimitTokens: -5, flashContextLimitTokens: -5, subagentModelStrategy: 'pro' } }), {
      contextLimitTokens: 80000,
      flashContextLimitTokens: 100000,
      subagentModelStrategy: 'tiered',
    });
    assert.deepEqual(resolveOrchestrationConfig({ orchestration: { contextLimitTokens: 80000.5, flashContextLimitTokens: 100000.5, subagentModelStrategy: 'toString' } }), {
      contextLimitTokens: 80000,
      flashContextLimitTokens: 100000,
      subagentModelStrategy: 'tiered',
    });
    assert.deepEqual(resolveOrchestrationConfig({ orchestration: { contextLimitTokens: '90000', flashContextLimitTokens: '120000', subagentModelStrategy: ' INHERIT ' } }), {
      contextLimitTokens: 80000,
      flashContextLimitTokens: 100000,
      subagentModelStrategy: 'inherit',
    });
    assert.deepEqual(resolveOrchestrationConfig({ orchestration: { contextLimitTokens: 96000, flashContextLimitTokens: 120000, subagentModelStrategy: 'inherit' } }), {
      contextLimitTokens: 96000,
      flashContextLimitTokens: 120000,
      subagentModelStrategy: 'inherit',
    });
    const inheritedOrch = Object.create({ flashContextLimitTokens: 120000, contextLimitTokens: 96000 });
    assert.deepEqual(resolveOrchestrationConfig({ orchestration: inheritedOrch }), {
      contextLimitTokens: 80000,
      flashContextLimitTokens: 100000,
      subagentModelStrategy: 'tiered',
    });

    const repoCfg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'harness.config.json'), 'utf8'));
    assert.deepEqual(repoCfg.orchestration, { contextLimitTokens: 80000, flashContextLimitTokens: 100000, subagentModelStrategy: 'tiered' });

    // 1b. Costura real init-harness.mjs: bootstrap gera orchestration default e --upgrade preserva válido / saneia inválido (BDD-01, GF-02)
    const initScript = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');
    const bootstrapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-orch-init-'));
    extraTempDirs.push(bootstrapDir);
    fs.writeFileSync(path.join(bootstrapDir, 'package.json'), JSON.stringify({ name: 'orch-app' }), 'utf8');
    execFileSync(process.execPath, [initScript, '--target', bootstrapDir, '--offline', '--skip-skills'], { stdio: 'ignore', shell: false });
    const generatedCfgPath = path.join(bootstrapDir, 'harness.config.json');
    const initialGenerated = JSON.parse(fs.readFileSync(generatedCfgPath, 'utf8'));
    assert.deepEqual(initialGenerated.orchestration, { contextLimitTokens: 80000, flashContextLimitTokens: 100000, subagentModelStrategy: 'tiered' });

    fs.writeFileSync(
      generatedCfgPath,
      JSON.stringify({ ...initialGenerated, orchestration: { contextLimitTokens: 96000, flashContextLimitTokens: 120000, subagentModelStrategy: 'inherit' } }, null, 2),
      'utf8',
    );
    execFileSync(process.execPath, [initScript, '--target', bootstrapDir, '--upgrade', '--offline', '--skip-skills'], { stdio: 'ignore', shell: false });
    const upgradedValid = JSON.parse(fs.readFileSync(generatedCfgPath, 'utf8'));
    assert.deepEqual(upgradedValid.orchestration, { contextLimitTokens: 96000, flashContextLimitTokens: 120000, subagentModelStrategy: 'inherit' });

    fs.writeFileSync(
      generatedCfgPath,
      JSON.stringify({ ...upgradedValid, orchestration: { contextLimitTokens: -10, flashContextLimitTokens: -10, subagentModelStrategy: 'pro' } }, null, 2),
      'utf8',
    );
    execFileSync(process.execPath, [initScript, '--target', bootstrapDir, '--upgrade', '--offline', '--skip-skills'], { stdio: 'ignore', shell: false });
    const upgradedSanitized = JSON.parse(fs.readFileSync(generatedCfgPath, 'utf8'));
    assert.deepEqual(upgradedSanitized.orchestration, { contextLimitTokens: 80000, flashContextLimitTokens: 100000, subagentModelStrategy: 'tiered' });

    // 2. Orçamento constitucional estrito e paridade templates/ <-> raiz dogfooding (Cenário 1 Issue #22, GF-03)
    const budget = checkRuleFilesBudget(REPO_ROOT);
    assert.equal(budget.ok, true, `Orçamento constitucional falhou: ${JSON.stringify(budget.violations)}`);
    const agentsRoot = fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8');
    const agentsTpl = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'AGENTS.template.md'), 'utf8');
    assert.ok(Buffer.byteLength(agentsRoot, 'utf8') <= MAX_COMPACT_AGENTS_BYTES);
    assert.ok(Buffer.byteLength(agentsTpl, 'utf8') <= MAX_TEMPLATE_AGENTS_BYTES);
    for (const content of [agentsRoot, agentsTpl]) {
      assert.match(content, /changedSinceLastRun/);
      assert.match(content, /aegis-commit\.mjs\s+--verify-goldfish/);
      assert.doesNotMatch(content, /1\s+`?self`?\s*\/\s*issue/i);
    }

    const issueWfRoot = fs.readFileSync(path.join(REPO_ROOT, '.agents', 'rules', 'issue-workflow.md'), 'utf8');
    const issueWfTpl = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'rules', 'issue-workflow.md'), 'utf8');
    const aiFinopsRoot = fs.readFileSync(path.join(REPO_ROOT, '.agents', 'rules', 'ai-finops.md'), 'utf8');
    const aiFinopsTpl = fs.readFileSync(path.join(REPO_ROOT, 'templates', 'rules', 'ai-finops.md'), 'utf8');
    assert.equal(issueWfRoot.replaceAll('templates/scripts/', '.agents/scripts/'), issueWfTpl);
    assert.equal(aiFinopsRoot, aiFinopsTpl);
    for (const content of [issueWfRoot, aiFinopsRoot]) {
      assert.doesNotMatch(content, /1\s+Subagente\s+`?self`?\s+Limpo\s+por\s+Issue|1\s+self\s+limpo/i);
    }

    // 3. Cenário 2 Issue #22: Dual-Slot flash/inherit 80K, changedSinceLastRun, --hub-index, aegis-goldfish sem send_message, 3 estados Portão 1 e guarda gemini-3.1
    const dagSkill = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'dag-slice-orchestrator', 'SKILL.md'), 'utf8');
    const gfSkill = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'egm-goldfish-review', 'SKILL.md'), 'utf8');
    for (const doc of [issueWfRoot, dagSkill]) {
      assert.match(doc, /aegis-builder/);
      assert.match(doc, /builderFlash/);
      assert.match(doc, /builderInherit/);
      assert.match(doc, /changedSinceLastRun/);
      assert.match(doc, /--hub-index/);
      assert.match(doc, /gemini-3\.1/);
    }
    assert.match(gfSkill, /aegis-goldfish/);
    assert.match(gfSkill, /APROVADO COM RESSALVAS/);
    assert.match(gfSkill, /REPROVADO ESTRUTURAL/);
    assert.match(gfSkill, /send_message/);
    assert.match(gfSkill, /SHA-256/);
    assert.match(gfSkill, /gemini-3\.1/);

    // 4. Issue #24 — BDD-02: isFastExecutionModel e bloqueio de gemini-helium-medium no 2º Portão Goldfish
    assert.equal(isFastExecutionModel('gemini-helium-medium'), true);
    assert.equal(isFastExecutionModel(''), false);
    assert.equal(isFastExecutionModel(null), false);
    assert.equal(isFastExecutionModel(undefined), false);
    assert.equal(isFastExecutionModel('gemini-4-neon-medium'), false);

    const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-i24-brain-'));
    extraTempDirs.push(brainDir);
    const heliumGfId = 'gf-helium-blocked-24';
    const heliumLogs = path.join(brainDir, heliumGfId, '.system_generated', 'logs');
    fs.mkdirSync(heliumLogs, { recursive: true });
    fs.writeFileSync(
      path.join(heliumLogs, 'transcript.jsonl'),
      [
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', tool_calls: [{ name: 'read_file', args: { Path: 'scratch/review_prompt.md' } }] }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', content: 'Auditoria concluída. APROVADO' }),
      ].join('\n'),
      'utf8',
    );
    const heliumCheck = verifyHostReviewSession({ host: 'antigravity', sessionId: heliumGfId, brainDir });
    assert.equal(heliumCheck.ok, false);
    assert.match(heliumCheck.reason ?? '', /modelo r[aá]pido\/mini/i);

    // BDD-03: seleção automática de flashContextLimitTokens (100K) vs contextLimitTokens (80K) + cold start + custom
    const repo = seedFactory.clone('aegis-i24-commit-');
    const emptyBrainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-i24-empty-brain-'));
    extraTempDirs.push(emptyBrainDir);

    // Cold start (model: '' -> 80K)
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 10; }\n', 'utf8');
    const coldRes = await runAegisCommit({
      repoRoot: repo, message: 'feat(math): cold start (#24)', files: ['src/math.mjs'], brainDir: emptyBrainDir, noFinops: true,
    });
    assert.equal(coldRes.contextTokens, 0);
    assert.equal(coldRes.contextLimitTokens, 80000);
    assert.equal(coldRes.rotateSessionRecommended, false);

    const canonicalRepo = fs.realpathSync.native(repo);
    const activeLogs = path.join(brainDir, 'active-session-i24', '.system_generated', 'logs');
    fs.mkdirSync(activeLogs, { recursive: true });
    const writeActiveTurn = ({ model, inputTokens, cacheReadTokens, outputTokens }) => {
      const ts = new Date(Date.now() + 5000).toISOString();
      fs.writeFileSync(
        path.join(activeLogs, 'transcript_full.jsonl'),
        [
          JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: ts, content: `Workspace: ${canonicalRepo}` }),
          JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: ts, model, input_tokens: inputTokens, cache_read_tokens: cacheReadTokens, output_tokens: outputTokens }),
        ].join('\n'),
        'utf8',
      );
    };

    // Sessão ativa gemini-helium-medium com 85.000 tokens -> 100K, rotateSessionRecommended: false
    writeActiveTurn({ model: 'gemini-helium-medium', inputTokens: 12000, cacheReadTokens: 70000, outputTokens: 3000 });
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 11; }\n', 'utf8');
    const helium85k = await runAegisCommit({
      repoRoot: repo, message: 'feat(math): helium 85k (#24)', files: ['src/math.mjs'], brainDir, noFinops: true,
    });
    assert.equal(helium85k.contextTokens, 85000);
    assert.equal(helium85k.contextLimitTokens, 100000);
    assert.equal(helium85k.rotateSessionRecommended, false);

    // Sessão ativa gemini-helium-medium com 100.000 tokens -> 100K, rotateSessionRecommended: true
    writeActiveTurn({ model: 'gemini-helium-medium', inputTokens: 20000, cacheReadTokens: 75000, outputTokens: 5000 });
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 12; }\n', 'utf8');
    const helium100k = await runAegisCommit({
      repoRoot: repo, message: 'feat(math): helium 100k (#24)', files: ['src/math.mjs'], brainDir, noFinops: true,
    });
    assert.equal(helium100k.contextTokens, 100000);
    assert.equal(helium100k.contextLimitTokens, 100000);
    assert.equal(helium100k.rotateSessionRecommended, true);

    // Sessão ativa gemini-4-neon-medium com 85.000 tokens -> 80K, rotateSessionRecommended: true
    writeActiveTurn({ model: 'gemini-4-neon-medium', inputTokens: 12000, cacheReadTokens: 70000, outputTokens: 3000 });
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 13; }\n', 'utf8');
    const neon85k = await runAegisCommit({
      repoRoot: repo, message: 'feat(math): neon 85k (#24)', files: ['src/math.mjs'], brainDir, noFinops: true,
    });
    assert.equal(neon85k.contextTokens, 85000);
    assert.equal(neon85k.contextLimitTokens, 80000);
    assert.equal(neon85k.rotateSessionRecommended, true);

    // Custom flashContextLimitTokens (120000) em harness.config.json com gemini-helium-medium a 100.000 tokens
    const clonedRepoCfg = JSON.parse(fs.readFileSync(path.join(repo, 'harness.config.json'), 'utf8'));
    fs.writeFileSync(
      path.join(repo, 'harness.config.json'),
      JSON.stringify({ ...clonedRepoCfg, orchestration: { contextLimitTokens: 80000, flashContextLimitTokens: 120000 } }, null, 2),
      'utf8',
    );
    writeActiveTurn({ model: 'gemini-helium-medium', inputTokens: 20000, cacheReadTokens: 75000, outputTokens: 5000 });
    fs.writeFileSync(path.join(repo, 'src', 'math.mjs'), 'export function add(a, b) { return a + b + 14; }\n', 'utf8');
    const customFlash = await runAegisCommit({
      repoRoot: repo, message: 'feat(math): custom flash 120k (#24)', files: ['src/math.mjs'], brainDir, noFinops: true,
    });
    assert.equal(customFlash.contextTokens, 100000);
    assert.equal(customFlash.contextLimitTokens, 120000);
    assert.equal(customFlash.rotateSessionRecommended, false);

    // BDD-04: Calibração do tier fast em dag-slice-orchestrator, paridade 1:1 de issue-workflow e orçamento constitucional
    assert.match(dagSkill, /flashContextLimitTokens/);
    assert.match(dagSkill, /100000/);
    const fastTierRow = dagSkill.split(/\r?\n/).find((line) => /^\|\s*\*\*`fast`\*\*/.test(line)) ?? '';
    assert.ok(fastTierRow.length > 0, 'Linha do tier fast deve existir na tabela de Tiers');
    assert.doesNotMatch(fastTierRow, /<=\s*4/, 'Trava <= 4 arquivos deve ser removida do tier fast');

    assert.match(issueWfRoot, /flashContextLimitTokens/);
    assert.equal(issueWfRoot.replaceAll('templates/scripts/', '.agents/scripts/'), issueWfTpl);
    assert.equal(checkRuleFilesBudget(REPO_ROOT).ok, true);

    // 5. Comparação relativa do modelo Goldfish com a sessão principal (parentModel + BDD-02b agnóstico de regex + GF-01 anti-self-selection)
    const parentRepo = seedFactory.clone('aegis-gf-parent-');
    const parentCanonicalRepo = fs.realpathSync.native(parentRepo);
    const parentBrainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-gf-parent-brain-'));
    extraTempDirs.push(parentBrainDir);

    const gfId = 'gf-helium-relative';
    const gfLogs = path.join(parentBrainDir, gfId, '.system_generated', 'logs');
    fs.mkdirSync(gfLogs, { recursive: true });
    const gfTranscriptPath = path.join(gfLogs, 'transcript.jsonl');
    fs.writeFileSync(
      gfTranscriptPath,
      [
        JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: `Workspace: ${parentCanonicalRepo}` }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', input_tokens: 500, output_tokens: 50, tool_calls: [{ name: 'read_file', args: { Path: 'scratch/review_prompt.md' } }] }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', input_tokens: 600, output_tokens: 80, content: 'Auditoria concluída. APROVADO' }),
      ].join('\n'),
      'utf8',
    );

    // BDD-01: parentModel igual ao modelo rápido do Goldfish -> ok: true (respeitou Model: "inherit")
    const sameFastRes = verifyHostReviewSession({
      host: 'antigravity', sessionId: gfId, brainDir: parentBrainDir, parentModel: 'gemini-helium-medium',
    });
    assert.equal(sameFastRes.ok, true);
    assert.equal(sameFastRes.model, 'gemini-helium-medium');

    // BDD-02: parentModel diferente do modelo do Goldfish -> ok: false citando parentModel
    const downgradeRes = verifyHostReviewSession({
      host: 'antigravity', sessionId: gfId, brainDir: parentBrainDir, parentModel: 'gemini-4-neon-medium',
    });
    assert.equal(downgradeRes.ok, false);
    assert.match(downgradeRes.reason ?? '', /divergiu.*gemini-4-neon-medium/i);

    // BDD-02b: divergência com nome arbitrário (zero dependência de regex flash/helium/mini)
    const futureGfId = 'gf-future-codename';
    const futureLogs = path.join(parentBrainDir, futureGfId, '.system_generated', 'logs');
    fs.mkdirSync(futureLogs, { recursive: true });
    fs.writeFileSync(
      path.join(futureLogs, 'transcript.jsonl'),
      [
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-future-codename', tool_calls: [{ name: 'read_file', args: { Path: 'scratch/review_prompt.md' } }] }),
        JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-future-codename', content: 'Auditoria concluída. APROVADO' }),
      ].join('\n'),
      'utf8',
    );
    const arbitraryDivergence = verifyHostReviewSession({
      host: 'antigravity', sessionId: futureGfId, brainDir: parentBrainDir, parentModel: 'gemini-4-neon-medium',
    });
    assert.equal(arbitraryDivergence.ok, false, 'Deve bloquear divergência mesmo quando o modelo não casa com regex flash/mini');
    assert.match(arbitraryDivergence.reason ?? '', /gemini-future-codename.*divergiu.*gemini-4-neon-medium/i);
    const arbitraryMatch = verifyHostReviewSession({
      host: 'antigravity', sessionId: futureGfId, brainDir: parentBrainDir, parentModel: 'gemini-future-codename',
    });
    assert.equal(arbitraryMatch.ok, true, 'Deve aprovar quando o codinome futuro coincide com parentModel');

    // BDD-03: sem parentModel (ou espaços) e sem rootDir -> fallback seguro bloqueando modelo rápido/mini
    const noParentRes = verifyHostReviewSession({ host: 'antigravity', sessionId: gfId, brainDir: parentBrainDir });
    assert.equal(noParentRes.ok, false);
    assert.match(noParentRes.reason ?? '', /modelo r[aá]pido\/mini/i);
    const blankParentRes = verifyHostReviewSession({ host: 'antigravity', sessionId: gfId, brainDir: parentBrainDir, parentModel: '   ' });
    assert.equal(blankParentRes.ok, false);
    assert.match(blankParentRes.reason ?? '', /modelo r[aá]pido\/mini/i);

    // BDD-04 (GF-01 anti-self-selection): sessão principal mais antiga em neon + Goldfish mais recente em helium -> deve excluir gfId e bloquear
    const parentId = 'parent-session-main';
    const parentLogs = path.join(parentBrainDir, parentId, '.system_generated', 'logs');
    fs.mkdirSync(parentLogs, { recursive: true });
    const parentTranscriptPath = path.join(parentLogs, 'transcript_full.jsonl');
    const writeParentSession = (modelName, ageOffsetMs) => {
      fs.writeFileSync(
        parentTranscriptPath,
        [
          JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: `Workspace: ${parentCanonicalRepo}` }),
          JSON.stringify({ step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', model: modelName, input_tokens: 4000, cache_read_tokens: 1000, output_tokens: 200 }),
        ].join('\n'),
        'utf8',
      );
      const targetTime = new Date(Date.now() + ageOffsetMs);
      fs.utimesSync(parentTranscriptPath, targetTime, targetTime);
    };

    writeParentSession('gemini-4-neon-medium', -10000);
    const newerTime = new Date(Date.now() + 5000);
    fs.utimesSync(gfTranscriptPath, newerTime, newerTime);
    const autoDowngrade = verifyHostReviewSession({
      host: 'antigravity', sessionId: gfId, rootDir: parentRepo, brainDir: parentBrainDir,
    });
    assert.equal(autoDowngrade.ok, false, 'GF-01: deve excluir o próprio gfId e detectar parentModel neon mais antigo');
    assert.match(autoDowngrade.reason ?? '', /divergiu.*gemini-4-neon-medium/i);

    // Quando a sessão principal também está em gemini-helium-medium -> aprovar (ok: true)
    writeParentSession('gemini-helium-medium', -10000);
    const autoSameFast = verifyHostReviewSession({
      host: 'antigravity', sessionId: gfId, rootDir: parentRepo, brainDir: parentBrainDir,
    });
    assert.equal(autoSameFast.ok, true, 'Deve aprovar quando a sessão principal auto-descoberta usa o mesmo modelo rápido');
  });
});
