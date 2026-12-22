import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findCleanCodeScannerPath, generateReviewDossier } from '../../templates/scripts/review.mjs';

const MAX_COMPACT_CONSTITUTION_BYTES = 6000;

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
        const srcScannerDir = path.resolve(process.cwd(), 'skills/sovereign/clean-code-audit/scripts');
        for (const scriptName of fs.readdirSync(srcScannerDir)) {
            if (scriptName.endsWith('.mjs')) {
                fs.copyFileSync(path.join(srcScannerDir, scriptName), path.join(scannerDir, scriptName));
            }
        }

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

test('GF-08 / GF-06 / Obsolete legacy & absorbed scripts removed (audit-repo, run-mcp-e2e-scenario & review-context-signals)', () => {
    assert.equal(fs.existsSync(path.resolve(process.cwd(), 'templates/scripts/audit-repo.mjs')), false);
    assert.equal(fs.existsSync(path.resolve(process.cwd(), 'templates/scripts/run-mcp-e2e-scenario.mjs')), false);
    assert.equal(fs.existsSync(path.resolve(process.cwd(), 'templates/scripts/review-context-signals.mjs')), false);
});

test('GF-02 / findCleanCodeScannerPath prioritizes .agents/scripts and .agent/scripts before scripts/', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-scanner-prio-'));
    try {
        const legacyPath = path.join(rootDir, 'scripts', 'scan-clean-code.mjs');
        const dotAgentPath = path.join(rootDir, '.agent', 'scripts', 'scan-clean-code.mjs');
        const dotAgentsPath = path.join(rootDir, '.agents', 'scripts', 'scan-clean-code.mjs');

        fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
        fs.writeFileSync(legacyPath, '// legacy\n', 'utf8');
        assert.equal(findCleanCodeScannerPath(rootDir), legacyPath);

        fs.mkdirSync(path.dirname(dotAgentPath), { recursive: true });
        fs.writeFileSync(dotAgentPath, '// .agent\n', 'utf8');
        assert.equal(findCleanCodeScannerPath(rootDir), dotAgentPath);

        fs.mkdirSync(path.dirname(dotAgentsPath), { recursive: true });
        fs.writeFileSync(dotAgentsPath, '// .agents\n', 'utf8');
        assert.equal(findCleanCodeScannerPath(rootDir), dotAgentsPath);
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('BDD-06 / BDD-06b — review.mjs injeta DIAGRAM_STALENESS_CHECK e checklist obrigatório UI/UX apenas quando aplicável', async () => {
    const { execFileSync } = await import('node:child_process');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-review-ui-diag-'));
    try {
        execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: tmpRepo, stdio: 'ignore' });
        fs.mkdirSync(path.join(tmpRepo, 'docs', 'diagrams'), { recursive: true });
        fs.mkdirSync(path.join(tmpRepo, 'src', 'auth'), { recursive: true });
        fs.mkdirSync(path.join(tmpRepo, 'src', 'ui'), { recursive: true });
        fs.writeFileSync(path.join(tmpRepo, '.gitignore'), 'scratch/\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'docs', 'diagrams', 'auth.mmd'), '<!-- aegis-diagram-sources: src/auth/ -->\nflowchart LR\n  A-->B\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'src', 'auth', 'login.ts'), 'export const ok = 1;\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ modules: { livingDocs: true, finops: false, mutation: false } }), 'utf8');
        execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

        // 1. Apenas backend (src/auth/login.ts) alterado -> injeta DIAGRAM_STALENESS_CHECK (livingDocs: true), NÃO injeta checklist UI/UX
        fs.writeFileSync(path.join(tmpRepo, 'src', 'auth', 'login.ts'), 'export const ok = 2;\n', 'utf8');
        const backendDossier = generateReviewDossier({ context: 'Backend auth change', rootDir: tmpRepo });
        assert.match(backendDossier, /DIAGRAM_STALENESS_CHECK/);
        assert.match(backendDossier, /docs\/diagrams\/auth\.mmd/);
        assert.doesNotMatch(backendDossier, /CHECKLIST OBRIGATÓRIO DE SKILLS UI\/UX/);

        // 2. Toca arquivo de UI (.tsx) -> injeta checklist obrigatório com web-frontend.md + ux-engineering + gemini-frontend-design
        fs.writeFileSync(path.join(tmpRepo, 'src', 'ui', 'Card.tsx'), 'export function Card() { return null; }\n', 'utf8');
        const uiDossier = generateReviewDossier({ context: 'UI change', rootDir: tmpRepo });
        assert.match(uiDossier, /CHECKLIST OBRIGATÓRIO DE SKILLS UI\/UX/);
        assert.match(uiDossier, /ux-engineering/);
        assert.match(uiDossier, /gemini-frontend-design/);
        assert.match(uiDossier, /browser-testing-with-devtools/);

        // 3. Issue #2 (BDD-03 / GF-07): quando livingDocs está desabilitado, review.mjs omite DIAGRAM_STALENESS_CHECK (mas mantém gemini-frontend-design sempre ativo)
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ modules: { livingDocs: false, finops: false, mutation: false } }), 'utf8');
        const leanDossier = generateReviewDossier({ context: 'Lean change', rootDir: tmpRepo });
        assert.doesNotMatch(leanDossier, /DIAGRAM_STALENESS_CHECK/);
        assert.match(leanDossier, /gemini-frontend-design/);
    } finally {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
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

test('Mantis F-01 / F-12 / GF-07 — audit-verify.mjs bloqueia CWE-78, eval inline e gates vazios, e grava verifiedBlobs', async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    const auditMjs = path.resolve(process.cwd(), 'templates/scripts/audit-verify.mjs');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-audit-verify-'));
    try {
        execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
        fs.writeFileSync(path.join(tmpRepo, 'AGENTS.md'), '# Curto\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'ok.mjs'), 'process.exit(0);\n', 'utf8');

        // 1. Gates vazios -> exit 1 (F-12)
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [] }), 'utf8');
        assert.notEqual(spawnSync(process.execPath, [auditMjs], { cwd: tmpRepo }).status, 0);

        // 2. Metacaractere de shell e eval inline -> exit 1 (F-01)
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [{ name: 'inj', command: 'node ok.mjs; whoami' }] }), 'utf8');
        assert.notEqual(spawnSync(process.execPath, [auditMjs], { cwd: tmpRepo }).status, 0);
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [{ name: 'eval', command: 'node -e process.exit(0)' }] }), 'utf8');
        assert.notEqual(spawnSync(process.execPath, [auditMjs], { cwd: tmpRepo }).status, 0);
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ gates: [{ name: 'venvEval', command: '.venv/bin/python -c "import os"' }] }), 'utf8');
        assert.notEqual(spawnSync(process.execPath, [auditMjs], { cwd: tmpRepo }).status, 0);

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

