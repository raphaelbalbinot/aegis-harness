import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateSkillDir } from '../../skills/sovereign/skill-studio/scripts/validate-skill.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VALIDATOR_CLI = path.join(REPO_ROOT, 'skills', 'sovereign', 'skill-studio', 'scripts', 'validate-skill.mjs');
const INIT_CLI = path.join(REPO_ROOT, 'bin', 'init-harness.mjs');
const SOVEREIGN_SKILLS = [
  'architecture-diagrams',
  'clean-code-audit',
  'dag-slice-orchestrator',
  'database-hub',
  'egm-goldfish-review',
  'engineering-craft',
  'skill-studio',
  'ux-engineering',
];

function createTempSkillDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-validate-skill-'));
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
  }
  return dir;
}

test('BDD-01: approves valid skill dir and all 8 sovereign hubs (including hydrated ux-engineering & architecture-diagrams) installed offline via init-harness', () => {
  const validDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: sample-skill',
      'description: Validates domain contracts. Use when auditing sample modules.',
      '---',
      '',
      '# Sample Skill',
      '',
      'Read `references/guide.md` and run `scripts/check.mjs`.',
      '',
    ].join('\n'),
    'references/guide.md': '# Guide\n\nClean domain notes.\n',
    'scripts/check.mjs': 'export const ok = true;\n',
  });
  const installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-skill-install-'));
  try {
    const result = validateSkillDir(validDir);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.violations, []);

    const cliOut = execFileSync(process.execPath, [VALIDATOR_CLI, validDir, '--json'], {
      encoding: 'utf8',
      shell: false,
    });
    const parsedCli = JSON.parse(cliOut);
    assert.equal(parsedCli.ok, true);

    execFileSync(process.execPath, [INIT_CLI, '--target', installDir, '--agent', 'antigravity', '--offline'], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
      shell: false,
    });

    const installedValidator = path.join(installDir, '.agents', 'skills', 'skill-studio', 'scripts', 'validate-skill.mjs');
    assert.equal(fs.existsSync(installedValidator), true, 'init-harness must install validate-skill.mjs inside skill-studio');

    const uxRefsDir = path.join(installDir, '.agents', 'skills', 'ux-engineering', 'references');
    assert.equal(fs.existsSync(path.join(uxRefsDir, 'web-interface-guidelines', 'command.md')), true, 'hydrated ux-engineering must include web-interface-guidelines/command.md');
    assert.equal(fs.existsSync(path.join(uxRefsDir, 'impeccable-ux', 'critique.md')), true, 'hydrated ux-engineering must include impeccable-ux/critique.md');

    for (const skillName of SOVEREIGN_SKILLS) {
      const skillPath = path.join(installDir, '.agents', 'skills', skillName);
      const raw = execFileSync(process.execPath, [installedValidator, skillPath, '--json'], {
        encoding: 'utf8',
        shell: false,
      });
      const report = JSON.parse(raw);
      assert.equal(report.ok, true, `Sovereign skill ${skillName} failed: ${JSON.stringify(report)}`);
      assert.deepEqual(report.violations, [], `Unexpected violations in ${skillName}`);
    }
  } finally {
    fs.rmSync(validDir, { recursive: true, force: true });
    fs.rmSync(installDir, { recursive: true, force: true });
  }
});

