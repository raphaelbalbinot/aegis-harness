#!/usr/bin/env node
// @ts-check
/**
 * bin/init-harness.mjs — Aegis Harness v2.2 Polyglot Node.js Bootstrapper
 *
 * Detecta stacks políglotas (TS/JS, Python, PHP, Go, Rust, Java, C#), sincroniza
 * Agent Skills consolidadas em Hubs idempotentes e instala o motor em `<agentDir>/scripts/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setupRecommendedMcps } from './mcp-setup.mjs';
import {
  collectInstalledGlobalSkillNames,
  consolidateMantisHubSkill,
  consolidateSkillHubs,
  copyDirRecursive,
  syncBootstrapSkills,
} from './lib/skill-sync.mjs';
import {
  detectCustomRuleOverlaps,
  diffMarkdownSections,
  resolveUpgradeDiffInteractive,
  writeUpgradeDiffReport,
} from './lib/upgrade-diff.mjs';
import { verifyThreatSurfaceAndVaccines } from '../templates/scripts/audit-verify.mjs';

export { consolidateMantisHubSkill, consolidateSkillHubs };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HARNESS_ROOT = path.resolve(__dirname, '..');
const HARNESS_DISPLAY_VERSION = '2.2';
const HARNESS_CONFIG_VERSION = '2.2.0';
const MAX_TEST_DOMAINS = 8;
const MIN_PORCELAIN_ENTRY_LEN = 4;
const GIT_ROLLBACK_CHUNK_SIZE = 50;

const VALID_AGENT_HOSTS = new Set(['antigravity', 'claude', 'codex', 'opencode', 'kiro', 'cursor', 'all']);
const HOST_MARKERS = [
  ['claude', ['.claude', 'CLAUDE.md'], 'CLAUDE_CODE'],
  ['opencode', ['.opencode', 'opencode.json'], 'OPENCODE'],
  ['kiro', ['.kiro'], ''],
  ['cursor', ['.cursor'], ''],
  ['antigravity', ['.gemini', '.agents', '.agent'], ''],
  ['codex', [], 'CODEX_CLI'],
];
const JS_FRAMEWORK_LABELS = [
  ['next', 'Next.js'],
  ['react', 'React'],
  ['vue', 'Vue'],
  ['express', 'Express'],
  ['fastify', 'Fastify'],
  ['vitest', 'Vitest'],
  ['playwright', 'Playwright'],
  ['firebase', 'Firebase'],
];
const FINOPS_SCRIPTS = new Set([
  'aegis-finops-telemetry.mjs',
  'compare-roi.mjs',
  'finops-pricing-engine.mjs',
  'finops-watermark.mjs',
  'sync-finops-pricing.mjs',
  'finops-ide-adapters.mjs',
  'aegis-commit.mjs',
]);
const LEGACY_MANAGED_SCRIPTS = [
  'audit-repo.mjs',
  'review.ps1',
  'aegis-hook-guard.py',
  'audit-verify.py',
  'blast-radius.py',
  'check-lockfile-sync.py',
  'check-test-naming-governance.py',
  'goldfish_verifier.py',
  'plan-collision.py',
  'review.py',
];
const CLI_BOOL_FLAGS = {
  '--offline': 'offline',
  '--force': 'force',
  '--upgrade': 'upgrade',
  '--interactive': 'interactive',
  '-i': 'interactive',
  '--update-cache': 'updateCache',
  '--skip-global-duplicates': 'skipGlobalDuplicates',
  '--all-skills': 'allSkills',
  '--setup-mcp': 'setupMcp',
  '--commit': 'commit',
  '--strict-tools': 'strictTools',
  '--skip-skills': 'skipSkills',
  '--with-finops': 'withFinops',
};

function cliPrint(message) {
  process.stdout.write(`${message}\n`);
}

function parseCliOptions(argv) {
  const boolDefaults = Object.fromEntries(Object.values(CLI_BOOL_FLAGS).map((key) => [key, false]));
  const opts = { target: process.cwd(), agent: 'auto', runtime: 'node', mcpGlobalPath: '', ...boolDefaults };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (CLI_BOOL_FLAGS[arg]) opts[CLI_BOOL_FLAGS[arg]] = true;
    else if (arg === '--target' && argv[i + 1]) opts.target = path.resolve(argv[++i]);
    else if (arg === '--agent' && argv[i + 1]) opts.agent = String(argv[++i]).toLowerCase();
    else if (arg === '--runtime' && argv[i + 1]) {
      if (String(argv[++i]).toLowerCase() === 'python') {
        cliPrint('⚠️  [Aegis] --runtime python foi depreciado; o motor Aegis agora opera exclusivamente em Node.js.');
      }
      opts.runtime = 'node';
    } else if (arg === '--mcp-global-path' && argv[i + 1]) opts.mcpGlobalPath = path.resolve(argv[++i]);
  }
  return opts;
}

/**
 * Resolve o host agêntico do projeto alvo ('antigravity' | 'claude' | 'codex' | 'opencode' | 'kiro' | 'cursor' | 'all').
 * Exemplo: detectAgentHost(targetDir, 'antigravity') === 'antigravity'
 * @param {string} targetDir
 * @param {string} [requestedAgent]
 * @param {Record<string, string | undefined>} [env]
 */
export function detectAgentHost(targetDir, requestedAgent = 'auto', env = process.env) {
  const normalized = String(requestedAgent ?? 'auto').toLowerCase();
  if (VALID_AGENT_HOSTS.has(normalized)) return normalized;
  for (const [hostName, markers, envVar] of HOST_MARKERS) {
    const markerFound = markers.some((rel) => fs.existsSync(path.join(targetDir, rel)));
    const envActive = envVar ? Boolean(env[envVar]) : false;
    if (markerFound || envActive) return String(hostName);
  }
  return 'all';
}

function copyFileIfAllowed(srcFile, destFile, force = false) {
  if (!fs.existsSync(srcFile)) return;
  if (!fs.existsSync(destFile) || force) {
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    fs.copyFileSync(srcFile, destFile);
  }
}

function copyFlatFiles(srcDir, destDir, options = {}) {
  if (!fs.existsSync(srcDir)) return;
  const { force = false, extFilter = '', excludeFiles = null } = options;
  fs.mkdirSync(destDir, { recursive: true });
  for (const file of fs.readdirSync(srcDir)) {
    if (extFilter && !file.endsWith(extFilter)) continue;
    if (excludeFiles && excludeFiles.has(file)) continue;
    const srcFile = path.join(srcDir, file);
    if (fs.statSync(srcFile).isFile()) copyFileIfAllowed(srcFile, path.join(destDir, file), force);
  }
}