test('Mantis F-21 / F-22 / F-34 / GF-01 / GF-08 — Lockfile Poliglota, Porcelain XY e PHP', async () => {
    const { execFileSync } = await import('node:child_process');
    const { checkLockfileSync } = await import('../../templates/scripts/check-lockfile-sync.mjs');
    const { resolveChangedFiles, scanCodeQuality } = await import('../../skills/sovereign/clean-code-audit/scripts/scan-clean-code.mjs');

    // 1. F-21: check-lockfile-sync tolera composer.lock e valida node_modules/<dep>
    const lockTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-lock-'));
    try {
        fs.writeFileSync(path.join(lockTmp, 'package.json'), JSON.stringify({ name: 'x', dependencies: { zod: '^3.0.0' } }), 'utf8');
        fs.writeFileSync(path.join(lockTmp, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
        assert.equal(checkLockfileSync(lockTmp).ok, true);

        fs.unlinkSync(path.join(lockTmp, 'pnpm-lock.yaml'));
        fs.writeFileSync(path.join(lockTmp, 'package-lock.json'), JSON.stringify({ packages: { '': { dependencies: { zod: '^3.0.0' } } } }), 'utf8');
        assert.equal(checkLockfileSync(lockTmp).ok, false, 'Deve reprovar quando packages["node_modules/zod"] está ausente');

        // GF-01: lockfile poliglota (Python uv.lock e PHP composer.lock)
        const pyLockTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-pylock-'));
        try {
            fs.writeFileSync(path.join(pyLockTmp, 'pyproject.toml'), '[project]\nname = "api"\ndependencies = ["fastapi"]\n', 'utf8');
            assert.equal(checkLockfileSync(pyLockTmp).ok, false, 'GF-01: pyproject.toml sem uv.lock/poetry.lock deve reprovar');
            fs.writeFileSync(path.join(pyLockTmp, 'uv.lock'), 'version = 1\n', 'utf8');
            assert.equal(checkLockfileSync(pyLockTmp).ok, true, 'GF-01: pyproject.toml + uv.lock sincronizado deve aprovar');
        } finally {
            fs.rmSync(pyLockTmp, { recursive: true, force: true });
        }
        const phpLockTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-phplock-'));
        try {
            fs.writeFileSync(path.join(phpLockTmp, 'composer.json'), '{"name":"app/php","require":{"monolog/monolog":"^3.0"}}\n', 'utf8');
            assert.equal(checkLockfileSync(phpLockTmp).ok, false, 'GF-01: composer.json sem composer.lock deve reprovar');
            fs.writeFileSync(path.join(phpLockTmp, 'composer.lock'), '{}\n', 'utf8');
            assert.equal(checkLockfileSync(phpLockTmp).ok, true, 'GF-01: composer.json + composer.lock deve aprovar');
        } finally {
            fs.rmSync(phpLockTmp, { recursive: true, force: true });
        }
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
    } finally {
        fs.rmSync(phpRepo, { recursive: true, force: true });
    }
});

test('Anti-Teatro 2º Goldfish (--verify-goldfish), ORPHAN_PRODUCTION_EXPORT e UI Smoke', async () => {
    const { execFileSync } = await import('node:child_process');
    const { detectTestOnlyExports, detectUiFilesTouched, verifyGoldfishVerdict, generateReviewDossier } = await import('../../templates/scripts/review.mjs');
    const { recordGateStamp } = await import('../../templates/scripts/aegis-hook-guard.mjs');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-goldfish-wire-'));
    const brainTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-brain-'));
    try {
        execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.email', 't@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo, stdio: 'ignore' });
        fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
        fs.mkdirSync(path.join(tmpRepo, 'tests'), { recursive: true });
        fs.writeFileSync(path.join(tmpRepo, 'src', 'base.ts'), 'export const init = 1;\n', 'utf8');
        execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

        // Cria export novo usado APENAS em teste (órfão de produção) + arquivo UI
        fs.writeFileSync(path.join(tmpRepo, 'src', 'progress.ts'), 'export function computeAtelieStageProgress() { return 1; }\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'tests', 'progress.test.ts'), 'import { computeAtelieStageProgress } from "../src/progress";\ncomputeAtelieStageProgress();\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'src', 'Panel.tsx'), 'export function Panel() { return null; }\n', 'utf8');

        const dossier = generateReviewDossier({ context: 'Wiring test', rootDir: tmpRepo });
        assert.match(dossier, /ORPHAN_PRODUCTION_EXPORT/);
        assert.match(dossier, /computeAtelieStageProgress/);
        assert.match(dossier, /UI SMOKE OBRIGATÓRIO/);
        assert.deepEqual(detectUiFilesTouched('?? src/Panel.tsx', ''), ['src/Panel.tsx']);

        // Conecta em produção -> deixa de ser órfão
        fs.writeFileSync(path.join(tmpRepo, 'src', 'Overview.tsx'), 'import { computeAtelieStageProgress } from "./progress";\nexport const x = computeAtelieStageProgress();\n', 'utf8');
        const diffText = '+++ b/src/progress.ts\n+export function computeAtelieStageProgress() { return 1; }\n';
        assert.equal(detectTestOnlyExports(tmpRepo, diffText).length, 0);

        // --verify-goldfish: rejeita modelo rápido (flash) e aprova subagente frio com APROVADO
        recordGateStamp(tmpRepo, 'auditVerifyPassedAt');
        recordGateStamp(tmpRepo, 'reviewDossierGeneratedAt');

        const badSubId = 'sub-flash-1';
        const badLogDir = path.join(brainTmp, badSubId, '.system_generated', 'logs');
        fs.mkdirSync(badLogDir, { recursive: true });
        fs.writeFileSync(
            path.join(badLogDir, 'transcript.jsonl'),
            `${JSON.stringify({ source: 'MODEL', model: 'gemini-3.8-flash-medium', content: 'Li scratch/review_prompt.md. APROVADO' })}\n`,
            'utf8'
        );
        const flashRes = verifyGoldfishVerdict({ rootDir: tmpRepo, subagentId: badSubId, brainDir: brainTmp });
        assert.equal(flashRes.ok, false, 'Deve rejeitar 2º Goldfish executado em modelo flash');

        const goodSubId = 'sub-carbon-2';
        const goodLogDir = path.join(brainTmp, goodSubId, '.system_generated', 'logs');
        fs.mkdirSync(goodLogDir, { recursive: true });
        // Simula transcript REAL do Antigravity: SYSTEM_MESSAGE inicial, read_file tool_call + output GENERIC contendo REPROVADO, e veredito via send_message!
        const realTranscriptLines = [
            JSON.stringify({ source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'Leia scratch/review_prompt.md' }),
            JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', tool_calls: [{ name: 'read_file', args: { Path: 'scratch/review_prompt.md' } }] }),
            JSON.stringify({ source: 'MODEL', type: 'GENERIC', content: 'Se houver defeito responda REPROVADO.' }),
            JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', tool_calls: [{ name: 'send_message', args: { Message: JSON.stringify('Auditoria nos 4 Eixos concluida. APROVADO') } }] }),
            JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high', content: 'Revisao enviada ao agente principal via send_message.' }),
        ].join('\n');
        fs.writeFileSync(path.join(goodLogDir, 'transcript.jsonl'), `${realTranscriptLines}\n`, 'utf8');

        // Path traversal em subagentId deve ser bloqueado
        const travRes = verifyGoldfishVerdict({ rootDir: tmpRepo, subagentId: '../evil', brainDir: brainTmp });
        assert.equal(travRes.ok, false, 'Path traversal em subagentId deve ser rejeitado');

        // Adulteracao pos-review NAO pode ser carimbada pelo --verify-goldfish
        fs.writeFileSync(path.join(tmpRepo, 'src', 'progress.ts'), 'export function computeAtelieStageProgress() { return 999; }\n', 'utf8');
        execFileSync('git', ['add', 'src/progress.ts'], { cwd: tmpRepo, stdio: 'ignore' });
        const goodRes = verifyGoldfishVerdict({ rootDir: tmpRepo, subagentId: goodSubId, brainDir: brainTmp });
        assert.equal(goodRes.ok, true, 'Deve aprovar 2º Goldfish real via send_message ignorando GENERIC');
        const { evaluatePreToolUseHook } = await import('../../templates/scripts/aegis-hook-guard.mjs');
        const tamperRes = evaluatePreToolUseHook({
            cwd: tmpRepo,
            toolCall: { name: 'run_command', args: { CommandLine: 'git commit -m "sneaky tamper"' } },
        });
        assert.equal(tamperRes.decision, 'deny', 'verifiedBlobs deve permanecer intacto apos goldfishApprovedAt e barrar adulteracao');
    } finally {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
        fs.rmSync(brainTmp, { recursive: true, force: true });
    }
});

