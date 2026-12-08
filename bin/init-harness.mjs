#!/usr/bin/env node
// @ts-check
/**
 * bin/init-harness.mjs — Aegis Harness Polyglot Node.js Bootstrapper
 *
 * Detecta stacks políglotas (TS/JS, Python, PHP, Go, Rust, Java, C#), sincroniza
 * 81 Agent Skills consolidadas em 15 Hubs idempotentes e instala bridges Multi-IDE.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setupRecommendedMcps } from './mcp-setup.mjs';
import { detectCustomRuleOverlaps, diffMarkdownSections, resolveUpgradeDiffInteractive, writeUpgradeDiffReport } from './lib/upgrade-diff.mjs';
import { verifyThreatSurfaceAndVaccines } from '../templates/scripts/audit-verify.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HARNESS_ROOT = path.resolve(__dirname, '..');
const GIT_CLONE_TIMEOUT_MS = 60000;
const MAX_TEST_DOMAINS = 8;
const PINNED_SHA_RE = /^[0-9a-f]{40}$/i;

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
const HUB_MAP = {
  'using-agent-skills': [
    'accessibility-engineering', 'api-and-interface-design', 'browser-testing-with-devtools',
    'ci-cd-and-automation', 'code-review-and-quality', 'code-simplification',
    'constraint-driven-development', 'context-engineering', 'debugging-and-error-recovery',
    'deprecation-and-migration', 'documentation-and-adrs', 'doubt-driven-development',
    'frontend-ui-engineering', 'git-workflow-and-versioning', 'idea-refine',
    'incremental-implementation', 'interview-me', 'observability-and-instrumentation',
    'performance-optimization', 'planning-and-task-breakdown', 'security-and-hardening',
    'shipping-and-launch', 'source-driven-development', 'spec-driven-development',
    'test-driven-development',
  ],
  'web-quality-audit': ['accessibility', 'best-practices', 'core-web-vitals', 'performance', 'seo'],
  'mantis-meta-agent': [
    'mantis-advise', 'mantis-architecture', 'mantis-calibrate', 'mantis-chain', 'mantis-critic',
    'mantis-dedupe', 'mantis-history', 'mantis-patch', 'mantis-pipeline-adapter', 'mantis-plan',
    'mantis-reflect', 'mantis-report', 'mantis-reproduce', 'mantis-researcher', 'mantis-review',
    'mantis-structural-index', 'mantis-summarize', 'mantis-threat-model',
  ],
  archify: ['archify-pr'],
  'modern-web-guidance': [],
  'chrome-extensions': [],
  hallmark: [],
  'clean-code-audit': [],
  'dag-slice-orchestrator': [],
  'deep-research': [],
  'egm-goldfish-review': [],
  'safe-anything': [],
  'skill-studio': ['skill-creator'],
  'database-hub': [
    'design-postgres-tables', 'postgres', 'postgres-database-migration', 'schema-exploration',
    'mariadb-features', 'mariadb-query-optimization',
    'mysql',
    'prisma-cli', 'prisma-client-api',
    'firebase-basics', 'firebase-firestore',
  ],
  'engineering-craft': [
    'ast-grep-structural-search', 'codebase-design', 'improve-codebase-architecture',
    'property-and-mutation-testing', 'prototype', 'retro', 'writing-for-agents',
  ],
};
const PRESERVE_SIBLING_MD_HUBS = new Set(['engineering-craft']);
const RETIRED_SKILLS = ['mcp-ecosystem-guide', 'skill-inspector'];
const MANTIS_ISOLATED_TOP = new Set(['mantis-meta-agent', 'mantis-advise']);
const LEGACY_PY_GATE_MIGRATIONS = [
  [/\bpython3?\s+scripts\/check-test-naming-governance\.py\b/g, 'node scripts/check-test-naming-governance.mjs'],
  [/\bpython3?\s+scripts\/check-lockfile-sync\.py\b/g, 'node scripts/check-lockfile-sync.mjs'],
];

function cliPrint(message) {
  process.stdout.write(`${message}\n`);
}

const HARNESS_DISPLAY_VERSION = '2.1';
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
};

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
  const { force = false, extFilter = '' } = options;
  fs.mkdirSync(destDir, { recursive: true });
  for (const file of fs.readdirSync(srcDir)) {
    if (extFilter && !file.endsWith(extFilter)) continue;
    const srcFile = path.join(srcDir, file);
    if (fs.statSync(srcFile).isFile()) copyFileIfAllowed(srcFile, path.join(destDir, file), force);
  }
}

function isExcludedRelPath(relPosix, entryName, filterSpec) {
  const excludeDirs = filterSpec.excludeDirs ?? [];
  if (excludeDirs.includes(relPosix) || excludeDirs.includes(entryName)) return true;
  const suffixes = filterSpec.excludeFileSuffixes ?? [];
  return suffixes.some((ext) => entryName.endsWith(ext));
}

function copyDirRecursive(src, dest, filterSpec = {}) {
  if (!fs.existsSync(src)) return;
  const rootSrc = filterSpec.rootSrc ?? src;
  const force = filterSpec.force ?? true;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const srcPath = path.join(src, entry.name);
    const relPosix = path.relative(rootSrc, srcPath).replace(/\\/g, '/');
    if (isExcludedRelPath(relPosix, entry.name, filterSpec)) continue;
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, { ...filterSpec, rootSrc });
    } else if (!fs.existsSync(destPath) || force) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function renderTemplate(rawText, stack) {
  return rawText
    .replace(/\{\{PROJECT_NAME\}\}/g, () => stack.projectName)
    .replace(/\{\{LANGUAGE\}\}/g, () => stack.language)
    .replace(/\{\{STACK_SUMMARY\}\}/g, () => stack.stackSummary)
    .replace(/\{\{TEST_DOMAINS\}\}/g, () => stack.testDomains.join(', '));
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

function buildJsStackProfile(targetDir, hasFile, { strictTools = false } = {}) {
  const language = hasFile('tsconfig.json') ? 'typescript' : 'javascript';
  const pkg = JSON.parse(fs.readFileSync(path.join(targetDir, 'package.json'), 'utf8'));
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const frameworks = JS_FRAMEWORK_LABELS.filter(([dep]) => Boolean(deps[dep])).map(([, label]) => label);
  const gates = [
    { name: 'Lockfile Sync Check', command: 'node scripts/check-lockfile-sync.mjs' },
    { name: 'AST Guardrails (ast-grep)', command: 'npx -p @ast-grep/cli ast-grep scan' },
    ...(deps.knip || strictTools ? [{ name: 'Dead Code & Orphans (knip)', command: 'npx knip' }] : []),
    ...(deps['dependency-cruiser'] || strictTools ? [{ name: 'Module Boundaries (dependency-cruiser)', command: 'npx depcruise --config .dependency-cruiser.cjs .' }] : []),
    ...(hasFile('tsconfig.json') ? [{ name: 'TypeScript Strict Typecheck', command: 'npx tsc --noEmit' }] : []),
    { name: 'Test Naming Governance', command: 'node scripts/check-test-naming-governance.mjs' },
    { name: 'Clean Code 22 Rules Scan', command: 'node scripts/scan-clean-code.mjs --changed --enforce-zero-rules' },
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

function buildNonJsStackProfile(targetDir, hasFile) {
  if (hasFile('pyproject.toml') || hasFile('requirements.txt')) {
    return {
      language: 'python',
      stackSummary: 'PYTHON',
      gates: [
        { name: 'Lockfile Sync Check', command: 'node scripts/check-lockfile-sync.mjs' },
        { name: 'Test Naming Governance', command: 'node scripts/check-test-naming-governance.mjs' },
        { name: 'Clean Code 22 Rules Scan', command: 'node scripts/scan-clean-code.mjs --changed --enforce-zero-rules' },
        { name: 'Python Architecture Boundaries', command: 'python scripts/check-architecture-boundaries.py' },
        { name: 'Python Dead Code Check', command: 'python scripts/check-dead-code.py' },
        { name: 'Pytest Suite', command: 'pytest' },
      ],
    };
  }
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
  return { language: 'polyglot', stackSummary: 'POLYGLOT', gates: [{ name: 'Test Naming Governance', command: 'node scripts/check-test-naming-governance.mjs' }] };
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

function detectSingleDirProfile(dirPath, relPrefix, { strictTools = false } = {}) {
  const hasFile = (rel) => fs.existsSync(path.join(dirPath, rel));
  if (hasFile('package.json')) return relPrefix ? buildSubdirJsProfile(dirPath, relPrefix) : buildJsStackProfile(dirPath, hasFile, { strictTools });
  if (hasFile('pyproject.toml') || hasFile('requirements.txt')) {
    const label = relPrefix ? `PYTHON (${relPrefix})` : 'PYTHON';
    const cmd = relPrefix ? `pytest ${relPrefix}` : 'pytest';
    const gates = relPrefix
      ? [{ name: `Pytest Suite (${relPrefix})`, command: cmd }]
      : buildNonJsStackProfile(dirPath, hasFile).gates;
    return { language: 'python', stackSummary: label, gates };
  }
  const nonJs = buildNonJsStackProfile(dirPath, hasFile);
  if (nonJs.language === 'polyglot') return null;
  return relPrefix ? { ...nonJs, stackSummary: `${nonJs.stackSummary} (${relPrefix})` } : nonJs;
}

function mergePolyglotProfiles(profiles) {
  const seen = new Set();
  const mergedGates = [];
  const hasScopedNodeTests = profiles.some((p) => p.gates.some((g) => g.command.startsWith('npm --prefix ')));
  for (const gate of [...profiles.flatMap((p) => p.gates), { name: 'Test Naming Governance', command: 'node scripts/check-test-naming-governance.mjs' }, { name: 'Clean Code 22 Rules Scan', command: 'node scripts/scan-clean-code.mjs --enforce-zero-rules' }]) {
    if (hasScopedNodeTests && gate.command === 'npm test') continue;
    if (!seen.has(gate.name)) {
      seen.add(gate.name);
      mergedGates.push(gate);
    }
  }
  return { language: 'polyglot', stackSummary: profiles.map((p) => p.stackSummary).join(' + '), gates: mergedGates };
}

/**
 * Detecta a linguagem, frameworks, domínios de teste e portões determinísticos do projeto alvo (single-stack ou monorepo).
 * Exemplo: const stack = detectProjectStack(process.cwd());
 * @param {string} targetDir
 */