function renderTemplate(rawText, stack) {
  return rawText
    .replace(/\{\{PROJECT_NAME\}\}/g, () => stack.projectName)
    .replace(/\{\{LANGUAGE\}\}/g, () => stack.language)
    .replace(/\{\{STACK_SUMMARY\}\}/g, () => stack.stackSummary)
    .replace(/\{\{TEST_DOMAINS\}\}/g, () => stack.testDomains.join(', '));
}

function readProjectDeps(targetDir) {
  const pkgPath = path.join(targetDir, 'package.json');
  if (!fs.existsSync(pkgPath)) return {};
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  } catch {
    return {};
  }
}

function discoverTestDomains(targetDir) {
  const candidateRoots = ['src', 'frontend/src', 'backend/src', 'app', 'pkg', 'internal'];
  const ignored = new Set(['tests', '__tests__', 'node_modules', 'types', 'utils']);
  const discovered = new Set();
  for (const rel of candidateRoots) {
    const full = path.join(targetDir, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) continue;
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      if (entry.isDirectory() && !ignored.has(entry.name)) discovered.add(`tests/${entry.name}/`);
    }
  }
  if (discovered.size === 0) return ['tests/core/', 'tests/api/', 'tests/storage/', 'tests/governance/'];
  discovered.add('tests/governance/');
  return Array.from(discovered).slice(0, MAX_TEST_DOMAINS);
}

function buildJsStackProfile(targetDir, hasFile, { strictTools = false, scriptsPrefix = '.agents/scripts' } = {}) {
  const language = hasFile('tsconfig.json') ? 'typescript' : 'javascript';
  const pkg = JSON.parse(fs.readFileSync(path.join(targetDir, 'package.json'), 'utf8'));
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const frameworks = JS_FRAMEWORK_LABELS.filter(([dep]) => Boolean(deps[dep])).map(([, label]) => label);
  const gates = [
    { name: 'Lockfile Sync Check', command: `node ${scriptsPrefix}/check-lockfile-sync.mjs` },
    ...(deps['@ast-grep/cli'] || strictTools ? [{ name: 'AST Guardrails (ast-grep)', command: 'npx -p @ast-grep/cli ast-grep scan' }] : []),
    ...(deps.knip || strictTools ? [{ name: 'Dead Code & Orphans (knip)', command: 'npx knip' }] : []),
    ...(deps['dependency-cruiser'] || strictTools ? [{ name: 'Module Boundaries (dependency-cruiser)', command: 'npx depcruise --config .dependency-cruiser.cjs .' }] : []),
    ...(hasFile('tsconfig.json') ? [{ name: 'TypeScript Strict Typecheck', command: 'npx tsc --noEmit' }] : []),
    { name: 'Test Naming Governance', command: `node ${scriptsPrefix}/check-test-naming-governance.mjs` },
    { name: 'Clean Code 22 Rules Scan', command: `node ${scriptsPrefix}/scan-clean-code.mjs --changed --enforce-zero-rules` },
    ...(pkg.scripts?.test ? [{ name: 'Automated Test Suite', command: 'npm test' }] : []),
  ];
  return { language, stackSummary: frameworks.length > 0 ? frameworks.join(', ') : language.toUpperCase(), gates };
}