test('BDD-01 (Issue #1): LIVING_DOCS_DRIFT_CHECK sinaliza mudanca arquitetural sem atualizacao de docs/ARCHITECTURE.md', async () => {
    const { execFileSync } = await import('node:child_process');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-sdd-drift-'));
    try {
        execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: tmpRepo, stdio: 'ignore' });
        fs.mkdirSync(path.join(tmpRepo, 'docs'), { recursive: true });
        fs.writeFileSync(path.join(tmpRepo, '.gitignore'), 'scratch/\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'docs', 'ARCHITECTURE.md'), '# Arquitetura\nBanco: MariaDB\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify({ modules: { livingDocs: true } }), 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { mariadb: '1.0.0' } }), 'utf8');
        execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore' });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore' });

        // Altera manifesto arquitetural sem atualizar docs/ARCHITECTURE.md -> dispara alerta
        fs.writeFileSync(path.join(tmpRepo, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { pg: '8.0.0' } }), 'utf8');
        const dossierDrift = generateReviewDossier({ context: 'Migracao DB', rootDir: tmpRepo });
        assert.match(dossierDrift, /LIVING_DOCS_DRIFT_CHECK/, 'Deve emitir alerta de drift arquitetural');
        assert.match(dossierDrift, /package\.json/, 'Deve listar o manifesto alterado');

        // Atualiza docs/ARCHITECTURE.md -> alerta desaparece
        fs.writeFileSync(path.join(tmpRepo, 'docs', 'ARCHITECTURE.md'), '# Arquitetura\nBanco: PostgreSQL\n', 'utf8');
        const dossierSynced = generateReviewDossier({ context: 'Migracao DB sincronizada', rootDir: tmpRepo });
        assert.doesNotMatch(dossierSynced, /LIVING_DOCS_DRIFT_CHECK/, 'Alerta deve desaparecer quando ARCHITECTURE.md acompanha a mudanca');
    } finally {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
});