export function detectProjectStack(targetDir, { strictTools = false } = {}) {
  const detected = [];
  const rootProfile = detectSingleDirProfile(targetDir, '', { strictTools });
  if (rootProfile) detected.push(rootProfile);
  for (const sub of MONOREPO_SUBDIRS) {
    const subDir = path.join(targetDir, sub);
    if (!fs.existsSync(subDir) || !fs.statSync(subDir).isDirectory()) continue;
    const subProfile = detectSingleDirProfile(subDir, sub, { strictTools });
    if (subProfile) detected.push(subProfile);
  }
  const hasPython = detected.some((item) => item.language === 'python');
  const profile = detected.length === 0
    ? { language: 'polyglot', stackSummary: 'POLYGLOT', gates: [{ name: 'Test Naming Governance', command: 'node scripts/check-test-naming-governance.mjs' }] }
    : (detected.length === 1 ? detected[0] : mergePolyglotProfiles(detected));
  return { projectName: path.basename(targetDir), ...profile, hasPython, testDomains: discoverTestDomains(targetDir) };
}

function verifyPinnedRemoteCommit(cloneRoot, pinnedCommit) {
  if (!pinnedCommit) return true;
  if (!PINNED_SHA_RE.test(pinnedCommit)) return false;
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: cloneRoot, encoding: 'utf8', shell: false }).trim();
    if (head.toLowerCase() === pinnedCommit.toLowerCase()) return true;
    execFileSync('git', ['fetch', '--depth', '1', 'origin', pinnedCommit], { cwd: cloneRoot, stdio: 'ignore', timeout: GIT_CLONE_TIMEOUT_MS, shell: false });
    execFileSync('git', ['checkout', '--detach', pinnedCommit], { cwd: cloneRoot, stdio: 'ignore', shell: false });
    const verified = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: cloneRoot, encoding: 'utf8', shell: false }).trim();
    return verified.toLowerCase() === pinnedCommit.toLowerCase();
  } catch {
    return false;
  }
}