const FLUTTER_YAML_RE = /^\s*flutter\s*:/m;
const KOTLIN_GRADLE_RE = /\b(?:org\.jetbrains\.kotlin|kotlin\s*\()/;

function readFileNoComments(filePath) {
  if (!fs.existsSync(filePath)) return '';
  return fs.readFileSync(filePath, 'utf8').replace(/#.*$/gm, '');
}

const STATIC_STACK_PROFILES = [
  ['go.mod', null, { language: 'go', stackSummary: 'GO', gates: [{ name: 'Go Vet', command: 'go vet ./...' }, { name: 'Go Test', command: 'go test ./...' }] }],
  ['Cargo.toml', null, { language: 'rust', stackSummary: 'RUST', gates: [{ name: 'Cargo Test', command: 'cargo test' }] }],
  ['Package.swift', null, { language: 'swift', stackSummary: 'SWIFT', gates: [{ name: 'Swift Test', command: 'swift test' }] }],
  ['pubspec.yaml', FLUTTER_YAML_RE, { language: 'dart', stackSummary: 'FLUTTER / DART', gates: [{ name: 'Flutter Analyze', command: 'flutter analyze' }, { name: 'Flutter Test', command: 'flutter test' }] }],
  ['pubspec.yaml', null, { language: 'dart', stackSummary: 'DART', gates: [{ name: 'Dart Analyze', command: 'dart analyze' }, { name: 'Dart Test', command: 'dart test' }] }],
  ['build.gradle.kts', KOTLIN_GRADLE_RE, { language: 'kotlin', stackSummary: 'KOTLIN', gates: [{ name: 'Kotlin Test', command: 'gradle test' }] }],
  ['build.gradle', KOTLIN_GRADLE_RE, { language: 'kotlin', stackSummary: 'KOTLIN', gates: [{ name: 'Kotlin Test', command: 'gradle test' }] }],
];

function matchStaticStackProfile(targetDir, hasFile) {
  for (const [marker, contentRe, profile] of STATIC_STACK_PROFILES) {
    if (!hasFile(String(marker))) continue;
    if (contentRe && !contentRe.test(readFileNoComments(path.join(targetDir, String(marker))))) continue;
    return /** @type {any} */ (profile);
  }
  return null;
}

function buildPythonStackProfile(scriptsPrefix) {
  return {
    language: 'python',
    stackSummary: 'PYTHON',
    gates: [
      { name: 'Lockfile Sync Check', command: `node ${scriptsPrefix}/check-lockfile-sync.mjs` },
      { name: 'Test Naming Governance', command: `node ${scriptsPrefix}/check-test-naming-governance.mjs` },
      { name: 'Clean Code 22 Rules Scan', command: `node ${scriptsPrefix}/scan-clean-code.mjs --changed --enforce-zero-rules` },
      { name: 'Python Architecture Boundaries', command: `python ${scriptsPrefix}/check-architecture-boundaries.py` },
      { name: 'Python Dead Code Check', command: `python ${scriptsPrefix}/check-dead-code.py` },
      { name: 'Pytest Suite', command: 'pytest' },
    ],
  };
}

function buildNonJsStackProfile(targetDir, hasFile, scriptsPrefix = '.agents/scripts') {
  if (hasFile('pyproject.toml') || hasFile('requirements.txt')) return buildPythonStackProfile(scriptsPrefix);
  if (hasFile('composer.json')) {
    const phpVerify = hasFile('vendor/bin/phpunit') ? 'vendor/bin/phpunit' : 'composer validate --no-check-all';
    return { language: 'php', stackSummary: 'PHP', gates: [{ name: 'Composer Validate', command: 'composer validate --no-check-publish' }, { name: 'PHP Verification', command: phpVerify }] };
  }
  const staticMatch = matchStaticStackProfile(targetDir, hasFile);
  if (staticMatch) return staticMatch;
  if (hasFile('pom.xml') || hasFile('build.gradle') || hasFile('build.gradle.kts')) {
    return { language: 'java', stackSummary: 'JAVA', gates: [{ name: 'Java Test', command: hasFile('pom.xml') ? 'mvn test' : 'gradle test' }] };
  }
  if (fs.existsSync(targetDir) && fs.readdirSync(targetDir).some((f) => f.endsWith('.csproj') || f.endsWith('.sln'))) {
    return { language: 'csharp', stackSummary: 'CSHARP', gates: [{ name: 'Dotnet Test', command: 'dotnet test' }] };
  }
  return { language: 'polyglot', stackSummary: 'POLYGLOT', gates: [{ name: 'Test Naming Governance', command: `node ${scriptsPrefix}/check-test-naming-governance.mjs` }] };
}

const MONOREPO_SUBDIRS = ['backend', 'frontend', 'api', 'web', 'server', 'client', 'app', 'mobile'];

function buildSubdirJsProfile(dirPath, relPrefix) {
  const hasTs = fs.existsSync(path.join(dirPath, 'tsconfig.json'));
  const language = hasTs ? 'typescript' : 'javascript';
  const pkg = JSON.parse(fs.readFileSync(path.join(dirPath, 'package.json'), 'utf8'));
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const frameworks = JS_FRAMEWORK_LABELS.filter(([dep]) => Boolean(deps[dep])).map(([, label]) => label);
  const summary = frameworks.length > 0 ? frameworks.join(', ') : language.toUpperCase();
  const gates = [
    ...(hasTs ? [{ name: `TypeScript Typecheck (${relPrefix})`, command: `npx tsc --noEmit -p ${relPrefix}/tsconfig.json` }] : []),
    { name: `Frontend/Node Tests (${relPrefix})`, command: `npm --prefix ${relPrefix} test` },
  ];
  return { language, stackSummary: `${summary} (${relPrefix})`, gates };
}

function detectSingleDirProfile(dirPath, relPrefix, { strictTools = false, scriptsPrefix = '.agents/scripts' } = {}) {
  const hasFile = (rel) => fs.existsSync(path.join(dirPath, rel));
  if (hasFile('package.json')) return relPrefix ? buildSubdirJsProfile(dirPath, relPrefix) : buildJsStackProfile(dirPath, hasFile, { strictTools, scriptsPrefix });
  if (hasFile('pyproject.toml') || hasFile('requirements.txt')) {
    const label = relPrefix ? `PYTHON (${relPrefix})` : 'PYTHON';
    const gates = relPrefix
      ? [{ name: `Pytest Suite (${relPrefix})`, command: `pytest ${relPrefix}` }]
      : buildPythonStackProfile(scriptsPrefix).gates;
    return { language: 'python', stackSummary: label, gates };
  }
  const nonJs = buildNonJsStackProfile(dirPath, hasFile, scriptsPrefix);
  if (nonJs.language === 'polyglot') return null;
  return relPrefix ? { ...nonJs, stackSummary: `${nonJs.stackSummary} (${relPrefix})` } : nonJs;
}

function mergePolyglotProfiles(profiles, scriptsPrefix = '.agents/scripts') {
  const seen = new Set();
  const mergedGates = [];
  const hasScopedNodeTests = profiles.some((p) => p.gates.some((g) => g.command.startsWith('npm --prefix ')));
  const universalGates = [
    { name: 'Test Naming Governance', command: `node ${scriptsPrefix}/check-test-naming-governance.mjs` },
    { name: 'Clean Code 22 Rules Scan', command: `node ${scriptsPrefix}/scan-clean-code.mjs --enforce-zero-rules` },
  ];
  for (const gate of [...profiles.flatMap((p) => p.gates), ...universalGates]) {
    if (hasScopedNodeTests && gate.command === 'npm test') continue;
    if (!seen.has(gate.name)) {
      seen.add(gate.name);
      mergedGates.push(gate);
    }
  }
  return { language: 'polyglot', stackSummary: profiles.map((p) => p.stackSummary).join(' + '), gates: mergedGates };
}

function resolveAgentDirName(targetDir) {
  const legacyDir = path.join(targetDir, '.agent');
  try {
    return fs.existsSync(legacyDir) && fs.statSync(legacyDir).isDirectory() ? '.agent' : '.agents';
  } catch {
    return '.agents';
  }
}

function resolveDetectedProfile(detected, scriptsPrefix) {
  if (detected.length === 0) {
    return { language: 'polyglot', stackSummary: 'POLYGLOT', gates: [{ name: 'Test Naming Governance', command: `node ${scriptsPrefix}/check-test-naming-governance.mjs` }] };
  }
  if (detected.length === 1) return detected[0];
  return mergePolyglotProfiles(detected, scriptsPrefix);
}

/**
 * Detecta a linguagem, frameworks, domínios de teste e portões determinísticos do projeto alvo (single-stack ou monorepo).
 * Exemplo: const stack = detectProjectStack(process.cwd());
 * @param {string} targetDir
 * @param {{ strictTools?: boolean; agentDirName?: string }} [options]
 */
export function detectProjectStack(targetDir, { strictTools = false, agentDirName } = {}) {
  const resolvedAgentDir = agentDirName ?? resolveAgentDirName(targetDir);
  const scriptsPrefix = `${resolvedAgentDir}/scripts`;
  const detected = [];
  const rootProfile = detectSingleDirProfile(targetDir, '', { strictTools, scriptsPrefix });
  if (rootProfile) detected.push(rootProfile);
  for (const sub of MONOREPO_SUBDIRS) {
    const subDir = path.join(targetDir, sub);
    if (!fs.existsSync(subDir) || !fs.statSync(subDir).isDirectory()) continue;
    const subProfile = detectSingleDirProfile(subDir, sub, { strictTools, scriptsPrefix });
    if (subProfile) detected.push(subProfile);
  }
  const hasPython = detected.some((item) => item.language === 'python');
  const profile = resolveDetectedProfile(detected, scriptsPrefix);
  return { projectName: path.basename(targetDir), ...profile, hasPython, testDomains: discoverTestDomains(targetDir) };
}

function listFilenamesInDir(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  return fs.readdirSync(dirPath).filter((name) => fs.statSync(path.join(dirPath, name)).isFile());
}

function getManagedScriptNames() {
  return new Set([
    ...listFilenamesInDir(path.join(HARNESS_ROOT, 'templates', 'scripts')),
    ...listFilenamesInDir(path.join(HARNESS_ROOT, 'templates', 'scripts-python')),
    'scan-clean-code.mjs',
    ...LEGACY_MANAGED_SCRIPTS,
  ]);
}

function cleanupLegacyRootScripts(targetDir) {
  const legacyDir = path.join(targetDir, 'scripts');
  if (!fs.existsSync(legacyDir) || !fs.statSync(legacyDir).isDirectory()) return;
  const managedNames = getManagedScriptNames();
  for (const entry of fs.readdirSync(legacyDir)) {
    if (!managedNames.has(entry)) continue;
    const absPath = path.join(legacyDir, entry);
    if (fs.statSync(absPath).isFile()) fs.rmSync(absPath, { force: true });
  }
  if (fs.readdirSync(legacyDir).length === 0) fs.rmdirSync(legacyDir);
}

/**
 * Copia os scripts determinísticos universais Node (`.mjs`) e, condicionalmente, Python AST e FinOps para `<agentDir>/scripts/`.
 * Exemplo: copyTemplateScripts(targetDir, { force: true, hasPython: true, withFinops: false });
 * @param {string} targetDir
 * @param {{ force?: boolean; hasPython?: boolean; withFinops?: boolean; agentDirName?: string }} [options]
 */
export function copyTemplateScripts(targetDir, { force = false, hasPython = false, withFinops = false, agentDirName } = {}) {
  const resolvedAgentDir = agentDirName ?? resolveAgentDirName(targetDir);
  const targetScriptsDir = path.join(targetDir, resolvedAgentDir, 'scripts');
  const excludeFiles = withFinops ? null : FINOPS_SCRIPTS;
  copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'scripts'), targetScriptsDir, { force, excludeFiles });
  if (hasPython) {
    copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'scripts-python'), targetScriptsDir, { force });
  }
  const scannerSrc = path.join(HARNESS_ROOT, 'skills', 'sovereign', 'clean-code-audit', 'scripts', 'scan-clean-code.mjs');
  copyFileIfAllowed(scannerSrc, path.join(targetScriptsDir, 'scan-clean-code.mjs'), force);
}