test('BDD-02 (Issue #1): audit-verify.mjs --baseline captura baseline estatico, aplica ratchet e nunca relaxa suite de testes', async () => {
    const { execFileSync } = await import('node:child_process');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-baseline-ratchet-'));
    const auditScript = path.resolve('templates/scripts/audit-verify.mjs');
    try {
        execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
        const failScript = path.join(tmpRepo, 'static-check.mjs');
        fs.writeFileSync(failScript, 'const n = Number(process.env.ERR_COUNT ?? 2); for (let i = 1; i <= n; i++) process.stderr.write(`lint-err-${i}\\n`); process.exit(1);\n', 'utf8');
        const cfg = {
            gates: [
                { name: 'Static Lint', command: 'node static-check.mjs' },
            ],
        };
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify(cfg, null, 2), 'utf8');

        // 1) --baseline captura exatamente 2 linhas de erro
        const baseOut = execFileSync(process.execPath, [auditScript, '--root', tmpRepo, '--baseline'], {
            cwd: tmpRepo,
            env: { ...process.env, ERR_COUNT: '2' },
            encoding: 'utf8',
        });
        assert.match(baseOut, /Baseline gravado em .*\.aegis-baseline\.json/i);
        const baselineJson = JSON.parse(fs.readFileSync(path.join(tmpRepo, '.aegis-baseline.json'), 'utf8'));
        assert.equal(baselineJson.gates['Static Lint::node static-check.mjs'], 2);

        // 2) Rodar com <= 2 erros passa via ratchet
        const passOut = execFileSync(process.execPath, [auditScript, '--root', tmpRepo, '--no-cache'], {
            cwd: tmpRepo,
            env: { ...process.env, ERR_COUNT: '2' },
            encoding: 'utf8',
        });
        assert.match(passOut, /\[baseline-ratchet: 2\/2\]/);

        // 3) Aumentar para 3 erros bloqueia (ratchet nunca permite regressao)
        assert.throws(
            () => execFileSync(process.execPath, [auditScript, '--root', tmpRepo, '--no-cache'], {
                cwd: tmpRepo,
                env: { ...process.env, ERR_COUNT: '3' },
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'pipe'],
            }),
            'Aumentar erros acima do baseline deve falhar'
        );

        // 4) Suite de testes (node --test) NUNCA e aceita pelo baseline
        const testFailCfg = {
            gates: [
                { name: 'Unit Tests', command: 'node --test missing-file.test.mjs' },
            ],
        };
        fs.writeFileSync(path.join(tmpRepo, 'harness.config.json'), JSON.stringify(testFailCfg, null, 2), 'utf8');
        fs.writeFileSync(path.join(tmpRepo, '.aegis-baseline.json'), JSON.stringify({
            schemaVersion: 1,
            gates: { 'Unit Tests::node --test missing-file.test.mjs': 99 },
        }), 'utf8');
        assert.throws(
            () => execFileSync(process.execPath, [auditScript, '--root', tmpRepo, '--no-cache'], {
                cwd: tmpRepo,
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'pipe'],
            }),
            'Suite de testes falhando nunca pode ser aceita por baseline'
        );
    } finally {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
});

