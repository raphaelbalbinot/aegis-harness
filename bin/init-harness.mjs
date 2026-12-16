#!/usr/bin/env node
// @ts-check
/**
 * bin/init-harness.mjs — Aegis Harness v2.4 Polyglot Node.js Bootstrapper
 *
 * Detecta stacks políglotas (10 linguagens + monorepos packages/*, apps/*, workspaces),
 * sincroniza Agent Skills consolidadas em Hubs idempotentes e instala o motor em `<agentDir>/scripts/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupRecommendedMcps } from './mcp-setup.mjs';
import {
  finalizeBootstrapGitState,
  inspectGitBootstrapState,
  installGitPostCommitHook,
  installGitPreCommitHook,
  migrateLegacyGitHooks,
} from './lib/git-hooks.mjs';
import {
  collectInstalledGlobalSkillNames,
  consolidateMantisHubSkill,
  consolidateSkillHubs,
  copyDirRecursive,
  copyFileResilient,
  syncBootstrapSkills,
  writeTextResilient,
} from './lib/skill-sync.mjs';
import {
  detectCustomRuleOverlaps,
  diffMarkdownSections,
  installFinopsPricingCatalog,
  resolveUpgradeDiffInteractive,
  writeUpgradeDiffReport,
} from './lib/upgrade-diff.mjs';
import { discoverWorkspaceDirs } from '../templates/scripts/aegis-project-topology.mjs';
import { readHeadShaOrUnborn, resolveGitDirs } from '../templates/scripts/aegis-runtime-core.mjs';
import {
  DEFAULT_ENFORCEMENT_MODE,
  DEFAULT_OPTIONAL_MODULES,
  detectIdeHostFromMarkers,
  isDirectCliExecution,
  resolveEffectiveModules,
  resolveEnforcementMode,
  resolveOrchestrationConfig,
} from '../templates/scripts/aegis-modules.mjs';
import { writeOnboardingState } from '../templates/scripts/aegis-overrides.mjs';
import { runDoctorCli } from '../templates/scripts/aegis-doctor.mjs';
import { verifyThreatSurfaceAndVaccines } from '../templates/scripts/audit-verify.mjs';

export { consolidateMantisHubSkill, consolidateSkillHubs, installGitPostCommitHook, installGitPreCommitHook, migrateLegacyGitHooks };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HARNESS_ROOT = path.resolve(__dirname, '..');
const HARNESS_DISPLAY_VERSION = '2.4';
const HARNESS_CONFIG_VERSION = '2.4.0';
const MAX_TEST_DOMAINS = 8;

const VALID_AGENT_HOSTS = new Set(['antigravity', 'claude', 'codex', 'opencode', 'all']);
const RETIRED_AGENT_HOSTS = new Set(['kiro', 'cursor']);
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
]);
const RETIRED_MANAGED_SCRIPTS = ['review-context-signals.mjs'];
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
  '--refresh-skills': 'refreshSkills',
  '--skip-global-duplicates': 'skipGlobalDuplicates',
  '--all-skills': 'allSkills',
  '--setup-mcp': 'setupMcp',
  '--commit': 'commit',
  '--skip-skills': 'skipSkills',
  '--with-finops': 'withFinops',
  '--with-hallmark': 'withHallmark',
  '--with-mutation': 'withMutation',
  '--with-living-docs': 'withLivingDocs',
  '--with-gitlab-ci': 'withGitlabCi',
};

function cliPrint(message) {
  process.stdout.write(`${message}\n`);
}

function validateAgentCliOption(rawValue) {
  const normalized = String(rawValue ?? '').trim().toLowerCase();
  if (normalized === 'auto' || VALID_AGENT_HOSTS.has(normalized)) return normalized;
  const supported = Array.from(VALID_AGENT_HOSTS).join(', ');
  const label = normalized || '(vazio)';
  process.stderr.write(`❌ [Aegis] Host --agent inválido: "${label}". Hosts oficiais Tier 1 suportados: ${supported} (ou auto).\n`);
  process.exit(1);
}

function parseCliOptions(argv) {
  const boolDefaults = Object.fromEntries(Object.values(CLI_BOOL_FLAGS).map((key) => [key, false]));
  /** @type {Record<string, any>} */
  const opts = { target: process.cwd(), agent: 'auto', runtime: 'node', mcpGlobalPath: '', ...boolDefaults };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--strict-tools') {
      cliPrint('ℹ️  [Aegis] --strict-tools foi removido: sensores JS/TS zero-deps já são ativos por padrão e ferramentas opcionais (ast-grep/knip/depcruise) são detectadas automaticamente.');
    } else if (CLI_BOOL_FLAGS[arg]) opts[CLI_BOOL_FLAGS[arg]] = true;
    else if (arg === '--target' && argv[i + 1]) opts.target = path.resolve(argv[++i]);
    else if (arg === '--agent') opts.agent = validateAgentCliOption(argv[++i]);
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
 * Resolve o host agêntico do projeto alvo ('antigravity' | 'claude' | 'codex' | 'opencode' | 'all').
 * Exemplo: detectAgentHost(targetDir, 'antigravity') === 'antigravity'
 * @param {string} targetDir
 * @param {string} [requestedAgent]
 * @param {Record<string, string | undefined>} [env]
 */