test('BDD-02: validates YAML frontmatter (CRLF, BOM, multiline, unquoted quotes), trigger cues, desc budget, and body line cap', () => {
  const validMultilineDir = createTempSkillDir({
    'SKILL.md': [
      '\uFEFF---',
      'name: multiline-skill',
      'description: >-',
      '  Handles "flash" and "pro" tier routing safely.',
      '  Use when dispatching multi-model waves.',
      '---',
      '',
      '# Multiline Skill',
      '',
      'Concise body.',
    ].join('\r\n'),
  });
  const missingFrontmatterDir = createTempSkillDir({
    'SKILL.md': '# No Frontmatter\n\nJust markdown.\n',
  });
  const missingTriggerDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: vague-skill',
      'description: Gerencia operações gerais do projeto.',
      '---',
      '',
      '# Vague Skill',
    ].join('\n'),
  });
  const warnBudgetDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: warn-budget-skill',
      `description: Use when auditing modules. ${'a'.repeat(520)}`,
      '---',
      '',
      '# Warn Budget',
      ...Array.from({ length: 315 }, (_, idx) => `Line ${idx + 1}`),
    ].join('\n'),
  });
  const errorBudgetDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: error-budget-skill',
      `description: Use when auditing modules. ${'b'.repeat(1030)}`,
      '---',
      '',
      '# Error Budget',
      ...Array.from({ length: 510 }, (_, idx) => `Line ${idx + 1}`),
    ].join('\n'),
  });
  try {
    const okMultiline = validateSkillDir(validMultilineDir);
    assert.equal(okMultiline.ok, true, JSON.stringify(okMultiline));

    const noFm = validateSkillDir(missingFrontmatterDir);
    assert.equal(noFm.ok, false);
    assert.ok(noFm.violations.some((v) => v.code === 'FRONTMATTER_MISSING'));

    const noTrig = validateSkillDir(missingTriggerDir);
    assert.equal(noTrig.ok, false);
    assert.ok(noTrig.violations.some((v) => v.code === 'DESC_MISSING_TRIGGER'));

    const warnOnly = validateSkillDir(warnBudgetDir);
    assert.equal(warnOnly.ok, true, JSON.stringify(warnOnly));
    assert.ok(warnOnly.warnings.some((w) => w.code === 'DESC_WARN_BUDGET'));
    assert.ok(warnOnly.warnings.some((w) => w.code === 'BODY_WARN_LENGTH'));

    const hardErr = validateSkillDir(errorBudgetDir);
    assert.equal(hardErr.ok, false);
    assert.ok(hardErr.violations.some((v) => v.code === 'DESC_OVER_BUDGET'));
    assert.ok(hardErr.violations.some((v) => v.code === 'BODY_TOO_LONG'));
  } finally {
    for (const d of [validMultilineDir, missingFrontmatterDir, missingTriggerDir, warnBudgetDir, errorBudgetDir]) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  }
});

test('BDD-03: blocks placeholders and local absolute path leaks while ignoring URLs and code fences/inline code', () => {
  const dirtyDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: dirty-skill',
      'description: Use when testing dirty content.',
      '---',
      '',
      '# Dirty Skill',
      '',
      'TODO: preencher depois.',
      'Arquivo local em /Users/alice/secret.txt e C:\\Users\\dev\\repo\\file.js.',
      'Ver também `references/notes.md`.',
    ].join('\n'),
    'references/notes.md': '# Notes\n\nFIXME: remover rascunho.\n',
  });
  const cleanExamplesDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: clean-examples-skill',
      'description: Use when checking neutral examples.',
      '---',
      '',
      '# Clean Examples',
      '',
      'Documentação em https://example.com/tool.py.',
      'Nunca deixe `TODO:` ou `/Users/<user>/file.txt` fora de blocos.',
      '```bash',
      '# TODO: exemplo ilustrativo dentro de code fence',
      'cat /Users/example/demo.txt',
      '```',
    ].join('\n'),
  });
  try {
    const dirty = validateSkillDir(dirtyDir);
    assert.equal(dirty.ok, false);
    assert.ok(dirty.violations.some((v) => v.code === 'PLACEHOLDER_FOUND' && v.file === 'SKILL.md'));
    assert.ok(dirty.violations.some((v) => v.code === 'PLACEHOLDER_FOUND' && v.file === 'references/notes.md'));
    assert.ok(dirty.violations.some((v) => v.code === 'ABSOLUTE_PATH_LEAK'));

    const clean = validateSkillDir(cleanExamplesDir);
    assert.equal(clean.ok, true, JSON.stringify(clean));
  } finally {
    fs.rmSync(dirtyDir, { recursive: true, force: true });
    fs.rmSync(cleanExamplesDir, { recursive: true, force: true });
  }
});