test('BDD-01..BDD-03 (GF-01..GF-06): paridade cross-IDE dos 4 Eixos do 1º e 2º Portão Goldfish + Acervo Documental', () => {
    const repoRoot = process.cwd();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-goldfish-parity-'));
    try {
        generateReviewDossier({ context: 'Paridade dos 4 eixos Goldfish', rootDir: tmpDir });
        const dossier = fs.readFileSync(path.join(tmpDir, 'scratch', 'review_prompt.md'), 'utf8');
        const skill = fs.readFileSync(path.join(repoRoot, 'skills', 'sovereign', 'egm-goldfish-review', 'SKILL.md'), 'utf8');
        const claude = fs.readFileSync(path.join(repoRoot, 'templates', 'claude-agents', 'goldfish-auditor.md'), 'utf8');
        const opencode = fs.readFileSync(path.join(repoRoot, 'templates', 'opencode', 'agents', 'goldfish-auditor.md'), 'utf8');
        const agentsTpl = fs.readFileSync(path.join(repoRoot, 'templates', 'AGENTS.template.md'), 'utf8');

        const gate1Patterns = [/pre-?mortem|cold start/i, /occam/i, /efeitos colaterais|git status/i, /acervo documental/i];
        for (const [name, content] of [['SKILL.md', skill], ['claude-auditor', claude], ['opencode-auditor', opencode]]) {
            for (const rx of gate1Patterns) assert.match(content, rx, `Portão 1 em ${name} deve cobrir ${rx}`);
        }

        const gate2Patterns = [
            /offline-?safe/i, /cleanup|finally/i,
            /ORPHAN_PRODUCTION_EXPORT/i, /gloss[aá]rio/i, /estado legado|legados?/i, /UI Smoke|navegador/i,
            /CWE-78/i, /CWE-918|SSRF/i, /prototype pollution|__proto__/i, /CWE-284|AuthZ|IDOR/i,
            /simula[cç][aã]o.*mental/i, /CRAP/i,
        ];
        for (const [name, content] of [['review_prompt.md', dossier], ['SKILL.md', skill], ['claude-auditor', claude], ['opencode-auditor', opencode]]) {
            for (const rx of gate2Patterns) assert.match(content, rx, `Portão 2 em ${name} deve cobrir ${rx}`);
        }

        assert.match(agentsTpl, /Acervo Documental/i, 'AGENTS.template.md deve exigir checagem de Acervo Documental no plano');
        assert.ok(Buffer.byteLength(agentsTpl, 'utf8') <= MAX_COMPACT_CONSTITUTION_BYTES, `AGENTS.template.md deve permanecer <= ${MAX_COMPACT_CONSTITUTION_BYTES} bytes`);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('BDD-08 / BDD-08b / GF-02: --verify-goldfish Multi-IDE síncrono (--host claude|codex|opencode + auto-discovery), --verdict-file blindado com SHA-256, detectTestOnlyExports 10 stacks e diff > 1MB', async () => {
    const { execFileSync, spawnSync } = await import('node:child_process');
    const crypto = await import('node:crypto');
    const { detectTestOnlyExports, generateReviewDossier, verifyGoldfishVerdict } = await import('../../templates/scripts/review.mjs');
    const { recordGateStamp } = await import('../../templates/scripts/aegis-runtime-core.mjs');
    const reviewCli = path.resolve(process.cwd(), 'templates/scripts/review.mjs');

    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-multiide-gf-'));
    const ideHomes = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ide-homes-'));
    const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-ext-verdict-'));
    try {
        execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore', shell: false });
        execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: repoDir, stdio: 'ignore', shell: false });
        execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: repoDir, stdio: 'ignore', shell: false });
        fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(repoDir, '.gitignore'), 'scratch/\n', 'utf8');
        fs.writeFileSync(path.join(repoDir, 'src', 'seed.ts'), 'export const seed = 1;\n', 'utf8');
        execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore', shell: false });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore', shell: false });

        // 1. detectTestOnlyExports nas 10 stacks (Rust, Go, Java, Kotlin, C#, Swift, PHP, Dart)
        const polyglotDiff = [
            '+++ b/src/calc.rs',
            '+pub fn compute_rust_tax() -> i32 { 42 }',
            '+++ b/src/tax.go',
            '+func ComputeGoTax() int { return 42 }',
            '+++ b/src/TaxEngine.java',
            '+public class TaxEngine {}',
            '+++ b/src/TaxRule.kt',
            '+data class TaxRule(val rate: Int)',
            '+++ b/src/TaxInvoice.cs',
            '+public record TaxInvoice(int Total);',
            '+++ b/src/TaxVault.swift',
            '+public struct TaxVault {}',
            '+++ b/src/TaxCalculator.php',
            '+final class TaxCalculator {}',
            '+++ b/src/tax_ledger.dart',
            '+class TaxLedger {}',
        ].join('\n');
        const orphansBefore = detectTestOnlyExports(repoDir, polyglotDiff).map((o) => o.symbol);
        assert.deepEqual(orphansBefore, [
            'compute_rust_tax', 'ComputeGoTax', 'TaxEngine', 'TaxRule',
            'TaxInvoice', 'TaxVault', 'TaxCalculator', 'TaxLedger',
        ]);
        fs.writeFileSync(
            path.join(repoDir, 'src', 'consumer.ts'),
            'export const refs = ["compute_rust_tax", "ComputeGoTax", "TaxEngine", "TaxRule", "TaxInvoice", "TaxVault", "TaxCalculator", "TaxLedger"];\n',
            'utf8',
        );
        assert.equal(detectTestOnlyExports(repoDir, polyglotDiff).length, 0, 'Deve zerar órfãos quando consumidos em produção');

        // 2. BDD-08b: diff > 1.2 MiB não sofre ENOBUFS em runSilentGit (maxBuffer 64 MiB)
        const largeBody = `export const payload = "${'A'.repeat(1300000)}";\n`;
        fs.writeFileSync(path.join(repoDir, 'src', 'large.ts'), largeBody, 'utf8');
        const largeDossier = generateReviewDossier({ context: 'Large diff check', rootDir: repoDir });
        assert.doesNotMatch(largeDossier, /Nenhum diff encontrado/, 'BDD-08b: diff > 1MB não pode falhar com ENOBUFS');
        fs.unlinkSync(path.join(repoDir, 'src', 'large.ts'));
        generateReviewDossier({ context: 'Multi-IDE review check', rootDir: repoDir });
        recordGateStamp(repoDir, 'auditVerifyPassedAt');
        recordGateStamp(repoDir, 'reviewDossierGeneratedAt');

        const dossierBytes = fs.readFileSync(path.join(repoDir, 'scratch', 'review_prompt.md'));
        const dossierSha = crypto.createHash('sha256').update(dossierBytes).digest('hex');

        // 3. BDD-08b: veredito dentro de scratch/ é BLOQUEADO mesmo com SHA-256 e APROVADO
        const scratchVerdict = path.join(repoDir, 'scratch', 'goldfish_verdict.md');
        fs.writeFileSync(scratchVerdict, `Dossier: ${dossierSha}\nAPROVADO\n`, 'utf8');
        const scratchBlocked = verifyGoldfishVerdict({ rootDir: repoDir, verdictFile: 'scratch/goldfish_verdict.md' });
        assert.equal(scratchBlocked.ok, false);
        assert.match(scratchBlocked.reason ?? '', /scratch\/ bloqueado/i);

        // 4. BDD-08b: veredito externo FORA de scratch/ SEM SHA-256 do review_prompt.md é BLOQUEADO
        const extVerdictPath = path.join(externalDir, 'external_verdict.md');
        fs.writeFileSync(extVerdictPath, 'Revisão concluída. APROVADO\n', 'utf8');
        const missingShaRes = verifyGoldfishVerdict({ rootDir: repoDir, verdictFile: extVerdictPath });
        assert.equal(missingShaRes.ok, false);
        assert.match(missingShaRes.reason ?? '', /SHA-256/i);

        // 5. BDD-08: veredito externo FORA de scratch/ COM SHA-256 válido (>= 16 hex) PASSA
        fs.writeFileSync(extVerdictPath, `Dossier SHA-256: ${dossierSha.slice(0, 24)}\nVeredito: APROVADO\n`, 'utf8');
        const validExtRes = verifyGoldfishVerdict({ rootDir: repoDir, verdictFile: extVerdictPath });
        assert.equal(validExtRes.ok, true);
        assert.equal(validExtRes.verifier, 'verdict-file:external_verdict.md');

        // 6. BDD-08: --verify-goldfish <id> --host claude (rejeita Haiku rápido e aprova Sonnet via CLI)
        const claudeDir = path.join(ideHomes, 'claude');
        const claudeProj = path.join(claudeDir, 'projects', 'demo-slug');
        fs.mkdirSync(claudeProj, { recursive: true });
        fs.writeFileSync(
            path.join(claudeProj, 'sess-haiku.jsonl'),
            [
                JSON.stringify({ role: 'assistant', message: { model: 'claude-haiku-4-5', content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'scratch/review_prompt.md' } }] } }),
                JSON.stringify({ role: 'assistant', message: { model: 'claude-haiku-4-5', content: [{ type: 'text', text: 'APROVADO' }] } }),
            ].join('\n'),
            'utf8',
        );
        assert.equal(verifyGoldfishVerdict({ rootDir: repoDir, subagentId: 'sess-haiku', host: 'claude', claudeDir }).ok, false);

        fs.writeFileSync(
            path.join(claudeProj, 'sess-sonnet.jsonl'),
            [
                JSON.stringify({ role: 'assistant', message: { model: 'claude-sonnet-4-6', content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'scratch/review_prompt.md' } }] } }),
                JSON.stringify({ role: 'assistant', message: { model: 'claude-sonnet-4-6', content: [{ type: 'text', text: 'Auditoria concluída nos 4 eixos. APROVADO' }] } }),
            ].join('\n'),
            'utf8',
        );
        const cliClaude = spawnSync(
            process.execPath,
            [reviewCli, '--root', repoDir, '--verify-goldfish', 'sess-sonnet', '--host', 'claude', '--claude-dir', claudeDir],
            { encoding: 'utf8', shell: false },
        );
        assert.equal(cliClaude.status, 0, `CLI --host claude falhou: ${cliClaude.stderr}`);
        const claudeStamp = JSON.parse(fs.readFileSync(path.join(repoDir, '.git', 'aegis-gate-stamp.json'), 'utf8'));
        assert.equal(claudeStamp.goldfishVerifier, 'claude:sess-sonnet');
        assert.equal(claudeStamp.goldfishModel, 'claude-sonnet-4-6');

        // 7. BDD-08: --host codex + auto-discovery sem --host (quando ausente em brainDir) + --host opencode
        const codexDir = path.join(ideHomes, 'codex');
        fs.mkdirSync(path.join(codexDir, 'sessions'), { recursive: true });
        fs.writeFileSync(
            path.join(codexDir, 'sessions', 'rollout-codex-1.jsonl'),
            [
                JSON.stringify({ payload: { type: 'function_call', model: 'gpt-5.4', arguments: 'scratch/review_prompt.md' } }),
                JSON.stringify({ payload: { type: 'agent_message', model: 'gpt-5.4', message: 'All 4 axes verified. APPROVED' } }),
            ].join('\n'),
            'utf8',
        );
        const codexExplicit = verifyGoldfishVerdict({ rootDir: repoDir, subagentId: 'rollout-codex-1', host: 'codex', codexDir });
        assert.equal(codexExplicit.ok, true);
        assert.equal(codexExplicit.verifier, 'codex:rollout-codex-1');

        const emptyBrain = path.join(ideHomes, 'empty-brain');
        fs.mkdirSync(emptyBrain, { recursive: true });
        const codexAutoDiscovered = verifyGoldfishVerdict({
            rootDir: repoDir,
            subagentId: 'rollout-codex-1',
            brainDir: emptyBrain,
            claudeDir,
            codexDir,
        });
        assert.equal(codexAutoDiscovered.ok, true, 'Deve auto-descobrir sessão em codex quando ausente em brainDir');

        const opencodeDir = path.join(ideHomes, 'opencode');
        fs.mkdirSync(path.join(opencodeDir, 'storage'), { recursive: true });
        fs.writeFileSync(
            path.join(opencodeDir, 'storage', 'oc-review-1.json'),
            JSON.stringify({
                modelID: 'claude-opus-4-6',
                messages: [
                    { role: 'assistant', parts: [{ type: 'tool_use', input: 'scratch/review_prompt.md' }], tokens: { input: 100, output: 20 } },
                    { role: 'assistant', parts: [{ type: 'text', text: 'APROVADO' }], tokens: { input: 120, output: 10 } },
                ],
            }),
            'utf8',
        );
        const ocRes = verifyGoldfishVerdict({ rootDir: repoDir, subagentId: 'oc-review-1', host: 'opencode', opencodeDir });
        assert.equal(ocRes.ok, true);
        assert.equal(ocRes.verifier, 'opencode:oc-review-1');
    } finally {
        fs.rmSync(repoDir, { recursive: true, force: true });
        fs.rmSync(ideHomes, { recursive: true, force: true });
        fs.rmSync(externalDir, { recursive: true, force: true });
    }
});

