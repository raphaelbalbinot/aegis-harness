// @ts-check
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runAegisCommit } from '../../templates/scripts/aegis-commit.mjs';
import { checkBlastRadiusScopeAlignment } from '../../templates/scripts/audit-verify.mjs';
import { readGateStamp, recordGateStamp } from '../../templates/scripts/aegis-runtime-core.mjs';
import { buildGraph, calculateMultiTargetBlastRadius } from '../../templates/scripts/blast-radius.mjs';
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
});