/**
 * Instala o Modelo de Ameaças Vivo em `workspace/kb/THREAT_MODEL.md` a partir do template.
 * Exemplo: installWorkspaceThreatModel(targetDir, stack, false);
 * @param {string} targetDir
 * @param {Record<string, any>} stack
 * @param {boolean} [force]
 */
export function installWorkspaceThreatModel(targetDir, stack, force = false) {
  const tplPath = path.join(HARNESS_ROOT, 'templates', 'workspace', 'kb', 'THREAT_MODEL.template.md');
  const destPath = path.join(targetDir, 'workspace', 'kb', 'THREAT_MODEL.md');
  if (!fs.existsSync(tplPath) || (fs.existsSync(destPath) && !force)) return;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, renderTemplate(fs.readFileSync(tplPath, 'utf8'), stack), 'utf8');
}

function writeHookConfigFile(tplPath, destPath, { force = false } = {}) {
  if (!fs.existsSync(tplPath) || (fs.existsSync(destPath) && !force)) return;
  const content = fs.readFileSync(tplPath, 'utf8');
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, content, 'utf8');
}

function installExternalToolConfigs(targetDir, { force, strictTools }) {
  const cfgDir = path.join(HARNESS_ROOT, 'templates', 'configs');
  const deps = readProjectDeps(targetDir);
  if (deps['@ast-grep/cli'] || strictTools) {
    copyFileIfAllowed(path.join(cfgDir, 'ast-grep', 'sgconfig.yml'), path.join(targetDir, 'sgconfig.yml'), force);
    copyDirRecursive(path.join(cfgDir, 'ast-grep', 'rules'), path.join(targetDir, 'rules'), { force });
  }
  if (deps.knip || strictTools) copyFileIfAllowed(path.join(cfgDir, 'knip.jsonc'), path.join(targetDir, 'knip.jsonc'), force);
  if (deps['dependency-cruiser'] || strictTools) {
    copyFileIfAllowed(path.join(cfgDir, '.dependency-cruiser.cjs'), path.join(targetDir, '.dependency-cruiser.cjs'), force);
  }
  if (deps.repomix || strictTools) {
    copyFileIfAllowed(path.join(cfgDir, 'repomix.config.json'), path.join(targetDir, 'repomix.config.json'), force);
  }
}

function installTriadDocs(targetDir, stack, { force, withFinops }) {
  const docsTplDir = path.join(HARNESS_ROOT, 'templates', 'docs');
  const docPairs = [
    ['PRD.template.md', 'PRD.md'],
    ['ARCHITECTURE.template.md', 'ARCHITECTURE.md'],
    ['DIRETRIZES_DOMINIO.template.md', 'DIRETRIZES_DOMINIO.md'],
    ...(withFinops ? [['FINOPS_HISTORY.template.md', 'FINOPS_HISTORY.md']] : []),
  ];
  for (const [tpl, dest] of docPairs) {
    const destDoc = path.join(targetDir, 'docs', dest);
    if (!fs.existsSync(destDoc) || force) {
      fs.mkdirSync(path.dirname(destDoc), { recursive: true });
      fs.writeFileSync(destDoc, renderTemplate(fs.readFileSync(path.join(docsTplDir, tpl), 'utf8'), stack), 'utf8');
    }
  }
}