test('BDD-04 / BDD-02 / BDD-02b: catches blocking references/orphan.md and ../ traversal while treating auxiliary scripts/helper.mjs orphan as non-blocking warning', () => {
  const badSubfilesDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: bad-subfiles-skill',
      'description: Use when auditing subfile integrity.',
      '---',
      '',
      '# Bad Subfiles',
      '',
      'See `references/missing.md` and `references/../../etc/passwd` and `scripts/../secret.txt`.',
    ].join('\n'),
    'references/orphan.md': '# Orphan\n',
  });
  const auxScriptOrphanDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: aux-script-skill',
      'description: Use when testing auxiliary helper script warning.',
      '---',
      '',
      '# Aux Script Skill',
      '',
      'Run `scripts/entry.mjs`.',
    ].join('\n'),
    'scripts/entry.mjs': 'import "./helper.mjs";\n',
    'scripts/helper.mjs': 'export const helper = true;\n',
  });
  const exemptDir = createTempSkillDir({
    'SKILL.md': [
      '---',
      'name: exempt-skill',
      'description: Use when running root harness scripts.',
      '---',
      '',
      '# Exempt Skill',
      '',
      'Run `node scripts/review.mjs` or `powershell -File .\\scripts\\review.ps1`.',
      'Templates live at `references/<topic>.md`.',
    ].join('\n'),
    'references/LICENSE.txt': 'MIT License\n',
    'references/evidence-abc123.md': 'Provenance slice\n',
  });
  try {
    const bad = validateSkillDir(badSubfilesDir);
    assert.equal(bad.ok, false);
    assert.ok(bad.violations.some((v) => v.code === 'ORPHAN_SUBFILE' && v.file === 'references/orphan.md'));
    assert.ok(bad.violations.some((v) => v.code === 'BROKEN_SUBFILE_POINTER' && v.message.includes('..')));

    const aux = validateSkillDir(auxScriptOrphanDir);
    assert.equal(aux.ok, true, `Auxiliary script orphan must be non-blocking: ${JSON.stringify(aux)}`);
    assert.deepEqual(aux.violations, []);
    assert.ok(aux.warnings.some((w) => w.code === 'ORPHAN_SUBFILE' && w.file === 'scripts/helper.mjs'));

    const exempt = validateSkillDir(exemptDir);
    assert.equal(exempt.ok, true, JSON.stringify(exempt));
  } finally {
    fs.rmSync(badSubfilesDir, { recursive: true, force: true });
    fs.rmSync(auxScriptOrphanDir, { recursive: true, force: true });
    fs.rmSync(exemptDir, { recursive: true, force: true });
  }
});

test('BDD-05: verifies sovereign skill contracts (Line 0, Compare-First, Dead-End Handoff, clean-code references)', () => {
  const skillStudioText = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'skill-studio', 'SKILL.md'), 'utf8');
  assert.match(skillStudioText, /validate-skill\.mjs/);
  assert.match(skillStudioText, /Compare-First/i);

  const dagText = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'dag-slice-orchestrator', 'SKILL.md'), 'utf8');
  assert.match(dagText, /Dead-End Handoff/i);

  const craftText = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'engineering-craft', 'SKILL.md'), 'utf8');
  assert.match(craftText, /Compare-First/i);

  const cleanCodeText = fs.readFileSync(path.join(REPO_ROOT, 'skills', 'sovereign', 'clean-code-audit', 'SKILL.md'), 'utf8');
  assert.match(cleanCodeText, /references\/ast-rules\.yml/);
  assert.match(cleanCodeText, /references\/rules-rubric\.md/);
});