function cloneVerifiedRemote(upstream, offline) {
  if (!upstream.repo || offline) return { remoteDir: null, tempCloneDir: null };
  const tempCloneDir = fs.mkdtempSync(path.join(os.tmpdir(), `aegis-${upstream.id}-`));
  try {
    execFileSync(
      'git',
      ['-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=8', 'clone', '--depth', '1', '--branch', upstream.branch ?? 'main', upstream.repo, tempCloneDir],
      { stdio: 'ignore', timeout: GIT_CLONE_TIMEOUT_MS, shell: false }
    );
    if (!verifyPinnedRemoteCommit(tempCloneDir, upstream.pinnedCommit)) {
      cliPrint(`⚠️  [Supply Chain Pinning] Commit não verificado para ${upstream.id}; usando fallback local.`);
      return { remoteDir: null, tempCloneDir };
    }
    const subPath = upstream.remoteSubdir ? path.join(tempCloneDir, upstream.remoteSubdir) : tempCloneDir;
    return fs.existsSync(subPath) ? { remoteDir: subPath, tempCloneDir } : { remoteDir: null, tempCloneDir };
  } catch {
    cliPrint(`⚠️  [Fallback Local] Usando snapshot local para ${upstream.id}.`);
    return { remoteDir: null, tempCloneDir };
  }
}