function installDocsAndConfigs(targetDir, stack, { force = false, forceHooks = force, strictTools = false, withFinops = false, agentDirName } = {}) {
  const cfgDir = path.join(HARNESS_ROOT, 'templates', 'configs');
  const resolvedAgentDir = agentDirName ?? resolveAgentDirName(targetDir);
  const agentDir = path.join(targetDir, resolvedAgentDir);
  installExternalToolConfigs(targetDir, { force, strictTools });
  if (withFinops) copyFileIfAllowed(path.join(cfgDir, 'finops-pricing.json'), path.join(targetDir, 'configs', 'finops-pricing.json'), forceHooks);
  copyFileIfAllowed(path.join(cfgDir, 'mcp-servers.template.json'), path.join(agentDir, 'mcp-servers.template.json'), force);
  writeHookConfigFile(path.join(HARNESS_ROOT, 'templates', 'hooks.template.json'), path.join(agentDir, 'hooks.json'), { force: forceHooks });
  copyDirRecursive(path.join(HARNESS_ROOT, 'templates', 'github'), path.join(targetDir, '.github'), { force });
  installTriadDocs(targetDir, stack, { force, withFinops });
  installWorkspaceThreatModel(targetDir, stack, force);
}

/**
 * Gera `CLAUDE.md`, `.claude/agents/*.md` e `.claude/settings.json`.
 * Exemplo: installMultiAgentBridge(targetDir, stack, { force: false });
 * @param {string} targetDir
 * @param {Record<string, any>} stack
 * @param {{ force?: boolean; runtime?: string }} [options]
 */
export function installMultiAgentBridge(targetDir, stack, { force = false, runtime = 'node' } = {}) {
  const claudeTpl = path.join(HARNESS_ROOT, 'templates', 'CLAUDE.template.md');
  const claudeDest = path.join(targetDir, 'CLAUDE.md');
  if (fs.existsSync(claudeTpl) && (!fs.existsSync(claudeDest) || force)) {
    fs.writeFileSync(claudeDest, renderTemplate(fs.readFileSync(claudeTpl, 'utf8'), stack), 'utf8');
  }
  copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'claude-agents'), path.join(targetDir, '.claude', 'agents'), { force, extFilter: '.md' });
  writeHookConfigFile(path.join(HARNESS_ROOT, 'templates', 'claude-settings.template.json'), path.join(targetDir, '.claude', 'settings.json'), { force, runtime });
}

/**
 * Instala adaptador nativo do OpenCode em `.opencode/`.
 * Exemplo: installOpenCodeBridge(targetDir, { force: false });
 * @param {string} targetDir
 * @param {{ force?: boolean }} [options]
 */
export function installOpenCodeBridge(targetDir, { force = false } = {}) {
  copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'opencode', 'plugins'), path.join(targetDir, '.opencode', 'plugins'), { force, extFilter: '.mjs' });
  copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'opencode', 'agents'), path.join(targetDir, '.opencode', 'agents'), { force, extFilter: '.md' });
}

/**
 * Instala Steering nativo do AWS Kiro em `.kiro/steering/aegis.md`.
 * Exemplo: installKiroBridge(targetDir, { force: false });
 * @param {string} targetDir
 * @param {{ force?: boolean }} [options]
 */
export function installKiroBridge(targetDir, { force = false } = {}) {
  copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'kiro', 'steering'), path.join(targetDir, '.kiro', 'steering'), { force, extFilter: '.md' });
}

/**
 * Instala hooks nativos do Cursor em `.cursor/hooks.json`.
 * Exemplo: installCursorBridge(targetDir, { force: false });
 * @param {string} targetDir
 * @param {{ force?: boolean; runtime?: string }} [options]
 */
export function installCursorBridge(targetDir, { force = false, runtime = 'node' } = {}) {
  writeHookConfigFile(path.join(HARNESS_ROOT, 'templates', 'cursor', 'hooks.json'), path.join(targetDir, '.cursor', 'hooks.json'), { force, runtime });
}

function resolveGitHooksDir(targetDir) {
  const dotGit = path.join(targetDir, '.git');
  if (!fs.existsSync(dotGit)) return null;
  if (fs.statSync(dotGit).isDirectory()) return path.join(dotGit, 'hooks');
  const pointer = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s+(.+)$/m);
  if (!pointer) return null;
  const resolved = path.resolve(targetDir, pointer[1].trim());
  const norm = resolved.replace(/\\/g, '/');
  const normRoot = path.resolve(targetDir).replace(/\\/g, '/');
  if (!norm.startsWith(`${normRoot}/`) && !norm.includes('/.git/worktrees/')) return null;
  const commonDirFile = path.join(resolved, 'commondir');
  if (fs.existsSync(commonDirFile)) {
    const commonRel = fs.readFileSync(commonDirFile, 'utf8').trim();
    if (commonRel) return path.join(path.resolve(resolved, commonRel), 'hooks');
  }
  return path.join(resolved, 'hooks');
}

function canOverwriteHookFile({ hookPath, force, upgrade, marker }) {
  if (!fs.existsSync(hookPath) || force) return true;
  if (!upgrade) return false;
  return fs.readFileSync(hookPath, 'utf8').includes(marker);
}

const PRE_COMMIT_HOOK_SCRIPT = [
  '#!/usr/bin/env sh',
  '# Aegis Harness — Trava física universal de pré-commit (Node.js | GF-05 safe)',
  'if command -v node >/dev/null 2>&1; then',
  '  if [ -f ".agents/scripts/aegis-hook-guard.mjs" ]; then',
  '    exec node .agents/scripts/aegis-hook-guard.mjs --pre-commit',
  '  elif [ -f ".agent/scripts/aegis-hook-guard.mjs" ]; then',
  '    exec node .agent/scripts/aegis-hook-guard.mjs --pre-commit',
  '  elif [ -f "scripts/aegis-hook-guard.mjs" ]; then',
  '    exec node scripts/aegis-hook-guard.mjs --pre-commit',
  '  fi',
  'fi',
  'echo "Aegis Pre-Commit: instale Node.js (>=20) e garanta .agents/scripts/aegis-hook-guard.mjs." >&2',
  'exit 1',
  '',
].join('\n');

const POST_COMMIT_HOOK_SCRIPT = [
  '#!/bin/sh',
  '# Aegis Harness — Registro FinOps determinístico pós-commit (JSONL-only, sem reescrever HEAD)',
  'if [ "${AEGIS_POST_COMMIT_ACTIVE:-0}" = "1" ]; then',
  '  exit 0',
  'fi',
  'if command -v node >/dev/null 2>&1; then',
  '  if [ -f ".agents/scripts/compare-roi.mjs" ]; then',
  '    node .agents/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f ".agent/scripts/compare-roi.mjs" ]; then',
  '    node .agent/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f "scripts/compare-roi.mjs" ]; then',
  '    node scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  elif [ -f "templates/scripts/compare-roi.mjs" ]; then',
  '    node templates/scripts/compare-roi.mjs --post-commit --no-auto-sync || true',
  '  fi',
  'fi',
  'exit 0',
  '',
].join('\n');