export function detectAgentHost(targetDir, requestedAgent = 'auto', env = process.env) {
  const normalized = String(requestedAgent ?? 'auto').toLowerCase();
  if (VALID_AGENT_HOSTS.has(normalized)) return normalized;
  const detected = detectIdeHostFromMarkers(targetDir, env);
  return detected ? detected : 'all';
}

function copyFileIfAllowed(srcFile, destFile, force = false) {
  if (!fs.existsSync(srcFile)) return;
  if (!fs.existsSync(destFile) || force) {
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    copyFileResilient(srcFile, destFile);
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
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8').replace(/^\uFEFF/, ''));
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

function buildJsStackProfile(targetDir, hasFile, { scriptsPrefix = '.agents/scripts' } = {}) {
  const language = hasFile('tsconfig.json') ? 'typescript' : 'javascript';
  const pkg = JSON.parse(fs.readFileSync(path.join(targetDir, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const frameworks = JS_FRAMEWORK_LABELS.filter(([dep]) => Boolean(deps[dep])).map(([, label]) => label);
  const deadCodeGate = deps.knip
    ? { name: 'Dead Code & Orphans (knip)', command: 'npx knip' }
    : { name: 'Dead Code & Orphans (Zero-Deps)', command: `node ${scriptsPrefix}/check-dead-code.mjs` };
  const boundariesGate = deps['dependency-cruiser']
    ? { name: 'Module Boundaries (dependency-cruiser)', command: 'npx depcruise --config .dependency-cruiser.cjs .' }
    : { name: 'Architecture Boundaries (Zero-Deps)', command: `node ${scriptsPrefix}/check-architecture-boundaries.mjs` };
  const gates = [
    { name: 'Lockfile Sync Check', command: `node ${scriptsPrefix}/check-lockfile-sync.mjs` },
    ...(deps['@ast-grep/cli'] ? [{ name: 'AST Guardrails (ast-grep)', command: 'npx ast-grep scan' }] : []),
    deadCodeGate,
    boundariesGate,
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

function buildUniversalStackGates(scriptsPrefix) {
  return [
    { name: 'Lockfile Sync Check', command: `node ${scriptsPrefix}/check-lockfile-sync.mjs` },
    { name: 'Test Naming Governance', command: `node ${scriptsPrefix}/check-test-naming-governance.mjs` },
    { name: 'Clean Code 22 Rules Scan', command: `node ${scriptsPrefix}/scan-clean-code.mjs --changed --enforce-zero-rules` },
  ];
}

function deduplicateGates(gates, hasScopedNodeTests = false) {
  const seen = new Set();
  const result = [];
  for (const gate of gates) {
    if (hasScopedNodeTests && gate.command === 'npm test') continue;
    if (!seen.has(gate.name)) {
      seen.add(gate.name);
      result.push(gate);
    }
  }
  return result;
}

function expandWorkspaceCandidateDirs(targetDir) {
  const ordered = [];
  const seen = new Set();
  const discovered = discoverWorkspaceDirs(targetDir, { includeContainers: true, extraSubdirs: MONOREPO_SUBDIRS });
  for (const sub of [...MONOREPO_SUBDIRS, ...discovered]) {
    if (!seen.has(sub)) {
      seen.add(sub);
      ordered.push(sub);
    }
  }
  return ordered;
}

function buildSubdirJsProfile(dirPath, relPrefix) {
  const hasTs = fs.existsSync(path.join(dirPath, 'tsconfig.json'));
  const language = hasTs ? 'typescript' : 'javascript';
  const pkg = JSON.parse(fs.readFileSync(path.join(dirPath, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const frameworks = JS_FRAMEWORK_LABELS.filter(([dep]) => Boolean(deps[dep])).map(([, label]) => label);
  const summary = frameworks.length > 0 ? frameworks.join(', ') : language.toUpperCase();
  const gates = [
    ...(hasTs ? [{ name: `TypeScript Typecheck (${relPrefix})`, command: `npx tsc --noEmit --project ${relPrefix}/tsconfig.json` }] : []),
    { name: `Frontend/Node Tests (${relPrefix})`, command: `npm --prefix ${relPrefix} test` },
  ];
  return { language, stackSummary: `${summary} (${relPrefix})`, gates };
}

function detectSingleDirProfile(dirPath, relPrefix, { scriptsPrefix = '.agents/scripts' } = {}) {
  const hasFile = (rel) => fs.existsSync(path.join(dirPath, rel));
  if (hasFile('package.json')) return relPrefix ? buildSubdirJsProfile(dirPath, relPrefix) : buildJsStackProfile(dirPath, hasFile, { scriptsPrefix });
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
  const hasScopedNodeTests = profiles.some((p) => p.gates.some((g) => g.command.startsWith('npm --prefix ')));
  const mergedGates = deduplicateGates(
    [...profiles.flatMap((p) => p.gates), ...buildUniversalStackGates(scriptsPrefix)],
    hasScopedNodeTests,
  );
  return { language: 'polyglot', stackSummary: profiles.map((p) => p.stackSummary).join(' + '), gates: mergedGates };
}

function isExistingDirectory(dirPath) {
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function resolveAgentDirName(targetDir) {
  if (isExistingDirectory(path.join(targetDir, '.agents'))) return '.agents';
  if (isExistingDirectory(path.join(targetDir, '.agent'))) return '.agent';
  return '.agents';
}

function cleanupDuplicateSiblingHooks(targetDir, activeAgentDirName) {
  const siblingName = activeAgentDirName === '.agents' ? '.agent' : '.agents';
  const siblingHooksPath = path.join(targetDir, siblingName, 'hooks.json');
  if (!fs.existsSync(siblingHooksPath)) return;
  try {
    const raw = fs.readFileSync(siblingHooksPath, 'utf8');
    if (raw.includes('aegis-governance-guard') || raw.includes('aegis-hook-guard')) {
      fs.rmSync(siblingHooksPath, { force: true });
    }
  } catch {
    // Ignora arquivo ilegível na pasta irmã secundária
  }
}

function resolveDetectedProfile(detected, scriptsPrefix) {
  if (detected.length === 0) {
    return { language: 'polyglot', stackSummary: 'POLYGLOT', gates: buildUniversalStackGates(scriptsPrefix) };
  }
  if (detected.length === 1) {
    const single = detected[0];
    return { ...single, gates: deduplicateGates([...single.gates, ...buildUniversalStackGates(scriptsPrefix)]) };
  }
  return mergePolyglotProfiles(detected, scriptsPrefix);
}

/**
 * Varre a raiz e subdiretórios de monorepo (`packages/*`, `apps/*`, `workspaces`, `pnpm-workspace.yaml`, etc.).
 * @param {string} targetDir
 * @param {{ agentDirName?: string }} [options]
 */
export function detectAllProjectStacks(targetDir, { agentDirName } = {}) {
  const resolvedAgentDir = agentDirName ?? resolveAgentDirName(targetDir);
  const scriptsPrefix = `${resolvedAgentDir}/scripts`;
  const detected = [];
  const rootProfile = detectSingleDirProfile(targetDir, '', { scriptsPrefix });
  if (rootProfile) detected.push(rootProfile);
  for (const sub of expandWorkspaceCandidateDirs(targetDir)) {
    const subDir = path.join(targetDir, sub);
    if (!fs.existsSync(subDir) || !fs.statSync(subDir).isDirectory()) continue;
    const subProfile = detectSingleDirProfile(subDir, sub, { scriptsPrefix });
    if (subProfile) detected.push(subProfile);
  }
  return detected;
}

/**
 * Detecta a linguagem, frameworks, domínios de teste e portões determinísticos do projeto alvo (single-stack ou monorepo).
 * Exemplo: const stack = detectProjectStack(process.cwd());
 * @param {string} targetDir
 * @param {{ agentDirName?: string }} [options]
 */
export function detectProjectStack(targetDir, { agentDirName } = {}) {
  const resolvedAgentDir = agentDirName ?? resolveAgentDirName(targetDir);
  const scriptsPrefix = `${resolvedAgentDir}/scripts`;
  const detected = detectAllProjectStacks(targetDir, { agentDirName: resolvedAgentDir });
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
    ...listFilenamesInDir(path.join(HARNESS_ROOT, 'skills', 'sovereign', 'clean-code-audit', 'scripts')),
    ...LEGACY_MANAGED_SCRIPTS,
    ...RETIRED_MANAGED_SCRIPTS,
  ]);
}

function cleanupRetiredManagedScripts(targetDir, agentDirName) {
  const scriptsDir = path.join(targetDir, agentDirName, 'scripts');
  if (!fs.existsSync(scriptsDir) || !fs.statSync(scriptsDir).isDirectory()) return;
  for (const retired of RETIRED_MANAGED_SCRIPTS) {
    const absPath = path.join(scriptsDir, retired);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      fs.rmSync(absPath, { force: true });
    }
  }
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
  copyFlatFiles(
    path.join(HARNESS_ROOT, 'skills', 'sovereign', 'clean-code-audit', 'scripts'),
    targetScriptsDir,
    { force, extFilter: '.mjs' },
  );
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
  writeTextResilient(destPath, renderTemplate(fs.readFileSync(tplPath, 'utf8'), stack));
}

function writeHookConfigFile(tplPath, destPath, { force = false, agentDirName = '.agents' } = {}) {
  if (!fs.existsSync(tplPath) || (fs.existsSync(destPath) && !force)) return;
  const content = fs.readFileSync(tplPath, 'utf8').replace(/\{\{AGENT_DIR\}\}/g, () => agentDirName);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  writeTextResilient(destPath, content);
}

function installExternalToolConfigs(targetDir, { force }) {
  const cfgDir = path.join(HARNESS_ROOT, 'templates', 'configs');
  const deps = readProjectDeps(targetDir);
  if (deps['@ast-grep/cli']) {
    copyFileIfAllowed(path.join(cfgDir, 'ast-grep', 'sgconfig.yml'), path.join(targetDir, 'sgconfig.yml'), force);
    copyDirRecursive(path.join(cfgDir, 'ast-grep', 'rules'), path.join(targetDir, 'rules'), { force });
  }
  if (deps.knip) copyFileIfAllowed(path.join(cfgDir, 'knip.jsonc'), path.join(targetDir, 'knip.jsonc'), force);
  if (deps['dependency-cruiser']) {
    copyFileIfAllowed(path.join(cfgDir, '.dependency-cruiser.cjs'), path.join(targetDir, '.dependency-cruiser.cjs'), force);
  }
  if (deps.repomix) {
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
      writeTextResilient(destDoc, renderTemplate(fs.readFileSync(path.join(docsTplDir, tpl), 'utf8'), stack));
    }
  }
}

function readGitRemoteUrls(targetDir) {
  if (!fs.existsSync(path.join(targetDir, '.git'))) return [];
  const { commonGitDir } = resolveGitDirs(targetDir);
  const cfgPath = path.join(commonGitDir, 'config');
  if (!fs.existsSync(cfgPath)) return [];
  const lines = fs.readFileSync(cfgPath, 'utf8').split(/\r?\n/);
  const urls = [];
  let inRemote = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('[')) {
      inRemote = /^\[remote\s+"[^"]+"\]$/i.test(line);
      continue;
    }
    if (!inRemote) continue;
    const match = line.match(/^url\s*=\s*(.+)$/i);
    if (match?.[1]) urls.push(match[1].trim());
  }
  return urls;
}

function detectCiPlatform(targetDir, { withGitlabCi = false } = {}) {
  const remoteUrls = readGitRemoteUrls(targetDir);
  const hasGitlabRemote = remoteUrls.some((url) => /gitlab/i.test(url));
  const hasGithubRemote = remoteUrls.some((url) => /github\.com/i.test(url));
  const hasGitlabMarker = Boolean(
    withGitlabCi
    || hasGitlabRemote
    || fs.existsSync(path.join(targetDir, '.gitlab'))
    || fs.existsSync(path.join(targetDir, '.gitlab-ci.yml')),
  );
  const hasGithubDir = fs.existsSync(path.join(targetDir, '.github'));
  const isPureGitlab = hasGitlabMarker && !hasGithubDir && !hasGithubRemote;
  return { installGitlab: hasGitlabMarker, installGithub: !isPureGitlab };
}

const AEGIS_AUDIT_WORKFLOW_SIGNATURE = 'Aegis Harness — Mini-Auditoria Determinística & Governança';

function installOrUpgradeGithubAuditWorkflow(targetDir, { force = false, upgrade = false } = {}) {
  const srcGithubDir = path.join(HARNESS_ROOT, 'templates', 'github');
  const destGithubDir = path.join(targetDir, '.github');
  copyDirRecursive(srcGithubDir, destGithubDir, { force });
  if (!upgrade || force) return;
  const srcAudit = path.join(srcGithubDir, 'workflows', 'audit.yml');
  const destAudit = path.join(destGithubDir, 'workflows', 'audit.yml');
  if (!fs.existsSync(srcAudit) || !fs.existsSync(destAudit)) return;
  const currentContent = fs.readFileSync(destAudit, 'utf8');
  if (currentContent.includes(AEGIS_AUDIT_WORKFLOW_SIGNATURE) && !/^\s*-\s+master\s*$/m.test(currentContent)) {
    copyFileResilient(srcAudit, destAudit);
  }
}

function installDocsAndConfigs(targetDir, stack, { force = false, upgrade = false, forceHooks = force, withFinops = false, withGitlabCi = false, agentDirName = undefined } = {}) {
  const cfgDir = path.join(HARNESS_ROOT, 'templates', 'configs');
  const resolvedAgentDir = agentDirName ?? resolveAgentDirName(targetDir);
  const agentDir = path.join(targetDir, resolvedAgentDir);
  installExternalToolConfigs(targetDir, { force });
  if (withFinops) installFinopsPricingCatalog(path.join(cfgDir, 'finops-pricing.json'), path.join(targetDir, 'configs', 'finops-pricing.json'), { force, upgrade });
  copyFileIfAllowed(path.join(cfgDir, 'mcp-servers.template.json'), path.join(agentDir, 'mcp-servers.template.json'), force);
  writeHookConfigFile(path.join(HARNESS_ROOT, 'templates', 'hooks.template.json'), path.join(agentDir, 'hooks.json'), { force: forceHooks, agentDirName: resolvedAgentDir });
  const ciPlatform = detectCiPlatform(targetDir, { withGitlabCi });
  if (ciPlatform.installGithub) {
    installOrUpgradeGithubAuditWorkflow(targetDir, { force, upgrade });
  }
  if (ciPlatform.installGitlab) {
    copyFileIfAllowed(path.join(HARNESS_ROOT, 'templates', 'gitlab', '.gitlab-ci.yml'), path.join(targetDir, '.gitlab-ci.yml'), force);
  }
  installTriadDocs(targetDir, stack, { force, withFinops });
  installWorkspaceThreatModel(targetDir, stack, force);
}

/**
 * Gera `CLAUDE.md`, `.claude/agents/*.md` e `.claude/settings.json`.
 * Exemplo: installMultiAgentBridge(targetDir, stack, { force: false });
 * @param {string} targetDir
 * @param {Record<string, any>} stack
 * @param {{ force?: boolean; agentDirName?: string }} [options]
 */
export function installMultiAgentBridge(targetDir, stack, { force = false, agentDirName } = {}) {
  const resolvedAgentDir = agentDirName ?? resolveAgentDirName(targetDir);
  const claudeTpl = path.join(HARNESS_ROOT, 'templates', 'CLAUDE.template.md');
  const claudeDest = path.join(targetDir, 'CLAUDE.md');
  if (fs.existsSync(claudeTpl) && (!fs.existsSync(claudeDest) || force)) {
    writeTextResilient(claudeDest, renderTemplate(fs.readFileSync(claudeTpl, 'utf8'), stack));
  }
  copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'claude-agents'), path.join(targetDir, '.claude', 'agents'), { force, extFilter: '.md' });
  writeHookConfigFile(path.join(HARNESS_ROOT, 'templates', 'claude-settings.template.json'), path.join(targetDir, '.claude', 'settings.json'), { force, agentDirName: resolvedAgentDir });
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

function isRegularNonSymlinkFile(absPath) {
  try {
    return fs.lstatSync(absPath).isFile();
  } catch {
    return false;
  }
}

function removeDirIfEmpty(absDir) {
  try {
    if (fs.lstatSync(absDir).isDirectory() && fs.readdirSync(absDir).length === 0) fs.rmdirSync(absDir);
  } catch {
    // Diretório ausente ou não vazio
  }
}

function isManagedCursorMcpOnly(absPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(absPath, 'utf8').replace(/^\uFEFF/, ''));
    const keys = Object.keys(parsed?.mcpServers ?? {});
    return keys.length > 0 && keys.every((k) => k === 'chrome-devtools-mcp');
  } catch {
    return false;
  }
}

function cleanupRetiredIdeArtifactsOnUpgrade(targetDir, print = cliPrint) {
  const removed = [];
  const cursorHooks = path.join(targetDir, '.cursor', 'hooks.json');
  if (isRegularNonSymlinkFile(cursorHooks) && fs.readFileSync(cursorHooks, 'utf8').includes('aegis-hook-guard')) {
    fs.rmSync(cursorHooks, { force: true });
    removed.push('.cursor/hooks.json');
  }
  const cursorMcp = path.join(targetDir, '.cursor', 'mcp.json');
  if (isRegularNonSymlinkFile(cursorMcp) && isManagedCursorMcpOnly(cursorMcp)) {
    fs.rmSync(cursorMcp, { force: true });
    removed.push('.cursor/mcp.json');
  }
  const kiroSteering = path.join(targetDir, '.kiro', 'steering', 'aegis.md');
  if (isRegularNonSymlinkFile(kiroSteering) && /(?:aegis:managed|Aegis Engineering Harness)/i.test(fs.readFileSync(kiroSteering, 'utf8'))) {
    fs.rmSync(kiroSteering, { force: true });
    removed.push('.kiro/steering/aegis.md');
  }
  removeDirIfEmpty(path.join(targetDir, '.kiro', 'steering'));
  removeDirIfEmpty(path.join(targetDir, '.kiro'));
  removeDirIfEmpty(path.join(targetDir, '.cursor'));
  if (removed.length > 0) {
    print(`ℹ️  [Aegis --upgrade] Suporte a Kiro/Cursor foi removido (hosts oficiais Tier 1: antigravity, claude, codex, opencode). Removidos artefatos gerenciados: ${removed.join(', ')}.`);
  }
}

async function reconcileMarkdownOnUpgrade({ targetPath, relPath, templateContent, force, upgrade, interactive, diffs }) {
  if (!fs.existsSync(targetPath) || force) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    writeTextResilient(targetPath, templateContent);
    return;
  }
  if (!upgrade) return;
  const localContent = fs.readFileSync(targetPath, 'utf8');
  if (/<!--\s*aegis:managed\b/i.test(localContent)) {
    if (localContent !== templateContent) writeTextResilient(targetPath, templateContent);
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
    .replace(/\bpython3?\s+(?:scripts|\.agents?\/scripts)\/check-test-naming-governance\.py\b/g, `node ${scriptsPrefix}/check-test-naming-governance.mjs`)
    .replace(/\bpython3?\s+(?:scripts|\.agents?\/scripts)\/check-lockfile-sync\.py\b/g, `node ${scriptsPrefix}/check-lockfile-sync.mjs`)
    .replace(/\b(python3?)\s+(?:scripts|\.agents?\/scripts)\/(check-[a-z0-9-]+\.py)\b/g, `$1 ${scriptsPrefix}/$2`)
    .replace(/\bnpx\s+-p\s+@ast-grep\/cli\s+ast-grep\s+scan\b/g, 'npx ast-grep scan')
    .replace(/\bnpx\s+tsc\s+--noEmit\s+-p\s+/g, 'npx tsc --noEmit --project ');
  updated = updated.replace(/\bnode\s+(?:scripts|\.agents?\/scripts)\/([A-Za-z0-9._-]+\.mjs)\b/g, (full, scriptName) => (
    managedNames.has(scriptName) ? `node ${scriptsPrefix}/${scriptName}` : full
  ));
  return updated;
}

const OPTIONAL_JS_TOOLS = ['@ast-grep/cli', 'knip', 'dependency-cruiser'];

function detectJsPackageManagerInstallCmd(targetDir) {
  if (fs.existsSync(path.join(targetDir, 'pnpm-lock.yaml'))) {
    return fs.existsSync(path.join(targetDir, 'pnpm-workspace.yaml')) ? 'pnpm add -Dw' : 'pnpm add -D';
  }
  if (fs.existsSync(path.join(targetDir, 'yarn.lock'))) return 'yarn add -D';
  if (fs.existsSync(path.join(targetDir, 'bun.lock')) || fs.existsSync(path.join(targetDir, 'bun.lockb'))) return 'bun add -d';
  return 'npm i -D';
}

/**
 * Formata a sugestão opcional de instalação de ferramentas JS/TS especializadas ausentes no `package.json`.
 * Exemplo: const hint = formatOptionalToolsHint(targetDir);
 * @param {string} targetDir
 */
export function formatOptionalToolsHint(targetDir) {
  if (!fs.existsSync(path.join(targetDir, 'package.json'))) return '';
  const deps = readProjectDeps(targetDir);
  const missing = OPTIONAL_JS_TOOLS.filter((pkgName) => !deps[pkgName]);
  if (missing.length === 0) return '';
  const installCmd = detectJsPackageManagerInstallCmd(targetDir);
  const approveNote = installCmd === 'npm i -D' && missing.includes('@ast-grep/cli')
    ? ['   (Se o npm exibir aviso de allow-scripts, libere o binário nativo com: npm approve-scripts @ast-grep/cli)']
    : [];
  return [
    '💡 [Opcional — AST/Knip/Depcruise] Seus portões JS/TS zero-deps já estão ativos. Para turbinar com as ferramentas especializadas (detecção automática no próximo --upgrade):',
    `   ${installCmd} ${missing.join(' ')}`,
    ...approveNote,
  ].join('\n');
}

function reconcileJsSensorGates(gates, stackGates) {
  const result = [...gates];
  const replaceOrInsert = (matcher, targetGate) => {
    if (!targetGate) return;
    const idx = result.findIndex((g) => g && typeof g.command === 'string' && matcher.test(g.command));
    if (idx >= 0) result[idx] = targetGate;
    else result.push(targetGate);
  };
  const deadCodeGate = stackGates.find((g) => /\bknip\b|check-dead-code\.mjs/.test(g.command));
  const boundaryGate = stackGates.find((g) => /\bdepcruise\b|check-architecture-boundaries\.mjs/.test(g.command));
  const astGrepGate = stackGates.find((g) => /\bast-grep\b/.test(g.command));
  if (deadCodeGate) replaceOrInsert(/\bknip\b|check-dead-code\.mjs/, deadCodeGate);
  if (boundaryGate) replaceOrInsert(/\bdepcruise\b|check-architecture-boundaries\.mjs/, boundaryGate);
  if (astGrepGate && !result.some((g) => g && /\bast-grep\b/.test(String(g.command ?? '')))) result.push(astGrepGate);
  return result;
}

function readExistingHarnessConfig(targetDir) {
  const cfgPath = path.join(targetDir, 'harness.config.json');
  if (!fs.existsSync(cfgPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function hasLegacyFinopsArtifacts(targetDir, agentDirName) {
  return fs.existsSync(path.join(targetDir, 'configs', 'finops-pricing.json'))
    || fs.existsSync(path.join(targetDir, agentDirName, 'scripts', 'compare-roi.mjs'));
}

function resolveUpgradedAgentHost(existingAgentHost, explicitAgentHost) {
  if (explicitAgentHost) return explicitAgentHost;
  const retired = typeof existingAgentHost === 'string' && RETIRED_AGENT_HOSTS.has(existingAgentHost.toLowerCase());
  if (!retired) return '';
  cliPrint(`ℹ️  [Aegis --upgrade] agentHost legado "${existingAgentHost}" migrado para "all" (hosts Tier 1: antigravity, claude, codex, opencode).`);
  return 'all';
}

function migrateGateEntry(gate, agentDirName, managedNames) {
  if (!gate || typeof gate.command !== 'string') return gate;
  return { ...gate, command: migrateLegacyGateCommand(gate.command, agentDirName, managedNames) };
}

function backfillMissingGatesOnUpgrade(cfgPath, stack, { agentDirName = '.agents', explicitAgentHost = '', effectiveModules = DEFAULT_OPTIONAL_MODULES } = {}) {
  try {
    const existing = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!existing || typeof existing !== 'object') return;
    const managedNames = getManagedScriptNames();
    const rawGates = Array.isArray(existing.gates) && existing.gates.length > 0 ? existing.gates : stack.gates;
    const migratedGates = rawGates.map((gate) => migrateGateEntry(gate, agentDirName, managedNames));
    const nextAgentHost = resolveUpgradedAgentHost(existing.agentHost, explicitAgentHost);
    const nextCfg = {
      ...existing,
      ...(typeof existing.version === 'string' ? { version: HARNESS_CONFIG_VERSION } : {}),
      ...(existing.enforcement !== undefined ? { enforcement: resolveEnforcementMode(existing) } : {}),
      ...(nextAgentHost ? { agentHost: nextAgentHost } : {}),
      orchestration: resolveOrchestrationConfig(existing),
      modules: { ...DEFAULT_OPTIONAL_MODULES, ...effectiveModules },
      gates: reconcileJsSensorGates(migratedGates, stack.gates ?? []),
    };
    const serialized = JSON.stringify(nextCfg, null, 2);
    if (serialized !== JSON.stringify(existing, null, 2)) writeTextResilient(cfgPath, serialized);
  } catch {
    // Preserva arquivo customizado caso não seja JSON estrito
  }
}

function createHarnessConfigObject(stack, agentHost, modules = DEFAULT_OPTIONAL_MODULES) {
  return {
    harness: 'aegis-harness',
    version: HARNESS_CONFIG_VERSION,
    enforcement: DEFAULT_ENFORCEMENT_MODE,
    cleanCodeProfile: 'general',
    agentHost,
    language: stack.language,
    stackSummary: stack.stackSummary,
    orchestration: resolveOrchestrationConfig(null),
    modules: { ...DEFAULT_OPTIONAL_MODULES, ...modules },
    testDomains: stack.testDomains,
    blastRadius: { securityPatterns: [] },
    gates: stack.gates,
  };
}

async function writeHarnessAndConstitution(targetDir, stack, { force = false, upgrade = false, interactive = false, agentHost = 'all', explicitAgentHost = '', agentDirName = '.agents', effectiveModules = DEFAULT_OPTIONAL_MODULES, diffs = [] } = {}) {
  const cfgPath = path.join(targetDir, 'harness.config.json');
  if (!fs.existsSync(cfgPath) || force) {
    writeTextResilient(cfgPath, JSON.stringify(createHarnessConfigObject(stack, agentHost, effectiveModules), null, 2));
  } else if (upgrade) {
    backfillMissingGatesOnUpgrade(cfgPath, stack, { agentDirName, explicitAgentHost, effectiveModules });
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

function installHostBridges({ opts, stack, agentHost, agentDirName, forceMotor }) {
  if (agentHost === 'claude' || agentHost === 'all') installMultiAgentBridge(opts.target, stack, { force: forceMotor, agentDirName });
  if (agentHost === 'opencode' || agentHost === 'all') installOpenCodeBridge(opts.target, { force: forceMotor });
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

const BOOTSTRAP_SURFACE_HASH_RE = /<!--\s*aegis-surface-hash:\s*bootstrap\s*-->/i;

function capturePreUpgradeThreatState(opts) {
  if (!opts.upgrade) return false;
  const prev = verifyThreatSurfaceAndVaccines(opts.target);
  return !prev.skipped && prev.ok;
}

function hasBootstrapThreatHashMarker(targetDir) {
  const tmPath = path.join(targetDir, 'workspace', 'kb', 'THREAT_MODEL.md');
  if (!fs.existsSync(tmPath)) return false;
  try {
    return BOOTSTRAP_SURFACE_HASH_RE.test(fs.readFileSync(tmPath, 'utf8'));
  } catch {
    return false;
  }
}

function resyncThreatHashIfClean(targetDir, wasCleanBeforeUpgrade) {
  if (wasCleanBeforeUpgrade || hasBootstrapThreatHashMarker(targetDir)) {
    verifyThreatSurfaceAndVaccines(targetDir, { sync: true });
  }
}

function ensureScratchGitignored(targetDir) {
  if (!fs.existsSync(path.join(targetDir, '.git'))) return;
  const gitignorePath = path.join(targetDir, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    writeTextResilient(gitignorePath, 'scratch/\n');
    return;
  }
  const current = fs.readFileSync(gitignorePath, 'utf8');
  if (/^\s*\/?scratch(?:\/.*|\/)?\s*$/m.test(current)) return;
  const prefix = current.endsWith('\n') || current.length === 0 ? current : `${current}\n`;
  writeTextResilient(gitignorePath, `${prefix}scratch/\n`);
}

function markBrownfieldOnboardingIfApplicable(targetDir, opts) {
  if (opts.upgrade || !fs.existsSync(path.join(targetDir, '.git'))) return;
  const head = readHeadShaOrUnborn(targetDir);
  if (!head || head === 'UNBORN') return;
  writeOnboardingState(targetDir, { brownfield: true, pending: true });
}

async function installCoreArtifacts({ opts, stack, agentHost, agentDirName, forceMotor, effectiveModules, upgradeDiffs }) {
  const withFinops = Boolean(effectiveModules.finops);
  ensureScratchGitignored(opts.target);
  copyTemplateScripts(opts.target, { force: forceMotor, hasPython: Boolean(stack.hasPython), withFinops, agentDirName });
  if (forceMotor) {
    cleanupDuplicateSiblingHooks(opts.target, agentDirName);
  }
  if (opts.upgrade) {
    cleanupLegacyRootScripts(opts.target);
    cleanupRetiredManagedScripts(opts.target, agentDirName);
    cleanupRetiredIdeArtifactsOnUpgrade(opts.target);
  }
  installDocsAndConfigs(opts.target, stack, { force: opts.force, upgrade: opts.upgrade, forceHooks: forceMotor, withFinops, withGitlabCi: Boolean(opts.withGitlabCi), agentDirName });
  await installModularRules(opts.target, { force: opts.force, upgrade: opts.upgrade, interactive: opts.interactive, diffs: upgradeDiffs });
  const explicitAgentHost = opts.agent !== 'auto' ? agentHost : '';
  await writeHarnessAndConstitution(opts.target, stack, { force: opts.force, upgrade: opts.upgrade, interactive: opts.interactive, agentHost, explicitAgentHost, agentDirName, effectiveModules, diffs: upgradeDiffs });
  installHostBridges({ opts, stack, agentHost, agentDirName, forceMotor });
  markBrownfieldOnboardingIfApplicable(opts.target, opts);
}

function resolveBootstrapContext(argv) {
  const opts = parseCliOptions(argv);
  const agentDirName = resolveAgentDirName(opts.target);
  const existingConfig = opts.force ? null : readExistingHarnessConfig(opts.target);
  const effectiveModules = resolveEffectiveModules({
    existingConfig,
    cliOpts: opts,
    hasLegacyFinops: !opts.force && hasLegacyFinopsArtifacts(opts.target, agentDirName),
  });
  const effectiveOpts = {
    ...opts,
    withFinops: effectiveModules.finops,
    withHallmark: effectiveModules.hallmark,
    withMutation: effectiveModules.mutation,
    withLivingDocs: effectiveModules.livingDocs,
  };
  return {
    effectiveOpts,
    effectiveModules,
    agentDirName,
    agentHost: detectAgentHost(opts.target, opts.agent),
    forceMotor: opts.force || opts.upgrade,
    gitState: inspectGitBootstrapState(opts.target),
    stack: detectProjectStack(opts.target, { agentDirName }),
  };
}

function syncSkillsAndWarnDuplicates(targetDir, agentDirName, effectiveOpts) {
  const manifest = JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, 'sources.manifest.json'), 'utf8'));
  const globalSkillNames = collectInstalledGlobalSkillNames();
  const targetSkillsDir = path.join(targetDir, agentDirName, 'skills');
  fs.mkdirSync(targetSkillsDir, { recursive: true });
  syncBootstrapSkills({ manifest, targetSkillsDir, opts: effectiveOpts, globalSkillNames, harnessRoot: HARNESS_ROOT, print: cliPrint });
  const colliding = fs.readdirSync(targetSkillsDir).filter((name) => globalSkillNames.has(name));
  if (colliding.length > 0 && !effectiveOpts.skipGlobalDuplicates) {
    cliPrint(`ℹ️  [Context Budget] Skills presentes também em ~/.gemini/config: ${colliding.join(', ')} (use --skip-global-duplicates em dev local se desejar).`);
  }
}

async function runBootstrapCli() {
  const subcommand = String(process.argv[2] ?? '').trim().toLowerCase();
  if (subcommand === 'doctor' || subcommand === 'status') {
    runDoctorCli(process.argv.slice(3));
    return;
  }
  const ctx = resolveBootstrapContext(process.argv);
  const { effectiveOpts, effectiveModules, agentDirName, agentHost, forceMotor, gitState, stack } = ctx;
  const wasThreatClean = capturePreUpgradeThreatState(effectiveOpts);
  syncSkillsAndWarnDuplicates(effectiveOpts.target, agentDirName, effectiveOpts);
  const upgradeDiffs = [];
  await installCoreArtifacts({ opts: effectiveOpts, stack, agentHost, agentDirName, forceMotor, effectiveModules, upgradeDiffs });
  setupRecommendedMcps({ harnessRoot: HARNESS_ROOT, targetDir: effectiveOpts.target, agentHost, setupMcp: effectiveOpts.setupMcp, mcpGlobalPath: effectiveOpts.mcpGlobalPath, print: cliPrint });
  finalizeBootstrapGitState({
    targetDir: effectiveOpts.target,
    opts: effectiveOpts,
    gitState,
    displayVersion: HARNESS_DISPLAY_VERSION,
    agentDirName,
    managedScriptNames: getManagedScriptNames(),
    print: cliPrint,
    beforeCommit: () => resyncThreatHashIfClean(effectiveOpts.target, wasThreatClean),
  });
  reportUpgradeDiffs(effectiveOpts.target, upgradeDiffs);
  cliPrint(`🎉 [Aegis Harness v${HARNESS_DISPLAY_VERSION} | host=${agentHost} | stack=${stack.language}] ${effectiveOpts.upgrade ? 'Upgrade do motor concluído' : 'Instalação concluída'} em ${effectiveOpts.target}!`);
  const optionalToolsHint = formatOptionalToolsHint(effectiveOpts.target);
  if (optionalToolsHint) cliPrint(optionalToolsHint);
}

if (isDirectCliExecution(import.meta.url, process.argv[1])) {
  await runBootstrapCli();
}
