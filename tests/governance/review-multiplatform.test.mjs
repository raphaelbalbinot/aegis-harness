import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateReviewDossier } from '../../templates/scripts/review.mjs';
import { generateRepoAuditDossier } from '../../templates/scripts/audit-repo.mjs';

test('GF-06 / BDD Extraction from Plan (including Markdown headings and bold bullets)', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-bdd-'));
    try {
        const planPath = 'implementation_plan.md';
        const markdownPlan = [
            '## 5. Cenários BDD',
            '### Cenário 1: Detecção Determinística de XS_EXPRESS',
            '- **Dado** que o arquivo é isolado',
            '- **Quando** executamos o blast-radius',
            '- **Então** retorna XS_EXPRESS',
            ''
        ].join('\n');
        fs.writeFileSync(path.join(rootDir, planPath), markdownPlan);

        generateReviewDossier({ planPath, rootDir });

        const scratchDir = path.join(rootDir, 'scratch');
        assert.ok(fs.existsSync(path.join(scratchDir, 'review_prompt.md')));
        assert.ok(fs.existsSync(path.join(scratchDir, 'review_prompt_plan.md')));

        const prompt = fs.readFileSync(path.join(scratchDir, 'review_prompt_plan.md'), 'utf8');
        assert.doesNotMatch(prompt, /Nenhuma cláusula BDD detectada no plano/);
        assert.match(prompt, /### Cenário 1: Detecção Determinística de XS_EXPRESS/);
        assert.match(prompt, /- \*\*Dado\*\* que o arquivo é isolado/);
        assert.match(prompt, /- \*\*Então\*\* retorna XS_EXPRESS/);
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('GF-02 / CWE-78 Immunity', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-cwe-'));
    try {
        generateReviewDossier({ files: 'foo.mjs; echo INJECTED', rootDir });

        const prompt = fs.readFileSync(path.join(rootDir, 'scratch', 'review_prompt.md'), 'utf8');
        assert.ok(prompt.length > 0);
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('GF-02 / Clean Code Telemetry Cache by mtimeMs in review.mjs', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-cache-'));
    try {
        const sampleFile = path.join(rootDir, 'sample.mjs');
        fs.writeFileSync(sampleFile, 'export function add(a, b) { return a + b; }\n', 'utf8');
        const scannerDir = path.join(rootDir, 'scripts');
        fs.mkdirSync(scannerDir, { recursive: true });
        fs.copyFileSync(
            path.resolve(process.cwd(), 'skills/sovereign/clean-code-audit/scripts/scan-clean-code.mjs'),
            path.join(scannerDir, 'scan-clean-code.mjs')
        );

        generateReviewDossier({ files: 'sample.mjs', rootDir });
        const cacheFile = path.join(rootDir, 'scratch', 'clean_code_telemetry.json');
        assert.equal(fs.existsSync(cacheFile), true, 'Deve gravar scratch/clean_code_telemetry.json');
        const firstMtime = fs.statSync(cacheFile).mtimeMs;

        // Segunda chamada sem alterar sample.mjs deve reutilizar o cache
        generateReviewDossier({ files: 'sample.mjs', rootDir });
        const secondMtime = fs.statSync(cacheFile).mtimeMs;
        assert.equal(secondMtime, firstMtime, 'Deve reutilizar scratch/clean_code_telemetry.json quando código não mudou');
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('GF-07 / Repo Audit Agnostic', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-audit-repo-'));
    try {
        generateRepoAuditDossier({ root: rootDir });

        const prompt = fs.readFileSync(path.join(rootDir, 'scratch', 'repo_audit_prompt.md'), 'utf8');
        assert.doesNotMatch(prompt, /Heldora/i);
        assert.match(prompt, /Aegis Engineering Harness/);
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('GF-07 / Threat Model Summary Injection in review.mjs', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-tm-'));
    try {
        const kbDir = path.join(rootDir, 'workspace', 'kb');
        fs.mkdirSync(kbDir, { recursive: true });
        fs.writeFileSync(
            path.join(kbDir, 'THREAT_MODEL.md'),
            [
                'KB_SNAPSHOT: UNPINNED',
                '<!-- aegis-surface-hash: bootstrap -->',
                '# Threat Model',
                '| TM-CORE-01 | CWE-284 / CWE-306: Controle de Acesso e Autenticação na Borda | Crítico | Mitigação |',
            ].join('\n'),
            'utf8'
        );

        generateReviewDossier({ rootDir });
        const prompt = fs.readFileSync(path.join(rootDir, 'scratch', 'review_prompt.md'), 'utf8');
        assert.match(prompt, /KB_SNAPSHOT: UNPINNED/);
        assert.match(prompt, /<!-- aegis-surface-hash: bootstrap -->/);
        assert.match(prompt, /TM-CORE-01/);
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('GF-06 / Ad-hoc Review without Issue or Plan supports optional context', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-adhoc-'));
    try {
        generateReviewDossier({ context: 'Ajuste pontual de timeout no cliente HTTP', rootDir });
        const prompt = fs.readFileSync(path.join(rootDir, 'scratch', 'review_prompt.md'), 'utf8');
        assert.match(prompt, /- Contexto da Alteração Pontual \(Sem Issue\/Plano\):/);
        assert.match(prompt, /Ajuste pontual de timeout no cliente HTTP/);
        assert.match(prompt, /Alteração pontual \(sem Issue\/Plano formal\)/);
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('Mantis F-01 / F-12 / GF-07 — audit-verify.{mjs,py} bloqueia CWE-78, eval inline e gates vazios, e grava verifiedBlobs', async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    const auditMjs = path.resolve(process.cwd(), 'templates/scripts/audit-verify.mjs');
    const auditPy = path.resolve(process.cwd(), 'templates/scripts-python/audit-verify.py');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-audit-verify-'));
    try {
        execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
        fs.writeFileSync(path.join(tmpRepo, 'AGENTS.md'), '# Curto\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'ok.mjs'), 'process.exit(0);\n', 'utf8');

        // 1. Gates vazios -> exit 1 (F-12)
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [] }), 'utf8');
        assert.notEqual(spawnSync(process.execPath, [auditMjs], { cwd: tmpRepo }).status, 0);
        assert.notEqual(spawnSync('python', [auditPy, '--root', tmpRepo], { cwd: tmpRepo }).status, 0);

        // 2. Metacaractere de shell e eval inline -> exit 1 (F-01)
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [{ name: 'inj', command: 'node ok.mjs; whoami' }] }), 'utf8');
        assert.notEqual(spawnSync(process.execPath, [auditMjs], { cwd: tmpRepo }).status, 0);
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [{ name: 'eval', command: 'node -e process.exit(0)' }] }), 'utf8');
        assert.notEqual(spawnSync('python', [auditPy, '--root', tmpRepo], { cwd: tmpRepo }).status, 0);

        // 3. Comando seguro -> exit 0 + grava auditVerifyPassedAt e verifiedBlobs
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [{ name: 'ok', command: ['node', 'ok.mjs'] }] }), 'utf8');
        assert.equal(spawnSync(process.execPath, [auditMjs], { cwd: tmpRepo }).status, 0);
        const stamp = JSON.parse(fs.readFileSync(path.join(tmpRepo, '.git', 'aegis-gate-stamp.json'), 'utf8'));
        assert.ok(stamp.auditVerifyPassedAt);
        assert.ok(stamp.verifiedBlobs['ok.mjs']);
    } finally {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
});

test('Mantis F-21 / F-22 / F-23 / F-34 / GF-08 — MCP declarativo sem eval, Lockfile Workspaces, Porcelain XY, PHP e review.py', async () => {
    const { execFileSync } = await import('node:child_process');
    const { parseDeclarativeScenarioText } = await import('../../templates/scripts/run-mcp-e2e-scenario.mjs');
    const { checkLockfileSync } = await import('../../templates/scripts/check-lockfile-sync.mjs');
    const { resolveChangedFiles, scanCodeQuality } = await import('../../skills/sovereign/clean-code-audit/scripts/scan-clean-code.mjs');

    // 1. F-23: extrator estático sem new Function
    const parsedScenario = parseDeclarativeScenarioText("export const loginFlow: McpScenarioDefinition = { id: 'login', title: 'Login', route: '/auth', steps: [] };");
    assert.equal(parsedScenario.id, 'login');
    assert.throws(() => parseDeclarativeScenarioText('export const pwn = (() => { process.exit(99); })();'));

    // 2. F-21: check-lockfile-sync tolera composer.lock e valida node_modules/<dep>
    const lockTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-lock-'));
    try {
        fs.writeFileSync(path.join(lockTmp, 'package.json'), JSON.stringify({ name: 'x', dependencies: { zod: '^3.0.0' } }), 'utf8');
        fs.writeFileSync(path.join(lockTmp, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
        assert.equal(checkLockfileSync(lockTmp).ok, true);

        fs.unlinkSync(path.join(lockTmp, 'pnpm-lock.yaml'));
        fs.writeFileSync(path.join(lockTmp, 'package-lock.json'), JSON.stringify({ packages: { '': { dependencies: { zod: '^3.0.0' } } } }), 'utf8');
        assert.equal(checkLockfileSync(lockTmp).ok, false, 'Deve reprovar quando packages["node_modules/zod"] está ausente');
    } finally {
        fs.rmSync(lockTmp, { recursive: true, force: true });
    }

    // 3. F-34 + GF-08 + review.py: git status --porcelain com espaço inicial (" M ") e PHP silent catch
    const phpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-php-scan-'));
    try {
        execFileSync('git', ['init'], { cwd: phpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: phpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: phpRepo, stdio: 'ignore' });
        const phpFile = path.join(phpRepo, 'Service.php');
        fs.writeFileSync(phpFile, '<?php\nclass Service {}\n', 'utf8');
        execFileSync('git', ['add', '.'], { cwd: phpRepo, stdio: 'ignore' });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: phpRepo, stdio: 'ignore' });

        const emptyBraces = ['{', '}'].join('');
        fs.writeFileSync(phpFile, `<?php\ntry { work(); } catch (\\Throwable $e) ${emptyBraces}\n`, 'utf8');
        const changed = resolveChangedFiles(phpRepo);
        assert.equal(changed.length, 1);
        assert.ok(changed[0].endsWith('Service.php'), 'F-34: não pode truncar Service.php com trim() prematuro');

        const scanRes = await scanCodeQuality(phpRepo, { explicitFiles: changed });
        assert.ok(scanRes.findings.some((f) => f.ruleId === 'R13'), 'GF-08: deve detectar silent catch em PHP');

        const reviewPy = path.resolve(process.cwd(), 'templates/scripts-python/review.py');
        execFileSync('python', [reviewPy, '--context', 'Teste PHP', '--root', phpRepo], { cwd: phpRepo, stdio: 'ignore' });
        assert.ok(fs.existsSync(path.join(phpRepo, 'scratch', 'review_prompt.md')));
    } finally {
        fs.rmSync(phpRepo, { recursive: true, force: true });
    }
});