/**
 * Instala Git hook `.git/hooks/pre-commit` compatível com worktrees (resolve `.agents/scripts` -> `.agent/scripts` -> `scripts`, fail-closed).
 * Exemplo: installGitPreCommitHook(targetDir, { force: false, upgrade: true });
 * @param {string} targetDir
 * @param {{ force?: boolean; upgrade?: boolean }} [options]
 */
export function installGitPreCommitHook(targetDir, { force = false, upgrade = false } = {}) {
  const hooksDir = resolveGitHooksDir(targetDir);
  if (!hooksDir) return;
  fs.mkdirSync(hooksDir, { recursive: true });
  const hookPath = path.join(hooksDir, 'pre-commit');
  if (!canOverwriteHookFile({ hookPath, force, upgrade, marker: 'aegis-hook-guard' })) return;
  fs.writeFileSync(hookPath, PRE_COMMIT_HOOK_SCRIPT, { encoding: 'utf8', mode: 0o755 });
}

/**
 * Instala Git hook `.git/hooks/post-commit` para registro FinOps JSONL-only (sem reescrever HEAD, GF-01/GF-07).
 * No `--upgrade` (sem `--force`), preserva hooks customizados que não pertençam ao Aegis.
 * @param {string} targetDir
 * @param {{ force?: boolean; upgrade?: boolean }} [options]
 */
export function installGitPostCommitHook(targetDir, { force = false, upgrade = false } = {}) {
  const hooksDir = resolveGitHooksDir(targetDir);
  if (!hooksDir) return;
  fs.mkdirSync(hooksDir, { recursive: true });
  const hookPath = path.join(hooksDir, 'post-commit');
  if (!canOverwriteHookFile({ hookPath, force, upgrade, marker: 'compare-roi.mjs' })) return;
  fs.writeFileSync(hookPath, POST_COMMIT_HOOK_SCRIPT, { encoding: 'utf8', mode: 0o755 });
}

function runGitSafe(targetDir, args, extra = {}) {
  try {
    const stdout = execFileSync('git', args, {
      cwd: targetDir,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      ...extra,
    });
    return { ok: true, stdout: stdout ?? '', error: '' };
  } catch (err) {
    const stderr = typeof err?.stderr === 'string' ? err.stderr.trim() : '';
    const error = stderr.length > 0 ? stderr : String(err?.message ?? err);
    return { ok: false, stdout: '', error };
  }
}

function normalizeFsPath(p) {
  const real = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(p) : fs.realpathSync(p);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

function isTargetGitRoot(targetDir) {
  if (!fs.existsSync(path.join(targetDir, '.git'))) return false;
  const top = runGitSafe(targetDir, ['rev-parse', '--show-toplevel']);
  if (!top.ok || !top.stdout.trim()) return false;
  try {
    return normalizeFsPath(top.stdout.trim()) === normalizeFsPath(targetDir);
  } catch (err) {
    if (process.env.AEGIS_DEBUG) cliPrint(`[debug] realpathSync falhou: ${err.message}`);
    return false;
  }
}

function hasExistingPreCommitHook(targetDir) {
  const customHooks = runGitSafe(targetDir, ['config', '--get', 'core.hooksPath']);
  if (customHooks.ok && customHooks.stdout.trim()) {
    const customDir = path.resolve(targetDir, customHooks.stdout.trim());
    if (fs.existsSync(path.join(customDir, 'pre-commit'))) return true;
  }
  const hooksDir = resolveGitHooksDir(targetDir);
  return Boolean(hooksDir && fs.existsSync(path.join(hooksDir, 'pre-commit')));
}

function parsePorcelainZPaths(rawOutput) {
  if (!rawOutput) return [];
  const tokens = rawOutput.split('\0');
  const seen = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry.length < MIN_PORCELAIN_ENTRY_LEN) continue;
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (filePath) seen.add(filePath);
    if ((status.includes('R') || status.includes('C')) && tokens[i + 1]) {
      seen.add(tokens[i + 1]);
      i += 1;
    }
  }
  return Array.from(seen);
}

function inspectGitBootstrapState(targetDir) {
  if (!isTargetGitRoot(targetDir)) {
    return { isRepoRoot: false, wasClean: false, hadPreCommitHook: false };
  }
  const status = runGitSafe(targetDir, ['status', '--porcelain=v1', '-z', '-uall']);
  return {
    isRepoRoot: true,
    wasClean: status.ok && status.stdout.length === 0,
    hadPreCommitHook: hasExistingPreCommitHook(targetDir),
  };
}

function rollbackStagedPaths(targetDir, paths) {
  if (paths.length === 0) return;
  const hasHead = runGitSafe(targetDir, ['rev-parse', '--verify', 'HEAD']).ok;
  for (let i = 0; i < paths.length; i += GIT_ROLLBACK_CHUNK_SIZE) {
    const chunk = paths.slice(i, i + GIT_ROLLBACK_CHUNK_SIZE);
    const cmd = hasHead ? ['reset', '-q', 'HEAD', '--', ...chunk] : ['rm', '--cached', '-q', '--', ...chunk];
    runGitSafe(targetDir, cmd);
  }
}

function commitBootstrapChanges({ targetDir, mode }) {
  const status = runGitSafe(targetDir, ['status', '--porcelain=v1', '-z', '-uall']);
  if (!status.ok) return { committed: false, reason: status.error };
  const paths = parsePorcelainZPaths(status.stdout);
  if (paths.length === 0) {
    cliPrint('ℹ️  [Aegis --commit] Nenhuma alteração rastreável para commitar.');
    return { committed: false, reason: 'no_changes' };
  }
  const addRes = runGitSafe(targetDir, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], {
    input: `${paths.join('\0')}\0`,
  });
  if (!addRes.ok) return { committed: false, reason: addRes.error };
  const verb = mode === 'upgrade' ? 'upgrade' : 'install';
  const msg = `chore(aegis): ${verb} Aegis Harness v${HARNESS_DISPLAY_VERSION}`;
  const commitRes = runGitSafe(targetDir, ['commit', '-m', msg]);
  if (!commitRes.ok) {
    rollbackStagedPaths(targetDir, paths);
    cliPrint(`⚠️  [Aegis --commit] Commit não concluído (staging revertido, sem --no-verify): ${commitRes.error.split('\n')[0]}`);
    return { committed: false, reason: commitRes.error };
  }
  cliPrint(`✅ [Aegis --commit] Commit isolado criado (${paths.length} arquivo(s)): "${msg}"`);
  return { committed: true, reason: '' };
}