function addEntriesFromDir(dirPath, targetSet) {
  if (!fs.existsSync(dirPath)) return;
  for (const item of fs.readdirSync(dirPath)) targetSet.add(item);
}

function collectInstalledGlobalSkillNames(globalConfigRoot = path.join(os.homedir(), '.gemini', 'config')) {
  const found = new Set();
  addEntriesFromDir(path.join(globalConfigRoot, 'skills'), found);
  const pluginsDir = path.join(globalConfigRoot, 'plugins');
  if (!fs.existsSync(pluginsDir)) return found;
  for (const plug of fs.readdirSync(pluginsDir)) {
    addEntriesFromDir(path.join(pluginsDir, plug, 'skills'), found);
  }
  return found;
}

function syncUpstreamSkills(upstream, targetSkillsDir, syncOpts) {
  const fallbackBase = path.join(HARNESS_ROOT, upstream.fallbackDir ?? '');
  const { remoteDir, tempCloneDir } = cloneVerifiedRemote(upstream, syncOpts.offline);
  try {
    const sourceBase = remoteDir ?? fallbackBase;
    const usedRemote = Boolean(remoteDir);
    for (const skillName of upstream.skills) {
      if (syncOpts.skipGlobalDuplicates && syncOpts.globalSkillNames.has(skillName)) continue;
      const candidate = path.join(sourceBase, skillName);
      const singleRoot = usedRemote && fs.existsSync(path.join(sourceBase, 'SKILL.md')) ? sourceBase : null;
      const srcSkill = fs.existsSync(candidate) ? candidate : (singleRoot ?? path.join(fallbackBase, skillName));
      if (!fs.existsSync(srcSkill)) continue;
      if (usedRemote && syncOpts.updateCache) copyDirRecursive(srcSkill, path.join(fallbackBase, skillName), upstream);
      copyDirRecursive(srcSkill, path.join(targetSkillsDir, skillName), upstream);
    }
  } finally {
    if (tempCloneDir && fs.existsSync(tempCloneDir)) {
      try {
        fs.rmSync(tempCloneDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
      } catch (err) {
        if (process.env.AEGIS_DEBUG === '1') cliPrint(`[WARN] Falha ao limpar temp ${tempCloneDir}: ${String(err)}`);
      }
    }
  }
}

function hasSiblingMarkdownFiles(dirPath) {
  return fs.readdirSync(dirPath, { withFileTypes: true }).some(
    (entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'SKILL.md'
  );
}

function resolveConsolidatedRef(refsDir, subName) {
  if (fs.existsSync(path.join(refsDir, subName, 'SKILL.md'))) return `${subName}/SKILL.md`;
  if (fs.existsSync(path.join(refsDir, `${subName}.md`))) return `${subName}.md`;
  return null;
}

function moveSubSkillIntoReferences({ targetSkillsDir, refsDir, subName, preserveSiblings = false }) {
  const srcDir = path.join(targetSkillsDir, subName);
  const destMd = path.join(refsDir, `${subName}.md`);
  if (fs.existsSync(srcDir)) {
    if (preserveSiblings && hasSiblingMarkdownFiles(srcDir)) {
      if (fs.existsSync(destMd)) fs.rmSync(destMd, { force: true });
      copyDirRecursive(srcDir, path.join(refsDir, subName));
    } else {
      const srcMd = path.join(srcDir, 'SKILL.md');
      if (fs.existsSync(srcMd)) fs.copyFileSync(srcMd, destMd);
      for (const subEntry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (subEntry.isDirectory()) {
          copyDirRecursive(path.join(srcDir, subEntry.name), path.join(refsDir, subName, subEntry.name));
        }
      }
    }
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
  return resolveConsolidatedRef(refsDir, subName);
}

const HUB_GUARDRAIL_NOTES = {
  archify: '> **Aegis Offline Guardrail:** sempre execute scripts do Archify com `ARCHIFY_UPDATE_CHECK_DISABLED=1` (as versões são geridas pelo Aegis via `sources.manifest.json`).',
  'engineering-craft': '> **Aegis Guardrail:** use `docs/DIRETRIZES_DOMINIO.md` (Seção 2) no lugar de `GLOSSARY.md` e nunca oficialize termos sem confirmação do usuário; salve protótipos standalone em `scratch/prototypes/`.',
};

function upsertHubIndexBlock(hubSkillMd, { heading, refNames, note = '' }) {
  if (refNames.length === 0 || !fs.existsSync(hubSkillMd)) return;
  const current = fs.readFileSync(hubSkillMd, 'utf8');
  const lines = [...refNames]
    .sort()
    .map((name) => `- \`references/${name.endsWith('.md') ? name : `${name}.md`}\``)
    .join('\n');
  const noteBlock = note ? `\n\n${note}` : '';
  const block = `<!-- AEGIS-HUB-INDEX:START -->\n## ${heading}\n${lines}${noteBlock}\n<!-- AEGIS-HUB-INDEX:END -->`;
  const updated = current.includes('<!-- AEGIS-HUB-INDEX:START -->')
    ? current.replace(/<!-- AEGIS-HUB-INDEX:START -->[\s\S]*?<!-- AEGIS-HUB-INDEX:END -->/, () => block)
    : `${current.trimEnd()}\n\n${block}\n`;
  fs.writeFileSync(hubSkillMd, updated, 'utf8');
}

/**
 * Consolida estágios internos do Mantis em `mantis-meta-agent/references/` preservando assets/scripts (F-17).
 * Exemplo: const moved = consolidateMantisHubSkill(skillsDir);
 * @param {string} targetSkillsDir
 */
export function consolidateMantisHubSkill(targetSkillsDir) {
  const hubDir = path.join(targetSkillsDir, 'mantis-meta-agent');
  if (!fs.existsSync(hubDir)) return [];
  const refsDir = path.join(hubDir, 'references');
  fs.mkdirSync(refsDir, { recursive: true });
  const moved = [];
  for (const entry of fs.readdirSync(targetSkillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('mantis-') || MANTIS_ISOLATED_TOP.has(entry.name)) continue;
    if (moveSubSkillIntoReferences({ targetSkillsDir, refsDir, subName: entry.name })) moved.push(entry.name);
  }
  upsertHubIndexBlock(path.join(hubDir, 'SKILL.md'), { heading: 'Estágios Consolidados em `references/`', refNames: moved });
  return moved.sort();
}

/**
 * Consolida as 81 Agent Skills nos 15 Hubs canônicos com índice idempotente e limpeza de upgrades.
 * Exemplo: consolidateSkillHubs(path.join(targetDir, '.agents', 'skills'));
 * @param {string} targetSkillsDir
 */
export function consolidateSkillHubs(targetSkillsDir) {
  for (const retired of RETIRED_SKILLS) {
    const retiredDir = path.join(targetSkillsDir, retired);
    if (fs.existsSync(retiredDir)) fs.rmSync(retiredDir, { recursive: true, force: true });
  }
  for (const [hubName, subSkills] of Object.entries(HUB_MAP)) {
    const hubDir = path.join(targetSkillsDir, hubName);
    if (!fs.existsSync(hubDir) || subSkills.length === 0) continue;
    const refsDir = path.join(hubDir, 'references');
    fs.mkdirSync(refsDir, { recursive: true });
    const preserveSiblings = PRESERVE_SIBLING_MD_HUBS.has(hubName);
    const activeRefs = subSkills
      .map((sub) => moveSubSkillIntoReferences({ targetSkillsDir, refsDir, subName: sub, preserveSiblings }))
      .filter(Boolean);
    upsertHubIndexBlock(path.join(hubDir, 'SKILL.md'), {
      heading: 'Sub-Skills Consolidadas (`references/`)',
      refNames: activeRefs,
      note: HUB_GUARDRAIL_NOTES[hubName] ?? '',
    });
  }
}

/**
 * Copia os scripts determinísticos universais Node (`.mjs`/`.ps1`) e, quando `hasPython` for true,
 * os 2 analisadores AST Python (`check-architecture-boundaries.py` e `check-dead-code.py`) para `scripts/`.
 * Exemplo: copyTemplateScripts(targetDir, { force: true, hasPython: true });
 * @param {string} targetDir
 * @param {{ force?: boolean; hasPython?: boolean }} [options]
 */
export function copyTemplateScripts(targetDir, { force = false, hasPython = false } = {}) {
  const targetScriptsDir = path.join(targetDir, 'scripts');
  copyFlatFiles(path.join(HARNESS_ROOT, 'templates', 'scripts'), targetScriptsDir, { force });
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

function resolveAgentDirName(targetDir) {
  const legacyDir = path.join(targetDir, '.agent');
  try {
    return fs.existsSync(legacyDir) && fs.statSync(legacyDir).isDirectory() ? '.agent' : '.agents';
  } catch {
    return '.agents';
  }
}

function installDocsAndConfigs(targetDir, stack, { force = false, forceHooks = force } = {}) {
  const cfgDir = path.join(HARNESS_ROOT, 'templates', 'configs');
  copyFileIfAllowed(path.join(cfgDir, 'ast-grep', 'sgconfig.yml'), path.join(targetDir, 'sgconfig.yml'), force);
  copyDirRecursive(path.join(cfgDir, 'ast-grep', 'rules'), path.join(targetDir, 'rules'), { force });
  if (stack.language === 'typescript' || stack.language === 'javascript') {
    copyFileIfAllowed(path.join(cfgDir, 'knip.jsonc'), path.join(targetDir, 'knip.jsonc'), force);
    copyFileIfAllowed(path.join(cfgDir, '.dependency-cruiser.cjs'), path.join(targetDir, '.dependency-cruiser.cjs'), force);
  }
  copyFileIfAllowed(path.join(cfgDir, 'repomix.config.json'), path.join(targetDir, 'repomix.config.json'), force);
  copyFileIfAllowed(path.join(cfgDir, 'finops-pricing.json'), path.join(targetDir, 'configs', 'finops-pricing.json'), forceHooks);
  const agentDir = path.join(targetDir, resolveAgentDirName(targetDir));
  copyFileIfAllowed(path.join(cfgDir, 'mcp-servers.template.json'), path.join(agentDir, 'mcp-servers.template.json'), force);
  writeHookConfigFile(path.join(HARNESS_ROOT, 'templates', 'hooks.template.json'), path.join(agentDir, 'hooks.json'), { force: forceHooks });
  copyDirRecursive(path.join(HARNESS_ROOT, 'templates', 'github'), path.join(targetDir, '.github'), { force });

  const docsTplDir = path.join(HARNESS_ROOT, 'templates', 'docs');
  for (const [tpl, dest] of [['PRD.template.md', 'PRD.md'], ['ARCHITECTURE.template.md', 'ARCHITECTURE.md'], ['DIRETRIZES_DOMINIO.template.md', 'DIRETRIZES_DOMINIO.md'], ['FINOPS_HISTORY.template.md', 'FINOPS_HISTORY.md']]) {
    const destDoc = path.join(targetDir, 'docs', dest);
    if (!fs.existsSync(destDoc) || force) {
      fs.mkdirSync(path.dirname(destDoc), { recursive: true });
      fs.writeFileSync(destDoc, renderTemplate(fs.readFileSync(path.join(docsTplDir, tpl), 'utf8'), stack), 'utf8');
    }
  }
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

/**
 * Instala Git hook `.git/hooks/pre-commit` compatível com worktrees (motor único Node.js, GF-05).
 * No `--upgrade` (sem `--force`), preserva hooks customizados que não pertençam ao Aegis (GF-02).
 * Exemplo: installGitPreCommitHook(targetDir, { force: false, upgrade: true });
 * @param {string} targetDir
 * @param {{ force?: boolean; upgrade?: boolean }} [options]
 */
export function installGitPreCommitHook(targetDir, { force = false, upgrade = false } = {}) {
  const hooksDir = resolveGitHooksDir(targetDir);
  if (!hooksDir) return;
  fs.mkdirSync(hooksDir, { recursive: true });
  const hookPath = path.join(hooksDir, 'pre-commit');
  if (fs.existsSync(hookPath) && !force) {
    if (!upgrade) return;
    const existing = fs.readFileSync(hookPath, 'utf8');
    if (!existing.includes('aegis-hook-guard')) return;
  }
  const script = [
    '#!/usr/bin/env sh',
    '# Aegis Harness — Trava física universal de pré-commit (Node.js | GF-05 safe)',
    'if command -v node >/dev/null 2>&1 && [ -f "scripts/aegis-hook-guard.mjs" ]; then',
    '  exec node scripts/aegis-hook-guard.mjs --pre-commit',
    'else',
    '  echo "Aegis Pre-Commit: instale Node.js (>=20) e garanta scripts/aegis-hook-guard.mjs." >&2',
    '  exit 1',
    'fi',
    '',
  ].join('\n');
  fs.writeFileSync(hookPath, script, { encoding: 'utf8', mode: 0o755 });
}

/**
 * Instala Git hook `.git/hooks/post-commit` para registro FinOps determinístico por delta (GF-01/GF-07).
 * No `--upgrade` (sem `--force`), preserva hooks customizados que não pertençam ao Aegis.
 * @param {string} targetDir
 * @param {{ force?: boolean; upgrade?: boolean }} [options]
 */
export function installGitPostCommitHook(targetDir, { force = false, upgrade = false } = {}) {
  const hooksDir = resolveGitHooksDir(targetDir);
  if (!hooksDir) return;
  fs.mkdirSync(hooksDir, { recursive: true });
  const hookPath = path.join(hooksDir, 'post-commit');
  if (fs.existsSync(hookPath) && !force) {
    if (!upgrade) return;
    const existing = fs.readFileSync(hookPath, 'utf8');
    if (!existing.includes('compare-roi.mjs')) return;
  }
  const script = [
    '#!/bin/sh',
    '# Aegis Harness — Registro FinOps determinístico pós-commit (delta por watermark)',
    'if [ "${AEGIS_POST_COMMIT_ACTIVE:-0}" = "1" ]; then',
    '  exit 0',
    'fi',
    'if command -v node >/dev/null 2>&1; then',
    '  if [ -f "scripts/compare-roi.mjs" ]; then',
    '    node scripts/compare-roi.mjs --post-commit --amend --no-auto-sync || true',
    '  elif [ -f "templates/scripts/compare-roi.mjs" ]; then',
    '    node templates/scripts/compare-roi.mjs --post-commit --amend --no-auto-sync || true',
    '  fi',
    'fi',
    'exit 0',
    '',
  ].join('\n');
  fs.writeFileSync(hookPath, script, { encoding: 'utf8', mode: 0o755 });
}

function runGitSafe(targetDir, args, extra = {}) {
  try {
    const stdout = execFileSync('git', args, {
      cwd: targetDir,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      ...extra,
    });
    return { ok: true, stdout: stdout ?? '', error: '' };
  } catch (err) {
    const stderr = typeof err?.stderr === 'string' ? err.stderr.trim() : '';
    return { ok: false, stdout: '', error: stderr || String(err?.message ?? err) };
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
    if (entry.length < 4) continue;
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
  const CHUNK_SIZE = 50;
  for (let i = 0; i < paths.length; i += CHUNK_SIZE) {
    const chunk = paths.slice(i, i + CHUNK_SIZE);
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

function finalizeBootstrapGitState({ targetDir, opts, gitState }) {
  const hookOpts = { force: opts.force, upgrade: opts.upgrade };
  if (!opts.commit) {
    installGitPreCommitHook(targetDir, hookOpts);
    installGitPostCommitHook(targetDir, hookOpts);
    cliPrint('💡 [Próximo Passo] Revise `git status` e faça um commit isolado do Aegis antes da primeira feature (ou use `--commit` em árvores limpas).');
    return;
  }
  if (!gitState.isRepoRoot) {
    installGitPreCommitHook(targetDir, hookOpts);
    installGitPostCommitHook(targetDir, hookOpts);
    cliPrint('⚠️  [Aegis --commit] Pasta alvo não é raiz de um repositório Git — commit ignorado.');
    return;
  }
  if (!gitState.wasClean) {
    installGitPreCommitHook(targetDir, hookOpts);
    installGitPostCommitHook(targetDir, hookOpts);
    cliPrint('⚠️  [Aegis --commit] Árvore Git já possuía alterações prévias — commit automático recusado para preservar seu trabalho.');
    return;
  }
  const mode = opts.upgrade ? 'upgrade' : 'install';
  if (!gitState.hadPreCommitHook) {
    commitBootstrapChanges({ targetDir, mode });
    installGitPreCommitHook(targetDir, hookOpts);
    installGitPostCommitHook(targetDir, hookOpts);
    return;
  }
  installGitPreCommitHook(targetDir, hookOpts);
  commitBootstrapChanges({ targetDir, mode });
  installGitPostCommitHook(targetDir, hookOpts);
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

function migrateLegacyPythonGateCommand(command) {
  let updated = String(command ?? '');
  for (const [pattern, replacement] of LEGACY_PY_GATE_MIGRATIONS) {
    updated = updated.replace(pattern, replacement);
  }
  return updated;
}

function backfillMissingGatesOnUpgrade(cfgPath, stack) {
  try {
    const existing = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!existing || typeof existing !== 'object') return;
    if (!Array.isArray(existing.gates) || existing.gates.length === 0) {
      fs.writeFileSync(cfgPath, JSON.stringify({ ...existing, gates: stack.gates }, null, 2), 'utf8');
      return;
    }
    let changed = false;
    const migratedGates = existing.gates.map((gate) => {
      if (!gate || typeof gate.command !== 'string') return gate;
      const nextCmd = migrateLegacyPythonGateCommand(gate.command);
      if (nextCmd !== gate.command) changed = true;
      return { ...gate, command: nextCmd };
    });
    if (changed) {
      fs.writeFileSync(cfgPath, JSON.stringify({ ...existing, gates: migratedGates }, null, 2), 'utf8');
    }
  } catch {
    // Preserva arquivo customizado caso não seja JSON estrito
  }
}

async function writeHarnessAndConstitution(targetDir, stack, { force = false, upgrade = false, interactive = false, agentHost = 'all', diffs = [] } = {}) {
  const cfgPath = path.join(targetDir, 'harness.config.json');
  if (!fs.existsSync(cfgPath) || force) {
    const configObj = {
      harness: 'aegis-harness',
      version: '2.0.0',
      agentHost,
      language: stack.language,
      stackSummary: stack.stackSummary,
      testDomains: stack.testDomains,
      blastRadius: { securityPatterns: [] },
      gates: stack.gates,
    };
    fs.writeFileSync(cfgPath, JSON.stringify(configObj, null, 2), 'utf8');
  } else if (upgrade) {
    backfillMissingGatesOnUpgrade(cfgPath, stack);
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

function syncBootstrapSkills({ manifest, targetSkillsDir, opts, globalSkillNames }) {
  if (opts.skipSkills) return;
  for (const upstream of manifest.upstreams ?? []) {
    syncUpstreamSkills(upstream, targetSkillsDir, { ...opts, globalSkillNames });
  }
  if (!opts.allSkills) consolidateSkillHubs(targetSkillsDir);
}

function capturePreUpgradeThreatState(opts) {
  if (!opts.upgrade) return false;
  const prev = verifyThreatSurfaceAndVaccines(opts.target);
  return !prev.skipped && prev.ok;
}

function resyncThreatHashIfClean(targetDir, wasCleanBeforeUpgrade) {
  if (wasCleanBeforeUpgrade) verifyThreatSurfaceAndVaccines(targetDir, { sync: true });
}

async function runBootstrapCli() {
  const opts = parseCliOptions(process.argv);
  const gitState = inspectGitBootstrapState(opts.target);
  const forceMotor = opts.force || opts.upgrade;
  const agentHost = detectAgentHost(opts.target, opts.agent);
  const stack = detectProjectStack(opts.target, { strictTools: Boolean(opts.strictTools) });
  const manifest = JSON.parse(fs.readFileSync(path.join(HARNESS_ROOT, 'sources.manifest.json'), 'utf8'));
  const globalSkillNames = collectInstalledGlobalSkillNames();
  const targetSkillsDir = path.join(opts.target, resolveAgentDirName(opts.target), 'skills');
  fs.mkdirSync(targetSkillsDir, { recursive: true });

  syncBootstrapSkills({ manifest, targetSkillsDir, opts, globalSkillNames });

  const colliding = fs.readdirSync(targetSkillsDir).filter((name) => globalSkillNames.has(name));
  if (colliding.length > 0 && !opts.skipGlobalDuplicates) {
    cliPrint(`ℹ️  [Context Budget] Skills presentes também em ~/.gemini/config: ${colliding.join(', ')} (use --skip-global-duplicates em dev local se desejar).`);
  }

  const upgradeDiffs = [];
  const wasThreatClean = capturePreUpgradeThreatState(opts);
  copyTemplateScripts(opts.target, { force: forceMotor, hasPython: Boolean(stack.hasPython) });
  installDocsAndConfigs(opts.target, stack, { force: opts.force, forceHooks: forceMotor });
  await installModularRules(opts.target, { force: opts.force, upgrade: opts.upgrade, interactive: opts.interactive, diffs: upgradeDiffs });
  await writeHarnessAndConstitution(opts.target, stack, { force: opts.force, upgrade: opts.upgrade, interactive: opts.interactive, agentHost, diffs: upgradeDiffs });
  installHostBridges({ opts, stack, agentHost, forceMotor });
  resyncThreatHashIfClean(opts.target, wasThreatClean);
  setupRecommendedMcps({ harnessRoot: HARNESS_ROOT, targetDir: opts.target, agentHost, setupMcp: opts.setupMcp, mcpGlobalPath: opts.mcpGlobalPath, print: cliPrint });
  finalizeBootstrapGitState({ targetDir: opts.target, opts, gitState });
  reportUpgradeDiffs(opts.target, upgradeDiffs);
  cliPrint(`🎉 [Aegis Harness v${HARNESS_DISPLAY_VERSION} | host=${agentHost} | stack=${stack.language}] ${opts.upgrade ? 'Upgrade do motor concluído' : 'Instalação concluída'} em ${opts.target}!`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  await runBootstrapCli();
}