test('BDD-02 (Issue #21): review.mjs preserva implementation_plan.md integral (1x com GF-01), suprime duplicação de Gherkin quando há plano e compacta telemetria AST em 1 linha quando auditVerifyPassedAt está válido com 0 violações', async () => {
    const { execFileSync } = await import('node:child_process');
    const { recordGateStamp } = await import('../../templates/scripts/aegis-runtime-core.mjs');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-slim-dossier-'));
    try {
        execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore', shell: false });
        execFileSync('git', ['config', 'user.email', 'test@aegis.local'], { cwd: tmpRepo, stdio: 'ignore', shell: false });
        execFileSync('git', ['config', 'user.name', 'Aegis Test'], { cwd: tmpRepo, stdio: 'ignore', shell: false });
        fs.mkdirSync(path.join(tmpRepo, 'src'), { recursive: true });
        fs.mkdirSync(path.join(tmpRepo, 'scripts'), { recursive: true });
        fs.writeFileSync(path.join(tmpRepo, '.gitignore'), 'scratch/\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'src', 'clean.mjs'), '/** Soma dois números. */\nexport function sumValues(a, b) { return a + b; }\n', 'utf8');
        fs.writeFileSync(path.join(tmpRepo, 'src', 'other.mjs'), 'import { sumValues } from "./clean.mjs";\nexport const total = sumValues(1, 2);\n', 'utf8');

        const srcScannerDir = path.resolve(process.cwd(), 'skills/sovereign/clean-code-audit/scripts');
        for (const scriptName of fs.readdirSync(srcScannerDir)) {
            if (scriptName.endsWith('.mjs')) {
                fs.copyFileSync(path.join(srcScannerDir, scriptName), path.join(tmpRepo, 'scripts', scriptName));
            }
        }
        execFileSync('git', ['add', '.'], { cwd: tmpRepo, stdio: 'ignore', shell: false });
        execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRepo, stdio: 'ignore', shell: false });

        fs.writeFileSync(path.join(tmpRepo, 'src', 'clean.mjs'), '/** Soma dois números com neutro. */\nexport function sumValues(a, b) { return a + b + 0; }\n', 'utf8');
        const planBody = [
            '# Plano Issue 21',
            '## 🐠 Relatório Cold Spec Review',
            '- **GF-01:** Decisão arquitetural preservada integralmente.',
            '## 🧪 Cenários BDD',
            '### Cenário Único Exclusivo',
            '- **Dado** que o plano local está presente',
            '- **Quando** geramos scratch/review_prompt.md',
            '- **Então** esta linha Gherkin aparece exatamente 1 vez',
        ].join('\n');
        fs.writeFileSync(path.join(tmpRepo, 'implementation_plan.md'), `${planBody}\n`, 'utf8');

        // 1. Sem auditVerifyPassedAt -> mantém JSON completo de telemetria AST, mas já sem duplicar Gherkin do plano
        const unstamped = generateReviewDossier({
            rootDir: tmpRepo,
            planPath: 'implementation_plan.md',
            files: 'src/clean.mjs,src/other.mjs',
        });
        assert.match(unstamped, /GF-01:.*Decisão arquitetural/i);
        assert.equal((unstamped.match(/esta linha Gherkin aparece exatamente 1 vez/g) ?? []).length, 1, 'Gherkin do plano não pode aparecer duplicado');
        assert.doesNotMatch(unstamped, /Checklist Extraído de Cláusulas BDD Gherkin/, 'Deve suprimir seção duplicada de BDD quando planContent está presente');
        assert.match(unstamped, /```json\s*\[/, 'Sem carimbo auditVerifyPassedAt deve preservar JSON completo');

        // 2. Com auditVerifyPassedAt válido e 0 violações AST (inclusive array multi-arquivo e skipCleanCodeScan) -> 1 linha compacta
        recordGateStamp(tmpRepo, 'auditVerifyPassedAt');
        const stampedMulti = generateReviewDossier({
            rootDir: tmpRepo,
            issueId: '999999',
            planPath: 'implementation_plan.md',
            files: 'src/clean.mjs,src/other.mjs',
        });
        assert.equal((stampedMulti.match(/GF-01:/g) ?? []).length, 1, 'Plano com GF-01 deve ser preservado mesmo quando --issue + --plan são passados juntos');
        assert.equal((stampedMulti.match(/esta linha Gherkin aparece exatamente 1 vez/g) ?? []).length, 1);
        assert.doesNotMatch(stampedMulti, /"scannedFilesCount"/, 'Com auditVerifyPassedAt válido e 0 desvios, não deve injetar dump JSON bruto');
        assert.match(stampedMulti, /0 violações.*CRAP < 10/i, 'Deve exibir resumo determinístico de 1 linha preservando referência CRAP < 10');

        const stampedSkip = generateReviewDossier({
            rootDir: tmpRepo,
            planPath: 'implementation_plan.md',
            files: 'src/clean.mjs',
            skipCleanCodeScan: true,
        });
        assert.doesNotMatch(stampedSkip, /```json/);
        assert.match(stampedSkip, /0 violações.*CRAP < 10/i);

        // 3. Se houver violação Clean Code real, preserva JSON completo mesmo com carimbo presente
        fs.rmSync(path.join(tmpRepo, 'scratch', 'clean_code_telemetry.json'), { force: true });
        const emptyCatch = ['{', '}'].join('');
        fs.writeFileSync(path.join(tmpRepo, 'src', 'clean.mjs'), `export function sumValues(a, b) { try { return a + b; } catch ${emptyCatch} return 0; }\n`, 'utf8');
        const withViolation = generateReviewDossier({
            rootDir: tmpRepo,
            planPath: 'implementation_plan.md',
            files: 'src/clean.mjs',
        });
        assert.match(withViolation, /```json/, 'Deve preservar JSON completo quando houver violação AST/Clean Code');
        assert.match(withViolation, /"R13"/);
    } finally {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
    }
});