function installBootstrapGitHooks(targetDir, opts) {
  const hookOpts = { force: opts.force, upgrade: opts.upgrade };
  installGitPreCommitHook(targetDir, hookOpts);
  if (opts.withFinops) installGitPostCommitHook(targetDir, hookOpts);
}

function resolveCommitSkipNotice(opts, gitState) {
  if (!opts.commit) return '💡 [Próximo Passo] Revise `git status` e faça um commit isolado do Aegis antes da primeira feature (ou use `--commit` em árvores limpas).';
  if (!gitState.isRepoRoot) return '⚠️  [Aegis --commit] Pasta alvo não é raiz de um repositório Git — commit ignorado.';
  if (!gitState.wasClean) return '⚠️  [Aegis --commit] Árvore Git já possuía alterações prévias — commit automático recusado para preservar seu trabalho.';
  return '';
}

function finalizeBootstrapGitState({ targetDir, opts, gitState }) {
  const skipNotice = resolveCommitSkipNotice(opts, gitState);
  if (skipNotice) {
    installBootstrapGitHooks(targetDir, opts);
    cliPrint(skipNotice);
    return;
  }
  const mode = opts.upgrade ? 'upgrade' : 'install';
  const hookOpts = { force: opts.force, upgrade: opts.upgrade };
  if (!gitState.hadPreCommitHook) {
    commitBootstrapChanges({ targetDir, mode });
    installBootstrapGitHooks(targetDir, opts);
    return;
  }
  installGitPreCommitHook(targetDir, hookOpts);
  commitBootstrapChanges({ targetDir, mode });
  if (opts.withFinops) installGitPostCommitHook(targetDir, hookOpts);
}

async function reconcileMarkdownOnUpgrade({ targetPath, relPath, templateContent, force, upgrade, interactive, diffs }) {
  if (!fs.existsSync(targetPath) || force) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, templateContent, 'utf8');
    return;
  }
  if (!upgrade) return;
  const localContent = fs.readFileSync(targetPath, 'utf8');
  if (/<!--\s*aegis:managed\b/i.test(localContent)) {
    fs.writeFileSync(targetPath, templateContent, 'utf8');
    return;
  }
  const diff = diffMarkdownSections(localContent, templateContent);
  if (!diff.hasDiff) return;
  if (interactive) {
    await resolveUpgradeDiffInteractive({ targetPath, relPath, localContent, templateContent, diff });
    return;
  }
  diffs.push({ relPath, diff });
}

/**
 * Instala módulos `.agents/rules/*.md` respeitando `--force` (F-30) e preservando customizações no `--upgrade`.
 * Exemplo: installModularRules(targetDir, { force: false });
 * @param {string} targetDir
 * @param {{ force?: boolean; upgrade?: boolean; interactive?: boolean; diffs?: Array<any> }} [options]
 */
export async function installModularRules(targetDir, { force = false, upgrade = false, interactive = false, diffs = [] } = {}) {
  const agentDirName = resolveAgentDirName(targetDir);
  const rulesDest = path.join(targetDir, agentDirName, 'rules');
  const rulesSrc = path.join(HARNESS_ROOT, 'templates', 'rules');
  if (!upgrade || force) {
    copyFlatFiles(rulesSrc, rulesDest, { force, extFilter: '.md' });
    return;
  }
  if (!fs.existsSync(rulesSrc)) return;
  for (const name of fs.readdirSync(rulesSrc).filter((f) => f.endsWith('.md'))) {
    const templateContent = fs.readFileSync(path.join(rulesSrc, name), 'utf8');
    await reconcileMarkdownOnUpgrade({
      targetPath: path.join(rulesDest, name),
      relPath: `${agentDirName}/rules/${name}`,
      templateContent,
      force,
      upgrade,
      interactive,
      diffs,
    });
  }
}

function migrateLegacyGateCommand(command, agentDirName, managedNames) {
  const scriptsPrefix = `${agentDirName}/scripts`;
  let updated = String(command ?? '')
    .replace(/\bpython3?\s+scripts\/check-test-naming-governance\.py\b/g, `node ${scriptsPrefix}/check-test-naming-governance.mjs`)
    .replace(/\bpython3?\s+scripts\/check-lockfile-sync\.py\b/g, `node ${scriptsPrefix}/check-lockfile-sync.mjs`)
    .replace(/\b(python3?)\s+scripts\/(check-[a-z0-9-]+\.py)\b/g, `$1 ${scriptsPrefix}/$2`);
  updated = updated.replace(/\bnode\s+scripts\/([A-Za-z0-9._-]+\.mjs)\b/g, (full, scriptName) => (
    managedNames.has(scriptName) ? `node ${scriptsPrefix}/${scriptName}` : full
  ));
  return updated;
}

function backfillMissingGatesOnUpgrade(cfgPath, stack, agentDirName = '.agents') {
  try {
    const existing = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!existing || typeof existing !== 'object') return;
    if (!Array.isArray(existing.gates) || existing.gates.length === 0) {
      fs.writeFileSync(cfgPath, JSON.stringify({ ...existing, gates: stack.gates }, null, 2), 'utf8');
      return;
    }
    const managedNames = getManagedScriptNames();
    let changed = false;
    const migratedGates = existing.gates.map((gate) => {
      if (!gate || typeof gate.command !== 'string') return gate;
      const nextCmd = migrateLegacyGateCommand(gate.command, agentDirName, managedNames);
      if (nextCmd !== gate.command) changed = true;
      return { ...gate, command: nextCmd };
    });
    if (changed) fs.writeFileSync(cfgPath, JSON.stringify({ ...existing, gates: migratedGates }, null, 2), 'utf8');
  } catch {
    // Preserva arquivo customizado caso não seja JSON estrito
  }
}

function createHarnessConfigObject(stack, agentHost) {
  return {
    harness: 'aegis-harness',
    version: HARNESS_CONFIG_VERSION,
    agentHost,
    language: stack.language,
    stackSummary: stack.stackSummary,
    testDomains: stack.testDomains,
    blastRadius: { securityPatterns: [] },
    gates: stack.gates,
  };
}

async function writeHarnessAndConstitution(targetDir, stack, { force = false, upgrade = false, interactive = false, agentHost = 'all', agentDirName = '.agents', diffs = [] } = {}) {
  const cfgPath = path.join(targetDir, 'harness.config.json');
  if (!fs.existsSync(cfgPath) || force) {
    fs.writeFileSync(cfgPath, JSON.stringify(createHarnessConfigObject(stack, agentHost), null, 2), 'utf8');
  } else if (upgrade) {
    backfillMissingGatesOnUpgrade(cfgPath, stack, agentDirName);
  }
  const tpl = fs.readFileSync(path.join(HARNESS_ROOT, 'templates', 'AGENTS.template.md'), 'utf8');
  await reconcileMarkdownOnUpgrade({
    targetPath: path.join(targetDir, 'AGENTS.md'),
    relPath: 'AGENTS.md',
    templateContent: renderTemplate(tpl, stack),
    force,
    upgrade,
    interactive,
    diffs,
  });
}

function installHostBridges({ opts, stack, agentHost, forceMotor }) {
  if (agentHost === 'claude' || agentHost === 'all') installMultiAgentBridge(opts.target, stack, { force: forceMotor, runtime: opts.runtime });
  if (agentHost === 'opencode' || agentHost === 'all') installOpenCodeBridge(opts.target, { force: forceMotor });
  if (agentHost === 'kiro' || agentHost === 'all') installKiroBridge(opts.target, { force: forceMotor });
  if (agentHost === 'cursor' || agentHost === 'all') installCursorBridge(opts.target, { force: forceMotor, runtime: opts.runtime });
}

function reportUpgradeDiffs(targetDir, upgradeDiffs) {
  if (upgradeDiffs.length > 0) {
    const reportPath = writeUpgradeDiffReport(targetDir, upgradeDiffs);
    cliPrint(`📝 [Smart Upgrade] ${upgradeDiffs.length} arquivo(s) customizado(s) preservado(s). Relatório salvo em ${path.relative(targetDir, reportPath)} (use --upgrade --interactive para revisar no terminal).`);
  }
  const agentDirName = resolveAgentDirName(targetDir);
  const overlaps = detectCustomRuleOverlaps(path.join(targetDir, agentDirName, 'rules'));
  if (overlaps.length > 0) {
    cliPrint('⚠️  [Rule Overlap] Possível sobreposição entre rules locais e gerenciadas (nenhum arquivo alterado — peça ao agente para revisar semanticamente):');
    for (const item of overlaps) {
      cliPrint(`   • ${agentDirName}/rules/${item.customFile} ("${item.customTopic}") ↔ ${item.managedFile} ("${item.managedTopic}")`);
    }
  }
}

function capturePreUpgradeThreatState(opts) {
  if (!opts.upgrade) return false;
  const prev = verifyThreatSurfaceAndVaccines(opts.target);
  return !prev.skipped && prev.ok;
}

function resyncThreatHashIfClean(targetDir, wasCleanBeforeUpgrade) {
  if (wasCleanBeforeUpgrade) verifyThreatSurfaceAndVaccines(targetDir, { sync: true });
}

async function installCoreArtifacts({ opts, stack, agentHost, agentDirName, forceMotor, upgradeDiffs }) {
  const wasThreatClean = capturePreUpgradeThreatState(opts);
  copyTemplateScripts(opts.target, { force: forceMotor, hasPython: Boolean(stack.hasPython), withFinops: Boolean(opts.withFinops), agentDirName });
  if (opts.upgrade) cleanupLegacyRootScripts(opts.target);
  installDocsAndConfigs(opts.target, stack, { force: opts.force, forceHooks: forceMotor, strictTools: Boolean(opts.strictTools), withFinops: Boolean(opts.withFinops), agentDirName });
  await installModularRules(opts.target, { force: opts.force, upgrade: opts.upgrade, interactive: opts.interactive, diffs: upgradeDiffs });
  await writeHarnessAndConstitution(opts.target, stack, { force: opts.force, upgrade: opts.upgrade, interactive: opts.interactive, agentHost, agentDirName, diffs: upgradeDiffs });
  installHostBridges({ opts, stack, agentHost, forceMotor });
  resyncThreatHashIfClean(opts.target, wasThreatClean);
}

async function runBootstrapCli() {
  const opts = parseCliOptions(process.argv);
  const gitState = inspectGitBootstrapState(opts.target);
  const forceMotor = opts.force || opts.upgrade;
  const agentHost = detectAgentHost(opts.target, opts.agent);
  const agentDirName = resolveAgentDirName(opts.target);
  const stack = detectProjectStack(opts.target, { strictTools: Boolean(opts.strictTools), agentDirName });
  const manifest = JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, 'sources.manifest.json'), 'utf8'));
  const globalSkillNames = collectInstalledGlobalSkillNames();
  const targetSkillsDir = path.join(opts.target, agentDirName, 'skills');
  fs.mkdirSync(targetSkillsDir, { recursive: true });
  syncBootstrapSkills({ manifest, targetSkillsDir, opts, globalSkillNames, harnessRoot: HARNESS_ROOT, print: cliPrint });
  const colliding = fs.readdirSync(targetSkillsDir).filter((name) => globalSkillNames.has(name));
  if (colliding.length > 0 && !opts.skipGlobalDuplicates) {
    cliPrint(`ℹ️  [Context Budget] Skills presentes também em ~/.gemini/config: ${colliding.join(', ')} (use --skip-global-duplicates em dev local se desejar).`);
  }
  const upgradeDiffs = [];
  await installCoreArtifacts({ opts, stack, agentHost, agentDirName, forceMotor, upgradeDiffs });
  setupRecommendedMcps({ harnessRoot: HARNESS_ROOT, targetDir: opts.target, agentHost, setupMcp: opts.setupMcp, mcpGlobalPath: opts.mcpGlobalPath, print: cliPrint });
  finalizeBootstrapGitState({ targetDir: opts.target, opts, gitState });
  reportUpgradeDiffs(opts.target, upgradeDiffs);
  cliPrint(`🎉 [Aegis Harness v${HARNESS_DISPLAY_VERSION} | host=${agentHost} | stack=${stack.language}] ${opts.upgrade ? 'Upgrade do motor concluído' : 'Instalação concluída'} em ${opts.target}!`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  await runBootstrapCli();
}
