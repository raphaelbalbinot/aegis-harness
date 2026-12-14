import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  readHeadShaOrUnborn,
  readJsonSafe,
  resolveGitDir,
  resolveRepoRoot,
  resolveScriptRepoRoot,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';
import {
  POLYGLOT_IGNORED_DIRS,
  POLYGLOT_SCAN_EXTENSIONS,
  extractPolyglotSymbols,
  formatPolyglotTestCommand,
  indexPolyglotDependencies,
  isPolyglotTestFile,
} from './blast-radius-polyglot.mjs';
import {
  classifyRepoFile,
  discoverWorkspaceDirs,
  loadTsConfigAliases,
  readJsoncSafe,
  resolveJsTsImportPath,
} from './aegis-project-topology.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BYTES_PER_KB = 1024;
const MAX_SOURCE_FILE_BYTES = BYTES_PER_KB * BYTES_PER_KB;
const GIT_LIST_MAX_BUFFER = 64 * BYTES_PER_KB * BYTES_PER_KB;
const HIGH_RISK_CONSUMER_THRESHOLD = 5;
const MAX_XS_EXPRESS_PROD_FILES = 3;
const MIN_SEARCH_TOKEN_LENGTH = 6;
const MAX_SAMPLE_FILES = 10;

const GRAPH_ROOT_MAP = new WeakMap();
const GRAPH_HEAD_INDEX_MAP = new WeakMap();
const BLAST_CONFIG_CACHE = new Map();
const WINDOWS_DRIVE_PREFIX_REGEX = /^[A-Za-z]:/;
const UNSAFE_CONTROL_CHARS_REGEX = /[\0\r\n]/;
const NTFS_TRAILING_DOT_OR_SPACE_REGEX = /[.\s]$/;

/**
 * Resolve deterministicamente a raiz do projeto mesmo quando o script reside em `templates/scripts/`, `.agents/scripts/` ou `.agent/scripts/` (GF-02).
 * Exemplo: const root = resolveDefaultRootDir();
 *
 * @param {string} [scriptDir]
 * @returns {string}
 */
export function resolveDefaultRootDir(scriptDir = __dirname) {
  return resolveScriptRepoRoot(scriptDir);
}

function resolveActiveRoot(explicitRootDir = undefined) {
  if (explicitRootDir) return path.resolve(explicitRootDir);
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, '.git'))) return resolveRepoRoot(cwd);
  return resolveDefaultRootDir();
}

const PERSISTENCE_LAYER_TOKENS = ['db/', 'database/', 'migrations/', 'storage/', 'repositories/', 'prisma/', 'firestore', 'firebase/'];

const LAYER_RULES = [
  { test: (/** @type {string} */ n) => n.includes('export/') || n.includes('publish/'), id: 'PUBLICATION', label: 'Exportação & Publicação de Artefatos' },
  { test: (/** @type {string} */ n) => n.includes('app/api/') || n.includes('routes/') || n.includes('controllers/'), id: 'CORE', label: 'Core Handlers & Rotas de API' },
  { test: (/** @type {string} */ n) => n.includes('components/') || n.includes('pages/') || n.includes('app/'), id: 'CLIENTS', label: 'Borda & Componentes de Interface' },
  { test: (/** @type {string} */ n) => n.includes('ai/') || n.includes('prompts/') || n.includes('services/'), id: 'SERVICES', label: 'Motores de Domínio, Serviços & IA' },
  { test: (/** @type {string} */ n) => PERSISTENCE_LAYER_TOKENS.some((tok) => n.includes(tok)), id: 'PERSISTENCE', label: 'Persistência & Resiliência de Estado' },
];

const GOVERNANCE_AXIS_RULES = [
  {
    id: 'B_SECURITY_HARDENING',
    label: 'Eixo B — Segurança & Hardening / CWE',
    regex: /(?:^|\/|[._-])(?:oidc|auth|sanitize|prompt-shield|security|permissions|rbac|jwt|oauth)(?:[._-]|\/|$)|(?:^|\/)(?:firestore|storage)\.rules$/i,
  },
  {
    id: 'A_INFRA_SERVERLESS',
    label: 'Eixo A — Infraestrutura & Runtime',
    regex: /(?:Dockerfile|docker-compose|cloudbuild|terraform|k8s\/|infra\/|workers?\/|queues?\/|\.github\/workflows\/)/i,
  },
  {
    id: 'C_AI_AND_DOMAIN',
    label: 'Eixo C — Lógica de Domínio & Motores de IA',
    regex: /(?:^|\/)(?:ai|prompts|llm|agents?|domain|services|pkg|internal|crates)\//i,
  },
  {
    id: 'E_PERSISTENCE_STATE',
    label: 'Eixo E — Persistência & Estado',
    regex: /(?:^|\/)(?:db|database|migrations|schemas?|storage|repositories|prisma)\/|firestore|firebase\//i,
  },
];

const FALLBACK_CACHE_SEGMENT_REGEX = /(?:^|\/)fallback-cache(?:\/|$)/i;

const GOVERNANCE_SURFACE_REGEX =
  /^(?:harness\.config\.json|AGENTS\.md|CLAUDE\.md|\.github\/workflows\/.*|\.agents?\/hooks\.json|\.claude\/settings\.json|\.mcp\.json|\.agents?\/scripts\/.*|\.opencode\/plugins\/.*|\.husky\/.*|\.githooks\/.*|scripts\/aegis-.*)$/i;

const AEGIS_SOURCE_REPO_SURFACE_REGEX = /^(?:bin\/(?:init-harness|mcp-setup)\.mjs|bin\/lib\/.+|templates\/scripts\/.+)$/i;

const DEFAULT_SECURITY_SURFACE_REGEX =
  /(?:^|\/)(?:api|routes|routers|endpoints|handlers|webhooks?|auth|oidc|security|storage|ai|prompts|workers?|cmd\/api|internal\/auth|app\/Http\/Controllers)(?:\/|$)|(?:^|\/|[._-])(?:auth|oidc|security|webhook|prompt-shield|sanitize|jwt|oauth|rbac)(?:[._-]|\/|$)|(?:^|\/)(?:main\.py|schemas\.py|firestore\.rules|storage\.rules)$/i;

const DOC_OR_CHORE_FILE_REGEX = /^(?:docs\/.+|\.agents?\/rules\/.+|README[^/]*\.md|CHANGELOG\.md|LICENSE(?:\.[^/]+)?|\.gitignore|\.editorconfig|\.prettierrc(?:\.[^/]+)?|\.prettierignore|.*\.md)$/i;

const WEB_FILE_REGEX = /\.(?:tsx|jsx|css|scss|html|vue|svelte)$/i;
const STRUCTURAL_MANIFEST_REGEX = /(?:^|\/)(?:package\.json|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|Dockerfile(?:\.[^/]+)?|docker-compose[^/]*\.ya?ml|schema[^/]*\.prisma)$/i;
const RESERVED_ISSUE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const JS_TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

export const WEB_FRONTEND_SKILLS = [
  'hallmark',
  'modern-web-guidance',
  'frontend-ui-engineering',
  'accessibility-engineering',
  'performance-optimization',
  'core-web-vitals',
  'seo',
  'web-quality-audit',
  'browser-testing-with-devtools',
  'ux-engineering',
];

function compileSafeRegex(pattern) {
  try {
    return new RegExp(pattern, 'i');
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'invalid_security_regex', pattern, error: String(err) })}\n`);
    }
    return null;
  }
}

function loadHarnessBlastConfig(repoRoot = resolveActiveRoot()) {
  const cfgPath = path.join(repoRoot, 'harness.config.json');
  if (!fs.existsSync(cfgPath)) return { securityRegexes: [] };
  try {
    const { mtimeMs } = fs.statSync(cfgPath);
    const cached = BLAST_CONFIG_CACHE.get(cfgPath);
    if (cached && cached.mtimeMs === mtimeMs) return cached.value;
    const parsed = readJsonSafe(cfgPath, {});
    const rawPatterns = Array.isArray(parsed?.blastRadius?.securityPatterns) ? parsed.blastRadius.securityPatterns : [];
    const securityRegexes = rawPatterns.map(compileSafeRegex).filter(Boolean);
    const value = { securityRegexes };
    BLAST_CONFIG_CACHE.set(cfgPath, { mtimeMs, value });
    return value;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'blast_config_skip', cfgPath, error: String(err) })}\n`);
    }
    return { securityRegexes: [] };
  }
}

function normalizeRepoRelativePath(filePath) {
  return String(filePath ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

function isAegisSourceRepository(repoRoot) {
  if (!repoRoot) return false;
  return (
    fs.existsSync(path.join(repoRoot, 'sources.manifest.json')) &&
    fs.existsSync(path.join(repoRoot, 'templates', 'AGENTS.template.md'))
  );
}

/**
 * Verifica se um caminho pertence à superfície de segurança sem falso positivo para `author` ou `fallback-cache` (GF-02, GF-03, BDD-10).
 * Exemplo: const sec = isSecuritySurfaceFile('src/auth/guard.ts');
 * @param {string} filePath
 * @param {string} [repoRoot]
 * @returns {boolean}
 */
export function isSecuritySurfaceFile(filePath, repoRoot = resolveActiveRoot()) {
  const norm = normalizeRepoRelativePath(filePath);
  if (!norm || FALLBACK_CACHE_SEGMENT_REGEX.test(norm)) return false;
  if (classifyRepoFile(norm).isTest || isPolyglotTestFile(norm).isTest || norm.startsWith('tests/')) return false;
  if (GOVERNANCE_SURFACE_REGEX.test(norm)) return true;
  if (AEGIS_SOURCE_REPO_SURFACE_REGEX.test(norm) && isAegisSourceRepository(repoRoot)) return true;
  if (DEFAULT_SECURITY_SURFACE_REGEX.test(norm)) return true;
  const { securityRegexes } = loadHarnessBlastConfig(repoRoot);
  return securityRegexes.some((/** @type {RegExp} */ re) => re.test(norm));
}

/**
 * Verifica se um caminho pertence exclusivamente à superfície documental/chore não-segurança (BDD-05).
 * Exemplo: const isDoc = isDocOrChoreFile('docs/PRD.md');
 * @param {string} filePath
 * @param {string} [repoRoot]
 * @returns {boolean}
 */
export function isDocOrChoreFile(filePath, repoRoot = resolveActiveRoot()) {
  const norm = normalizeRepoRelativePath(filePath);
  if (!norm || isSecuritySurfaceFile(norm, repoRoot)) return false;
  return DOC_OR_CHORE_FILE_REGEX.test(norm);
}

/**
 * Calcula o piso mínimo garantido de skills recomendadas com base nos arquivos avaliados (BDD-06, BDD-06b).
 * Exemplo: const skills = computeRecommendedSkills(reports);
 * @param {Array<Record<string, any>>} validReports
 * @returns {string[]}
 */
export function computeRecommendedSkills(validReports) {
  const skills = new Set();
  const hasCode = validReports.some((r) => Boolean(r.securitySurfaceTouched) || !DOC_OR_CHORE_FILE_REGEX.test(normalizeRepoRelativePath(r.target)));
  if (hasCode) {
    skills.add('test-driven-development');
    skills.add('code-review-and-quality');
  }
  if (validReports.some((r) => Boolean(r.securitySurfaceTouched))) {
    skills.add('mantis-advise');
  }
  if (validReports.some((r) => WEB_FILE_REGEX.test(String(r.target ?? '')))) {
    for (const webSkill of WEB_FRONTEND_SKILLS) skills.add(webSkill);
  }
  if (validReports.some((r) => r.ceremonyTier === 'FULL_EGM_DAG')) {
    skills.add('egm-goldfish-review');
    skills.add('clean-code-audit');
  }
  return Array.from(skills);
}

/**
 * Registra atomicamente o resultado determinístico do Blast Radius em `<gitDir>/aegis-gate-stamp.json` preservando `headSha` (GF-01, GF-06).
 * Exemplo: recordBlastRadiusStamp(process.cwd(), { ceremonyTier: 'XS_EXPRESS', planGoldfishRequired: false });
 * @param {string} repoRoot
 * @param {Record<string, any>} evaluation
 */
export function recordBlastRadiusStamp(repoRoot, evaluation) {
  if (!fs.existsSync(path.join(repoRoot, '.git'))) return;
  let gitDir = '';
  try {
    gitDir = resolveGitDir(repoRoot);
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'blast_stamp_gitdir_skip', repoRoot, error: String(err) })}\n`);
    }
    return;
  }
  const stampPath = path.join(gitDir, 'aegis-gate-stamp.json');
  const headSha = readHeadShaOrUnborn(repoRoot);
  const current = readJsonSafe(stampPath, {});
  const keepCurrent = current && typeof current === 'object' && (!current.headSha || current.headSha === headSha);
  const updated = {
    ...(keepCurrent ? current : {}),
    headSha,
    blastRadiusEvaluation: { ...evaluation, evaluatedAt: Date.now() },
  };
  writeJsonAtomic(stampPath, updated);
}

function resolveRelatedDocsForTarget(foundNorm, isTest, repoRoot) {
  const securitySurfaceTouched = !isTest && isSecuritySurfaceFile(foundNorm, repoRoot);
  return {
    securitySurfaceTouched,
    relatedDocs: securitySurfaceTouched ? ['workspace/kb/THREAT_MODEL.md'] : [],
  };
}

const SCAN_EXTENSIONS = POLYGLOT_SCAN_EXTENSIONS;
const RESOLVE_EXTENSIONS = [
  '', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.md', '.php',
  '/index.ts', '/index.tsx', '/index.js', '/index.mjs', '/index.cjs', '/index.php',
];
const TARGET_SEARCH_PREFIXES = [
  '', 'src/', 'lib/', 'bin/', 'app/', 'pkg/', 'cmd/', 'internal/',
  'templates/', 'frontend/', 'frontend/src/', 'backend/', 'backend/src/', 'scripts/',
];
const IGNORED_DIRS = POLYGLOT_IGNORED_DIRS;

const IMPORT_EXPORT_REGEX = /(?:import\s+(?:[\s\S]*?from\s+)?|export\s+(?:[\s\S]*?from\s+)|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
const NAMED_IMPORT_REGEX = /import\s+(?:type\s+)?\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]/g;
const REEXPORT_FROM_REGEX = /export\s+(?:type\s+)?(\*|\{[\s\S]*?\})\s*from\s*['"]([^'"]+)['"]/g;
const LATE_EXPORT_BLOCK_REGEX = /export\s+(?:type\s+)?\{([^}]+)\}(?!\s*from)/g;
const DIRECT_EXPORT_LINE_REGEX = /^\s*export\s+(?:default\s+)?(?:async\s+)?(function|const|let|interface|type|class|enum)\s+([A-Za-z0-9_$]+)/;

function detectLayer(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  const matched = LAYER_RULES.find((rule) => rule.test(norm));
  return matched ? { id: matched.id, label: matched.label } : { id: 'UTILS', label: 'Utilitários & Tipagens' };
}

function detectGovernanceAxis(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  const matched = GOVERNANCE_AXIS_RULES.find((rule) => rule.regex.test(norm));
  if (matched) return { id: matched.id, label: matched.label };
  if (norm.startsWith('backend/') || norm.startsWith('scripts/')) {
    return { id: 'C_AI_AND_DOMAIN', label: 'Eixo C — Lógica de Domínio & Motores de IA' };
  }
  return { id: 'D_UI_AND_EDITOR', label: 'Eixo D — Interface & Experiência do Usuário' };
}

function isEligibleSourceFile(fullPath) {
  try {
    const stat = fs.lstatSync(fullPath);
    return !stat.isSymbolicLink() && stat.isFile() && stat.size <= MAX_SOURCE_FILE_BYTES;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'stat_skip', fullPath, error: String(err) })}\n`);
    }
    return false;
  }
}

function listSourceFilesViaGit(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      maxBuffer: GIT_LIST_MAX_BUFFER,
    });
    if (!out) return [];
    const results = [];
    for (const rel of out.split('\0')) {
      if (!rel) continue;
      const norm = rel.replace(/\\/g, '/');
      if (norm.split('/').some((seg) => IGNORED_DIRS.has(seg))) continue;
      if (!SCAN_EXTENSIONS.includes(path.extname(norm).toLowerCase())) continue;
      const fullPath = path.join(dir, norm);
      if (isEligibleSourceFile(fullPath)) results.push(fullPath);
    }
    return results;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'git_ls_fallback', dir, error: String(err) })}\n`);
    }
    return null;
  }
}

function walkDirectorySourceFiles(dir) {
  /** @type {string[]} */
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDirectorySourceFiles(fullPath));
    } else if (entry.isFile() && SCAN_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()) && isEligibleSourceFile(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

function getAllSourceFiles(dir) {
  return listSourceFilesViaGit(dir) ?? walkDirectorySourceFiles(dir);
}

function buildBlastWorkspaceMap(activeRootDir) {
  const wsMap = new Map();
  for (const relDir of discoverWorkspaceDirs(activeRootDir, { includeContainers: true })) {
    const pkg = readJsoncSafe(path.join(activeRootDir, relDir, 'package.json'), null);
    if (typeof pkg?.name === 'string' && pkg.name.trim()) {
      wsMap.set(pkg.name.trim(), relDir);
    }
  }
  return wsMap;
}

function resolveFallbackScopedSubdir(importStr, activeRootDir, knownFiles) {
  const scopedMatch = importStr.match(/^@[^/]+\/([^/]+)(?:\/(.+))?$/);
  if (!scopedMatch) return null;
  const subPath = scopedMatch[2] ?? 'index';
  const candidate = path.join(activeRootDir, scopedMatch[1], 'src', subPath);
  for (const ext of RESOLVE_EXTENSIONS) {
    const full = path.resolve(candidate + ext);
    if (knownFiles.has(full) || (fs.existsSync(full) && fs.statSync(full).isFile())) return full;
  }
  return null;
}

function resolveImportPath(importStr, sourceFilePath, resolveCtx) {
  if (!importStr || importStr.startsWith('node:')) return null;
  const resolved = resolveJsTsImportPath(sourceFilePath, importStr, resolveCtx);
  if (resolved) return resolved;
  if (importStr.startsWith('@')) return resolveFallbackScopedSubdir(importStr, resolveCtx.repoRoot, resolveCtx.knownFiles);
  return null;
}

function computeLineNumberAtOffset(content, charIndex) {
  return content.slice(0, charIndex).split(/\r?\n/).length;
}

function parseCanonicalSymbolName(rawSpecifier) {
  const cleaned = rawSpecifier.trim().replace(/^type\s+/, '').trim();
  if (!cleaned) return '';
  return (cleaned.split(/\s+as\s+/)[0] ?? '').trim();
}

function parseExportedAliasName(rawSpecifier) {
  const cleaned = rawSpecifier.trim().replace(/^type\s+/, '').trim();
  if (!cleaned) return '';
  const parts = cleaned.split(/\s+as\s+/);
  return (parts[1] ?? parts[0] ?? '').trim();
}

function addLateExportSpecifiers(symbolMap, rawSpecifiers, blockLine) {
  for (const token of rawSpecifiers.split(',')) {
    const exportedName = parseExportedAliasName(token);
    if (exportedName && !symbolMap.has(exportedName)) {
      symbolMap.set(exportedName, { name: exportedName, kind: 'reexport', line: blockLine });
    }
  }
}

function extractJsExportedSymbols(content) {
  const symbolMap = new Map();
  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const match = lines[idx].match(DIRECT_EXPORT_LINE_REGEX);
    if (match && !symbolMap.has(match[2])) {
      symbolMap.set(match[2], { name: match[2], kind: match[1], line: idx + 1 });
    }
  }
  LATE_EXPORT_BLOCK_REGEX.lastIndex = 0;
  let blockMatch;
  while ((blockMatch = LATE_EXPORT_BLOCK_REGEX.exec(content)) !== null) {
    addLateExportSpecifiers(symbolMap, blockMatch[1], computeLineNumberAtOffset(content, blockMatch.index));
  }
  return Array.from(symbolMap.values());
}

function extractNodeSymbolsByExtension(normPath, content) {
  const ext = path.extname(normPath).toLowerCase();
  if (ext === '.md') return [];
  if (JS_TS_EXTENSIONS.has(ext)) return extractJsExportedSymbols(content);
  return extractPolyglotSymbols(normPath, content);
}

function recordNamedImportSpecifiers(recordSpec) {
  const { node, resolvedNorm, rawSpecifiers, importLine } = recordSpec;
  const existing = node.importedSymbolsBySource.get(resolvedNorm) ?? { symbols: new Set(), line: importLine };
  existing.line = Math.min(existing.line, importLine);
  for (const token of rawSpecifiers.split(',')) {
    const symName = parseCanonicalSymbolName(token);
    if (symName) existing.symbols.add(symName);
  }
  node.importedSymbolsBySource.set(resolvedNorm, existing);
}

function indexNodeNamedSymbolsAndReExports(node, fileMap, resolveCtx) {
  NAMED_IMPORT_REGEX.lastIndex = 0;
  let namedMatch;
  while ((namedMatch = NAMED_IMPORT_REGEX.exec(node.content)) !== null) {
    const resolved = resolveImportPath(namedMatch[2], node.absolute, resolveCtx);
    if (!resolved) continue;
    const resolvedNorm = path.relative(resolveCtx.repoRoot, resolved).replace(/\\/g, '/');
    if (!fileMap.has(resolvedNorm)) continue;
    const importLine = computeLineNumberAtOffset(node.content, namedMatch.index);
    recordNamedImportSpecifiers({ node, resolvedNorm, rawSpecifiers: namedMatch[1], importLine });
  }
  REEXPORT_FROM_REGEX.lastIndex = 0;
  let reExportMatch;
  while ((reExportMatch = REEXPORT_FROM_REGEX.exec(node.content)) !== null) {
    const resolved = resolveImportPath(reExportMatch[2], node.absolute, resolveCtx);
    if (!resolved) continue;
    const resolvedNorm = path.relative(resolveCtx.repoRoot, resolved).replace(/\\/g, '/');
    if (fileMap.has(resolvedNorm)) node.reExportTargets.add(resolvedNorm);
  }
}

function indexJsTsNodeImports(node, fileMap, resolveCtx) {
  if (!JS_TS_EXTENSIONS.has(path.extname(node.path).toLowerCase())) return;
  IMPORT_EXPORT_REGEX.lastIndex = 0;
  let match;
  while ((match = IMPORT_EXPORT_REGEX.exec(node.content)) !== null) {
    const resolved = resolveImportPath(match[1], node.absolute, resolveCtx);
    if (!resolved) continue;
    const resolvedNorm = path.relative(resolveCtx.repoRoot, resolved).replace(/\\/g, '/');
    if (fileMap.has(resolvedNorm) && resolvedNorm !== node.path) {
      node.imports.add(resolvedNorm);
      fileMap.get(resolvedNorm).importedBy.add(node.path);
    }
  }
  indexNodeNamedSymbolsAndReExports(node, fileMap, resolveCtx);
}

function collectReachableReExportTargets(barrelPath, fileMap) {
  const visited = new Set([barrelPath]);
  const queue = Array.from(fileMap.get(barrelPath)?.reExportTargets ?? []);
  const targets = [];
  while (queue.length > 0) {
    const nextPath = queue.shift();
    if (!nextPath || visited.has(nextPath) || !fileMap.has(nextPath)) continue;
    visited.add(nextPath);
    targets.push(nextPath);
    for (const nested of fileMap.get(nextPath).reExportTargets) {
      if (!visited.has(nested)) queue.push(nested);
    }
  }
  return targets;
}

function attachConsumerAcrossBarrel(linkSpec) {
  const { consumerNorm, barrelNode, targetNorm, targetNode, fileMap } = linkSpec;
  const consumerNode = fileMap.get(consumerNorm);
  if (!consumerNode || consumerNorm === targetNorm) return;
  const viaBarrel = consumerNode.importedSymbolsBySource.get(barrelNode.path);
  if (viaBarrel && barrelNode.reExportTargets.size > 1 && targetNode.exportedSymbols.length > 0) {
    const matched = targetNode.exportedSymbols.map((/** @type {{ name: string }} */ s) => s.name).filter((n) => viaBarrel.symbols.has(n));
    if (matched.length === 0) return;
    targetNode.importedBy.add(consumerNorm);
    consumerNode.imports.add(targetNorm);
    consumerNode.importedSymbolsBySource.set(targetNorm, { symbols: new Set(matched), line: viaBarrel.line });
    return;
  }
  targetNode.importedBy.add(consumerNorm);
  if (viaBarrel && !consumerNode.importedSymbolsBySource.has(targetNorm)) {
    consumerNode.importedSymbolsBySource.set(targetNorm, viaBarrel);
  }
}

function propagateSingleBarrelNode(barrelNode, fileMap) {
  const reachableTargets = collectReachableReExportTargets(barrelNode.path, fileMap);
  const consumers = Array.from(barrelNode.importedBy);
  for (const targetNorm of reachableTargets) {
    const targetNode = fileMap.get(targetNorm);
    if (!targetNode) continue;
    for (const consumerNorm of consumers) {
      attachConsumerAcrossBarrel({ consumerNorm, barrelNode, targetNorm, targetNode, fileMap });
    }
  }
}

function propagateBarrelReExports(fileMap) {
  for (const barrelNode of fileMap.values()) {
    if (barrelNode.reExportTargets.size > 0) {
      propagateSingleBarrelNode(barrelNode, fileMap);
    }
  }
}

function buildInspectionSearchTokens(normPath) {
  const segments = normPath.split('/');
  const tokens = new Set([normPath]);
  if (segments.length >= 2) tokens.add(segments.slice(1).join('/'));
  if (segments.length >= 3) tokens.add(segments.slice(-3).join('/'));
  const baseName = segments[segments.length - 1] ?? '';
  if (segments.length >= 2 && !['page.tsx', 'route.ts', 'layout.tsx', 'index.ts'].includes(baseName)) {
    tokens.add(segments.slice(-2).join('/'));
  }
  return Array.from(tokens).filter((t) => t.length >= MIN_SEARCH_TOKEN_LENGTH);
}

function attachInspectingTestsToNode(targetNode, tokens, testNodes) {
  for (const testNode of testNodes) {
    if (tokens.some((tok) => testNode.content.includes(tok))) {
      targetNode.importedBy.add(testNode.path);
    }
  }
}

function indexSourceInspectingTests(fileMap) {
  const testNodes = Array.from(fileMap.values()).filter(
    (n) => n.isTest && (n.content.includes('readFileSync') || n.content.includes('readRepoFile')),
  );
  if (testNodes.length === 0) return;
  for (const [targetNorm, targetNode] of fileMap.entries()) {
    if (!targetNode.isTest) {
      attachInspectingTestsToNode(targetNode, buildInspectionSearchTokens(targetNorm), testNodes);
    }
  }
}

function readBoundedUtf8(filePath) {
  if (!isEligibleSourceFile(filePath)) return '';
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'read_node_skip', filePath, error: String(err) })}\n`);
    }
    return '';
  }
}

function resolveNodeTestClassification(norm) {
  const polyFlags = isPolyglotTestFile(norm);
  const topoFlags = classifyRepoFile(norm);
  const isE2E = polyFlags.isE2E || topoFlags.isE2E;
  const isTest = polyFlags.isTest || topoFlags.isTest;
  const isVitest = polyFlags.isUnitTest || (topoFlags.isTest && !topoFlags.isE2E);
  return { isVitest, isE2E, isTest };
}

function createGraphNode(file, activeRootDir) {
  const norm = path.relative(activeRootDir, file).replace(/\\/g, '/');
  const content = readBoundedUtf8(file);
  const testFlags = resolveNodeTestClassification(norm);
  return {
    path: norm,
    absolute: file,
    content,
    imports: new Set(),
    importedBy: new Set(),
    reExportTargets: new Set(),
    exportedSymbols: extractNodeSymbolsByExtension(norm, content),
    importedSymbolsBySource: new Map(),
    isVitest: testFlags.isVitest,
    isE2E: testFlags.isE2E,
    isTest: testFlags.isTest,
  };
}

/**
 * Constrói e retorna o mapa completo do grafo de dependências políglota nas 10 stacks do repositório.
 * Exemplo: const fileMap = buildGraph(process.cwd());
 * @param {string} [explicitRootDir]
 */
export function buildGraph(explicitRootDir = undefined) {
  const activeRootDir = resolveActiveRoot(explicitRootDir);
  const sourceFiles = getAllSourceFiles(activeRootDir);
  const fileMap = new Map();
  GRAPH_ROOT_MAP.set(fileMap, activeRootDir);
  for (const file of sourceFiles) {
    const node = createGraphNode(file, activeRootDir);
    fileMap.set(node.path, node);
  }
  const resolveCtx = {
    repoRoot: activeRootDir,
    knownFiles: new Set(sourceFiles.map((f) => path.resolve(f))),
    tsAliases: loadTsConfigAliases(activeRootDir),
    workspaceMap: buildBlastWorkspaceMap(activeRootDir),
  };
  for (const node of fileMap.values()) {
    indexJsTsNodeImports(node, fileMap, resolveCtx);
  }
  indexPolyglotDependencies(fileMap, activeRootDir);
  propagateBarrelReExports(fileMap);
  indexSourceInspectingTests(fileMap);
  return fileMap;
}

function resolveTargetNormPath(rawTargetPath, fileMap) {
  const cleanTarget = normalizeRepoRelativePath(rawTargetPath);
  if (fileMap.has(cleanTarget)) return cleanTarget;
  const candidates = TARGET_SEARCH_PREFIXES.flatMap((prefix) =>
    SCAN_EXTENSIONS.concat(['']).map((ext) => `${prefix}${cleanTarget}${ext}`),
  );
  return candidates.find((candidate) => fileMap.has(candidate)) ?? null;
}

function splitDirectDependents(targetNode, fileMap) {
  const directConsumers = [];
  const directVitest = [];
  const directE2E = [];
  for (const dep of targetNode.importedBy) {
    if (dep === targetNode.path) continue;
    const depNode = fileMap.get(dep);
    if (!depNode) continue;
    if (depNode.isVitest) directVitest.push(dep);
    if (depNode.isE2E) directE2E.push(dep);
    if (!depNode.isVitest && !depNode.isE2E) directConsumers.push(dep);
  }
  return { directConsumers, directVitest, directE2E };
}

function classifyUpstreamNode(upstream, upNode, impactSets) {
  if (upNode.isVitest) impactSets.transitiveVitest.add(upstream);
  if (upNode.isE2E) impactSets.transitiveE2E.add(upstream);
  if (!upNode.isVitest && !upNode.isE2E) {
    impactSets.transitiveConsumers.add(upstream);
    impactSets.queue.push(upstream);
  }
}

function collectTransitiveImpact(foundNorm, directConsumers, fileMap) {
  const impactSets = {
    transitiveConsumers: new Set(),
    transitiveVitest: new Set(),
    transitiveE2E: new Set(),
    queue: [...directConsumers],
  };
  const visited = new Set([foundNorm, ...directConsumers]);
  while (impactSets.queue.length > 0) {
    const current = impactSets.queue.shift();
    for (const upstream of fileMap.get(current)?.importedBy ?? []) {
      if (visited.has(upstream)) continue;
      visited.add(upstream);
      const upNode = fileMap.get(upstream);
      if (upNode) classifyUpstreamNode(upstream, upNode, impactSets);
    }
  }
  return {
    transitiveConsumers: impactSets.transitiveConsumers,
    transitiveVitest: impactSets.transitiveVitest,
    transitiveE2E: impactSets.transitiveE2E,
  };
}

function buildConsumerSymbolMap(foundNorm, directConsumers, fileMap) {
  /** @type {Record<string, { symbols: string[]; line: number }>} */
  const consumerSymbolMap = {};
  for (const consumerNorm of directConsumers) {
    const importEntry = fileMap.get(consumerNorm)?.importedSymbolsBySource.get(foundNorm);
    if (importEntry) {
      consumerSymbolMap[consumerNorm] = {
        symbols: Array.from(importEntry.symbols),
        line: importEntry.line,
      };
    }
  }
  return consumerSymbolMap;
}

function computeRiskLevel(totalConsumers, directConsumers) {
  const hasCriticalDirect = directConsumers.some((c) => c.includes('route.ts') || c.includes('api/') || c.includes('config'));
  if (totalConsumers >= HIGH_RISK_CONSUMER_THRESHOLD || hasCriticalDirect) return 'HIGH';
  if (directConsumers.length > 0) return 'MEDIUM';
  return 'LOW';
}

function formatRecommendedPlaywrightCommand(impactedE2ESuites) {
  const specSuites = impactedE2ESuites
    .filter((s) => s.endsWith('.spec.ts'))
    .map((s) => (s.startsWith('frontend/') ? s.slice('frontend/'.length) : s));
  return specSuites.length === 0 ? '' : `npx --prefix frontend playwright test ${specSuites.join(' ')}`;
}

const MAX_SURGICAL_EXPRESS_PROD_FILES = 2;
const MAX_SURGICAL_EXPRESS_CONSUMERS = 1;

function isReportEligibleForExpress(r) {
  if (r.securitySurfaceTouched) return false;
  const totalConsumers =
    (r.metrics?.directConsumersCount ?? r.directConsumers?.length ?? 0) +
    (r.metrics?.transitiveConsumersCount ?? r.transitiveConsumers?.length ?? 0);
  return totalConsumers === 0 && r.riskLevel === 'LOW' && r.governanceAxis !== 'B_SECURITY_HARDENING';
}

function isReportEligibleForSurgicalExpress(r, targetSet) {
  if (r.securitySurfaceTouched || r.plannedNewFile) return false;
  if (r.riskLevel === 'HIGH' || r.governanceAxis === 'B_SECURITY_HARDENING') return false;
  const direct = Array.isArray(r.directConsumers) ? r.directConsumers : [];
  const transitive = Array.isArray(r.transitiveConsumers) ? r.transitiveConsumers : [];
  if (direct.length > MAX_SURGICAL_EXPRESS_CONSUMERS || transitive.length > MAX_SURGICAL_EXPRESS_CONSUMERS) return false;
  return direct.every((c) => targetSet.has(c)) && transitive.every((c) => targetSet.has(c));
}

function isDocOrChoreReport(r) {
  return !r.securitySurfaceTouched && DOC_OR_CHORE_FILE_REGEX.test(normalizeRepoRelativePath(r.target));
}

function resolveTierGateFlags(ceremonyTier) {
  if (ceremonyTier === 'DOC_OR_CHORE') {
    return { planGoldfishRequired: false, codeGoldfishRequired: false, goldfishRequired: false };
  }
  if (ceremonyTier === 'XS_EXPRESS') {
    return { planGoldfishRequired: false, codeGoldfishRequired: true, goldfishRequired: true };
  }
  return { planGoldfishRequired: true, codeGoldfishRequired: true, goldfishRequired: true };
}

/**
 * Calcula deterministicamente o tier de cerimônia (`DOC_OR_CHORE` | `XS_EXPRESS` | `FULL_EGM_DAG`) (BDD-05).
 * Exemplo: const tier = computeCeremonyTier(validReports);
 * @param {Array<Record<string, any>>} validReports
 * @param {{ stopAndWarnTriggered?: boolean; axesTouched?: string[] }} [scopeHeterogeneity]
 * @returns {'DOC_OR_CHORE' | 'XS_EXPRESS' | 'FULL_EGM_DAG'}
 */
export function computeCeremonyTier(validReports, scopeHeterogeneity) {
  if (!validReports || validReports.length === 0) return 'FULL_EGM_DAG';
  if (scopeHeterogeneity?.stopAndWarnTriggered) return 'FULL_EGM_DAG';
  if (validReports.some((r) => Boolean(r.securitySurfaceTouched))) return 'FULL_EGM_DAG';
  if (validReports.every(isDocOrChoreReport)) return 'DOC_OR_CHORE';

  const prodReports = validReports.filter((r) => !r.isTest && !isDocOrChoreReport(r));
  if (prodReports.length > MAX_XS_EXPRESS_PROD_FILES) return 'FULL_EGM_DAG';
  const prodAxes = new Set(prodReports.map((r) => r.governanceAxis).filter(Boolean));
  const axisCount = prodAxes.size > 0 ? prodAxes.size : (scopeHeterogeneity?.axesTouched?.length ?? 0);
  if (axisCount > 1) return 'FULL_EGM_DAG';

  if (validReports.every(isReportEligibleForExpress)) return 'XS_EXPRESS';
  const targetSet = new Set(validReports.map((r) => r.target).filter(Boolean));
  if (
    prodReports.length >= 2 &&
    prodReports.length <= MAX_SURGICAL_EXPRESS_PROD_FILES &&
    validReports.every((r) => isReportEligibleForSurgicalExpress(r, targetSet))
  ) {
    return 'XS_EXPRESS';
  }
  return 'FULL_EGM_DAG';
}

function buildTargetMetrics(countsInput) {
  return {
    directConsumersCount: countsInput.directConsumers.length,
    transitiveConsumersCount: countsInput.transitiveConsumers.size,
    impactedTestsCount: countsInput.impactedTestSuites.length,
    impactedE2ECount: countsInput.impactedE2ESuites.length,
  };
}

function createTargetReportObject(ctx) {
  const { foundNorm, targetNode, directConsumers, transitiveConsumers, impactedTestSuites, impactedE2ESuites, fileMap, plannedNewFile } = ctx;
  const layer = detectLayer(foundNorm);
  const axis = detectGovernanceAxis(foundNorm);
  const isTest = Boolean(targetNode.isTest);
  const graphRoot = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const { securitySurfaceTouched, relatedDocs } = resolveRelatedDocsForTarget(foundNorm, isTest, graphRoot);
  return {
    /** @type {string | undefined} */ error: undefined,
    /** @type {string[]} */ availableFilesSample: [],
    target: foundNorm,
    plannedNewFile: Boolean(plannedNewFile),
    isTest,
    securitySurfaceTouched,
    relatedDocs,
    layer: layer.id,
    layerLabel: layer.label,
    governanceAxis: axis.id,
    governanceAxisLabel: axis.label,
    riskLevel: computeRiskLevel(directConsumers.length + transitiveConsumers.size, directConsumers),
    exportedSymbols: targetNode.exportedSymbols ?? [],
    consumerSymbolMap: buildConsumerSymbolMap(foundNorm, directConsumers, fileMap),
    directDependencies: Array.from(targetNode.imports),
    directConsumers,
    transitiveConsumers: Array.from(transitiveConsumers),
    impactedTestSuites,
    impactedE2ESuites,
    recommendedTestCommand: formatPolyglotTestCommand(impactedTestSuites, graphRoot),
    recommendedE2ECommand: formatRecommendedPlaywrightCommand(impactedE2ESuites),
    metrics: buildTargetMetrics({ directConsumers, transitiveConsumers, impactedTestSuites, impactedE2ESuites }),
    /** @type {'DOC_OR_CHORE' | 'XS_EXPRESS' | 'FULL_EGM_DAG'} */ ceremonyTier: 'FULL_EGM_DAG',
  };
}

function buildTargetBlastReport(foundNorm, fileMap, options = {}) {
  const targetNode = fileMap.get(foundNorm);
  const { directConsumers, directVitest, directE2E } = splitDirectDependents(targetNode, fileMap);
  const { transitiveConsumers, transitiveVitest, transitiveE2E } = collectTransitiveImpact(foundNorm, directConsumers, fileMap);
  const impactedTestSuites = Array.from(new Set([...directVitest, ...transitiveVitest]));
  const impactedE2ESuites = Array.from(new Set([...directE2E, ...transitiveE2E]));
  const report = createTargetReportObject({
    foundNorm,
    targetNode,
    directConsumers,
    transitiveConsumers,
    impactedTestSuites,
    impactedE2ESuites,
    fileMap,
    plannedNewFile: Boolean(options?.plannedNewFile),
  });
  report.ceremonyTier = computeCeremonyTier([report], { stopAndWarnTriggered: false });
  Object.assign(report, resolveTierGateFlags(report.ceremonyTier));
  report.recommendedSkills = computeRecommendedSkills([report]);
  return report;
}

function buildSecurityViolationReport(rawTargetPath, reason) {
  return {
    error: `Bloqueio CWE-22 (caminho inválido para --new): ${rawTargetPath} (${reason})`,
    securityViolation: 'CWE-22',
    availableFilesSample: [],
    ceremonyTier: 'FULL_EGM_DAG',
    ...resolveTierGateFlags('FULL_EGM_DAG'),
    recommendedSkills: ['egm-goldfish-review', 'clean-code-audit'],
  };
}

function hasUnsafePathSegments(normPath) {
  const segments = normPath.split('/');
  return segments.some((seg) => {
    if (!seg || seg === '.' || seg === '..') return true;
    if (seg.toLowerCase() === '.git') return true;
    return NTFS_TRAILING_DOT_OR_SPACE_REGEX.test(seg);
  });
}

function comparePlatformPath(candidate, root) {
  if (process.platform === 'win32') return { cmpCandidate: candidate.toLowerCase(), cmpRoot: root.toLowerCase() };
  return { cmpCandidate: candidate, cmpRoot: root };
}

function isWithinRealRoot(absPath, resolvedRoot) {
  const realRoot = fs.realpathSync.native(resolvedRoot);
  let cursor = absPath;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  const realAncestor = fs.realpathSync.native(cursor);
  const { cmpCandidate, cmpRoot } = comparePlatformPath(realAncestor, realRoot);
  return cmpCandidate === cmpRoot || cmpCandidate.startsWith(`${cmpRoot}${path.sep}`);
}

function validateSafeRepoRelativePath(rawTargetPath, activeRootDir) {
  const rawStr = String(rawTargetPath ?? '');
  if (!rawStr || UNSAFE_CONTROL_CHARS_REGEX.test(rawStr)) return { ok: false, reason: 'vazio ou caractere de controle' };
  if (rawStr.startsWith('/') || rawStr.startsWith('\\\\') || WINDOWS_DRIVE_PREFIX_REGEX.test(rawStr)) {
    return { ok: false, reason: 'caminho absoluto ou drive proibido' };
  }
  if (rawStr.endsWith('/') || rawStr.endsWith('\\')) return { ok: false, reason: 'caminho termina em separador de diretório' };
  const cleaned = rawStr.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (!cleaned || hasUnsafePathSegments(cleaned)) return { ok: false, reason: 'segmento proibido (.. / .git / NTFS)' };
  const resolvedRoot = path.resolve(activeRootDir);
  const absPath = path.resolve(resolvedRoot, cleaned);
  const { cmpCandidate, cmpRoot } = comparePlatformPath(absPath, resolvedRoot);
  if (!cmpCandidate.startsWith(`${cmpRoot}${path.sep}`)) return { ok: false, reason: 'fora da raiz do repositório' };
  if (!isWithinRealRoot(absPath, resolvedRoot)) return { ok: false, reason: 'escape por symlink fora do repositório' };
  return { ok: true, normPath: path.relative(resolvedRoot, absPath).replace(/\\/g, '/'), absPath, resolvedRoot };
}

function findCanonicalGraphKey(normPath, fileMap) {
  if (fileMap.has(normPath)) return normPath;
  const targetLower = normPath.toLowerCase();
  for (const key of fileMap.keys()) {
    if (key.toLowerCase() === targetLower) return key;
  }
  return null;
}

function inspectExistingDiskPath(absPath, resolvedRoot) {
  try {
    const stat = fs.lstatSync(absPath);
    if (stat.isSymbolicLink()) return { state: 'FORBIDDEN_CWE22', reason: 'symlink não permitido em --new' };
    if (stat.isDirectory()) return { state: 'FORBIDDEN_CWE22', reason: 'caminho aponta para diretório existente' };
    if (!stat.isFile()) return { state: 'FORBIDDEN_CWE22', reason: 'tipo de entrada não suportado' };
    const realRoot = fs.realpathSync.native(resolvedRoot);
    const realFile = fs.realpathSync.native(absPath);
    const { cmpCandidate, cmpRoot } = comparePlatformPath(realFile, realRoot);
    if (!cmpCandidate.startsWith(`${cmpRoot}${path.sep}`)) {
      return { state: 'FORBIDDEN_CWE22', reason: 'arquivo resolve fora da raiz do repositório' };
    }
    return { state: 'FILE', canonicalNorm: path.relative(realRoot, realFile).replace(/\\/g, '/') };
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code === 'ENOENT') return { state: 'MISSING' };
    return { state: 'FORBIDDEN_CWE22', reason: String(err) };
  }
}

function getHeadLowercaseIndex(fileMap, resolvedRoot) {
  if (GRAPH_HEAD_INDEX_MAP.has(fileMap)) return GRAPH_HEAD_INDEX_MAP.get(fileMap);
  const index = new Map();
  if (!fs.existsSync(path.join(resolvedRoot, '.git')) || readHeadShaOrUnborn(resolvedRoot) === 'UNBORN') {
    GRAPH_HEAD_INDEX_MAP.set(fileMap, index);
    return index;
  }
  try {
    const raw = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], {
      cwd: resolvedRoot,
      encoding: 'utf8',
      maxBuffer: GIT_LIST_MAX_BUFFER,
      shell: false,
    });
    for (const entry of raw.split('\0')) {
      if (entry) index.set(entry.toLowerCase(), entry);
    }
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'head_index_skip', resolvedRoot, error: String(err) })}\n`);
    }
  }
  GRAPH_HEAD_INDEX_MAP.set(fileMap, index);
  return index;
}

function buildExplicitNodeReport(explicitNorm, fileMap, options) {
  const activeRootDir = options.activeRootDir;
  const extendedMap = new Map(fileMap);
  GRAPH_ROOT_MAP.set(extendedMap, activeRootDir);
  extendedMap.set(explicitNorm, createExplicitGraphNode(explicitNorm, activeRootDir));
  return buildTargetBlastReport(explicitNorm, extendedMap, { plannedNewFile: Boolean(options.plannedNewFile) });
}

function resolvePlannedNewTarget(rawTargetPath, fileMap) {
  const activeRootDir = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const validation = validateSafeRepoRelativePath(rawTargetPath, activeRootDir);
  if (!validation.ok) return buildSecurityViolationReport(rawTargetPath, validation.reason);

  const graphMatch = findCanonicalGraphKey(validation.normPath, fileMap);
  if (graphMatch) return buildTargetBlastReport(graphMatch, fileMap, { plannedNewFile: false });

  const diskState = inspectExistingDiskPath(validation.absPath, validation.resolvedRoot);
  if (diskState.state === 'FORBIDDEN_CWE22') return buildSecurityViolationReport(rawTargetPath, diskState.reason);
  if (diskState.state === 'FILE') {
    const diskGraphKey = findCanonicalGraphKey(diskState.canonicalNorm, fileMap);
    if (diskGraphKey) return buildTargetBlastReport(diskGraphKey, fileMap, { plannedNewFile: false });
    return buildExplicitNodeReport(diskState.canonicalNorm, fileMap, { activeRootDir: validation.resolvedRoot, plannedNewFile: false });
  }

  const headMatch = getHeadLowercaseIndex(fileMap, validation.resolvedRoot).get(validation.normPath.toLowerCase());
  if (headMatch) {
    if (fileMap.has(headMatch)) return buildTargetBlastReport(headMatch, fileMap, { plannedNewFile: false });
    return buildExplicitNodeReport(headMatch, fileMap, { activeRootDir: validation.resolvedRoot, plannedNewFile: false });
  }
  return buildExplicitNodeReport(validation.normPath, fileMap, { activeRootDir: validation.resolvedRoot, plannedNewFile: true });
}

function resolveExplicitRepoFile(rawTargetPath, activeRootDir) {
  const cleanNorm = String(rawTargetPath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!cleanNorm || cleanNorm.startsWith('/') || cleanNorm.split('/').includes('..')) return null;
  const resolvedRoot = path.resolve(activeRootDir);
  const absPath = path.resolve(resolvedRoot, cleanNorm);
  if (absPath !== resolvedRoot && !absPath.startsWith(`${resolvedRoot}${path.sep}`)) return null;
  if (fs.existsSync(absPath) && isEligibleSourceFile(absPath)) return cleanNorm;
  try {
    execFileSync('git', ['cat-file', '-e', `HEAD:${cleanNorm}`], { cwd: resolvedRoot, stdio: 'ignore', shell: false });
    return cleanNorm;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'explicit_git_miss', cleanNorm, error: String(err) })}\n`);
    }
    return null;
  }
}

function createExplicitGraphNode(explicitNorm, activeRootDir) {
  const testFlags = resolveNodeTestClassification(explicitNorm);
  return {
    path: explicitNorm,
    absolute: path.resolve(activeRootDir, explicitNorm),
    content: '',
    imports: new Set(),
    importedBy: new Set(),
    reExportTargets: new Set(),
    exportedSymbols: [],
    importedSymbolsBySource: new Map(),
    isVitest: testFlags.isVitest,
    isE2E: testFlags.isE2E,
    isTest: testFlags.isTest,
  };
}

/**
 * Calcula dependentes diretos, transitivos, símbolos exportados, eixo da Regra 1.11 e suítes de teste impactadas por um arquivo-alvo.
 * Exemplo: const report = calculateBlastRadius('src/utils/math.ts', undefined, { plannedNew: true });
 *
 * @param {string} rawTargetPath
 * @param {Map<string, any>} [existingFileMap]
 * @param {{ plannedNew?: boolean }} [options]
 * @returns {Record<string, any>}
 */
export function calculateBlastRadius(rawTargetPath, existingFileMap, options = {}) {
  const fileMap = existingFileMap ?? buildGraph();
  if (options?.plannedNew === true) return resolvePlannedNewTarget(rawTargetPath, fileMap);
  const foundNorm = resolveTargetNormPath(rawTargetPath, fileMap);
  if (foundNorm && fileMap.has(foundNorm)) return buildTargetBlastReport(foundNorm, fileMap);
  const activeRootDir = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const explicitNorm = resolveExplicitRepoFile(rawTargetPath, activeRootDir);
  if (explicitNorm) {
    return buildExplicitNodeReport(explicitNorm, fileMap, { activeRootDir, plannedNewFile: false });
  }
  return {
    error: `Arquivo não encontrado no grafo de código: ${rawTargetPath}`,
    availableFilesSample: Array.from(fileMap.keys()).slice(0, MAX_SAMPLE_FILES),
    ceremonyTier: 'FULL_EGM_DAG',
    ...resolveTierGateFlags('FULL_EGM_DAG'),
    recommendedSkills: ['egm-goldfish-review', 'clean-code-audit'],
  };
}

function evaluateScopeHeterogeneity(validReports) {
  const axesTouched = Array.from(new Set(validReports.map((r) => r.governanceAxis).filter(Boolean)));
  const touchesInfraWithOther = axesTouched.includes('A_INFRA_SERVERLESS') && axesTouched.length > 1;
  const stopAndWarnTriggered = touchesInfraWithOther || axesTouched.length > 2;
  const axesJoined = axesTouched.length > 0 ? axesTouched.join(', ') : 'N/A';
  const reason = stopAndWarnTriggered
    ? `Gatilho Stop-and-Warn (Regra 1.11) ativado: escopo cruza os eixos [${axesTouched.join(', ')}].`
    : `Escopo coeso dentro dos limites da Regra 1.11 (${axesJoined}).`;
  return { axesTouched, stopAndWarnTriggered, reason };
}

function computeDocsUpdateScope(validReports) {
  const hasPlannedNew = validReports.some((r) => Boolean(r.plannedNewFile));
  const hasManifest = validReports.some((r) => STRUCTURAL_MANIFEST_REGEX.test(String(r.target ?? '')));
  const hasSecurity = validReports.some((r) => Boolean(r.securitySurfaceTouched));
  const recommendedDocs = [];
  if (hasPlannedNew || hasManifest) recommendedDocs.push('docs/ARCHITECTURE.md');
  if (hasSecurity) recommendedDocs.push('workspace/kb/THREAT_MODEL.md');
  return {
    structuralChangeDetected: hasPlannedNew || hasManifest,
    recommendedDocs,
    businessRuleTrigger:
      'Atualize docs/PRD.md (e docs/DIRETRIZES_DOMINIO.md se alterar invariantes/termos) tanto em nova quanto em mudança de feature/regra de negócio; bugfix puro ou refactor interno sem alteração de regra/contrato/topologia fica isento.',
  };
}

function createConsolidatedBlastPayload(bundle) {
  const { targets, validReports, ceremonyTier, scopeHeterogeneity, graphRoot } = bundle;
  const allVitestSuites = Array.from(new Set(validReports.flatMap((r) => r.impactedTestSuites ?? [])));
  const allE2ESuites = Array.from(new Set(validReports.flatMap((r) => r.impactedE2ESuites ?? [])));
  return {
    targets,
    plannedNewFiles: validReports.filter((r) => Boolean(r.plannedNewFile)).map((r) => r.target),
    ceremonyTier,
    ...resolveTierGateFlags(ceremonyTier),
    recommendedSkills: computeRecommendedSkills(validReports.map((r) => ({ ...r, ceremonyTier }))),
    securitySurfaceTouched: validReports.some((r) => Boolean(r.securitySurfaceTouched)),
    relatedDocs: Array.from(new Set(validReports.flatMap((r) => r.relatedDocs ?? []))),
    docsUpdateScope: computeDocsUpdateScope(validReports),
    scopeHeterogeneity,
    consolidatedTestSuites: allVitestSuites,
    consolidatedE2ESuites: allE2ESuites,
    recommendedTestCommand: formatPolyglotTestCommand(allVitestSuites, graphRoot),
    recommendedE2ECommand: formatRecommendedPlaywrightCommand(allE2ESuites),
  };
}

function buildMultiTargetSpecs(targetPaths, plannedNewPaths) {
  /** @type {Map<string, { rawPath: string; plannedNew: boolean }>} */
  const merged = new Map();
  for (const rawPath of targetPaths ?? []) {
    const key = normalizeRepoRelativePath(rawPath).toLowerCase() || String(rawPath);
    if (!merged.has(key)) merged.set(key, { rawPath, plannedNew: false });
  }
  for (const rawPath of plannedNewPaths ?? []) {
    const key = normalizeRepoRelativePath(rawPath).toLowerCase() || String(rawPath);
    merged.set(key, { rawPath, plannedNew: true });
  }
  return Array.from(merged.values());
}

/**
 * Consolida a análise de Blast Radius para múltiplos arquivos-alvo reutilizando uma única construção do grafo.
 * Exemplo: const dossier = calculateMultiTargetBlastRadius(['src/a.ts'], undefined, { plannedNewPaths: ['src/new.ts'] });
 *
 * @param {string[]} targetPaths
 * @param {Map<string, any>} [existingFileMap]
 * @param {{ plannedNewPaths?: string[] }} [options]
 */
export function calculateMultiTargetBlastRadius(targetPaths, existingFileMap, options = {}) {
  const fileMap = existingFileMap ?? buildGraph();
  const graphRoot = GRAPH_ROOT_MAP.get(fileMap) ?? resolveActiveRoot();
  const specs = buildMultiTargetSpecs(targetPaths, options?.plannedNewPaths ?? []);
  const targets = specs.map((spec) => calculateBlastRadius(spec.rawPath, fileMap, { plannedNew: spec.plannedNew }));
  const validReports = targets.filter((t) => !t.error);
  const scopeHeterogeneity = evaluateScopeHeterogeneity(validReports);
  const ceremonyTier = targets.some((t) => Boolean(t.error)) ? 'FULL_EGM_DAG' : computeCeremonyTier(validReports, scopeHeterogeneity);
  return createConsolidatedBlastPayload({ targets, validReports, ceremonyTier, scopeHeterogeneity, graphRoot });
}

function formatPlannedNewDossierLine(report) {
  return report.plannedNewFile
    ? '- **Origem:** `plannedNewFile: true` (Arquivo novo planejado — avaliação virtual)'
    : null;
}

function renderTargetDossierSectionMarkdown(report) {
  if (report.error) return `### ❌ Alvo Não Encontrado\n- ${report.error}`;
  const exportedList =
    report.exportedSymbols.length === 0
      ? '_Nenhum símbolo público exportado_'
      : report.exportedSymbols.map((/** @type {{ name: string; kind: string; line: number }} */ s) => `\`${s.name}\` (${s.kind} :L${s.line})`).join(', ');
  const consumerEntries = Object.entries(report.consumerSymbolMap ?? {});
  const consumerLines =
    consumerEntries.length === 0
      ? ['  - _Sem imports nomeados diretos mapeados_']
      : consumerEntries.map(([cPath, meta]) => `  - \`${cPath}:L${meta.line}\` consome: ${meta.symbols.map((/** @type {string} */ s) => `\`${s}\``).join(', ')}`);
  const originLine = formatPlannedNewDossierLine(report);
  const lines = [
    `### 🎯 Alvo: \`${report.target}\``,
    ...(originLine ? [originLine] : []),
    `- **Camada:** \`[${report.layer}]\` ${report.layerLabel}`,
    `- **Eixo de Governança (Regra 1.11):** \`${report.governanceAxis}\` (${report.governanceAxisLabel})`,
    `- **Nível de Risco:** **${report.riskLevel}** (${report.metrics.directConsumersCount} diretos | ${report.metrics.transitiveConsumersCount} transitivos)`,
    `- **Símbolos Públicos Exportados (${report.exportedSymbols.length}):** ${exportedList}`,
    `- **Mapa de Símbolos por Consumidor Direto:**`,
    ...consumerLines,
  ];
  return lines.join('\n');
}

function formatThreatModelDossierLine(multiReport) {
  return multiReport.securitySurfaceTouched
    ? '- **Superfície de Segurança / Threat Model (Regra 1.8):** `workspace/kb/THREAT_MODEL.md` (Leitura Obrigatória)'
    : '- **Superfície de Segurança / Threat Model (Regra 1.8):** _Não acionada diretamente_';
}

/**
 * Renderiza o Dossiê Pré-Compilado em Markdown enxuto para alimentar o subagente `Goldfish Cold Spec Auditor` (`--goldfish`).
 * Exemplo: const markdown = formatGoldfishDossierMarkdown(calculateMultiTargetBlastRadius(['scripts/blast-radius.mjs']));
 *
 * @param {ReturnType<typeof calculateMultiTargetBlastRadius>} multiReport
 */
export function formatGoldfishDossierMarkdown(multiReport) {
  const { scopeHeterogeneity, ceremonyTier, targets, recommendedTestCommand, recommendedE2ECommand } = multiReport;
  const stopAndWarnBadge = scopeHeterogeneity.stopAndWarnTriggered ? '🚨 **SIM (STOP-AND-WARN ATIVADO)**' : '✅ **NÃO (Escopo Coeso)**';
  const targetSections = targets.map((t) => renderTargetDossierSectionMarkdown(t)).join('\n\n');
  const axesDisplay = scopeHeterogeneity.axesTouched.length > 0 ? scopeHeterogeneity.axesTouched.map((a) => `\`${a}\``).join(', ') : '_Nenhum_';
  const unitCmdDisplay = recommendedTestCommand !== '' ? recommendedTestCommand : 'Nenhuma suíte unitária impactada';
  const e2eCmdDisplay = recommendedE2ECommand !== '' ? recommendedE2ECommand : 'Nenhuma suíte E2E impactada';

  return [
    `# 🐠 Dossiê Pré-Compilado para Cold Spec Review (EGM Goldfish)`,
    `## 🧭 Diagnóstico Preventivo de Heterogeneidade (Regra 1.11 — 5 Eixos)`,
    `- **Ceremony Tier:** \`${ceremonyTier}\``,
    formatThreatModelDossierLine(multiReport),
    `- **Eixos Tocados:** ${axesDisplay}`,
    `- **Gatilho Stop-and-Warn:** ${stopAndWarnBadge}`,
    `- **Parecer:** ${scopeHeterogeneity.reason}`,
    `## 📦 Contratos, Símbolos e Dependentes por Arquivo-Alvo\n\n${targetSections}`,
    `## 🧪 Comandos de Verificação Consolidados`,
    `- **TDD Unitário/Integração:** \`${unitCmdDisplay}\``,
    `- **Playwright / Dual E2E (\`.spec.ts\` + \`.mcp.ts\`):** \`${e2eCmdDisplay}\``,
  ].join('\n');
}

function printLine(text = '') {
  process.stdout.write(`${text}\n`);
}

function resolveRiskAnsiColor(riskLevel) {
  if (riskLevel === 'HIGH') return '\x1b[31m';
  if (riskLevel === 'MEDIUM') return '\x1b[33m';
  return '\x1b[32m';
}

function printSectionItems(sectionSpec) {
  const { heading, items, emptyMessage, itemPrefix } = sectionSpec;
  printLine(heading);
  if (items.length === 0) {
    printLine(emptyMessage);
    return;
  }
  items.forEach((/** @type {string} */ item) => printLine(`${itemPrefix}${item}\x1b[0m`));
}

function printHumanReadableBlastRadius(result) {
  const riskColor = resolveRiskAnsiColor(result.riskLevel);
  const newBadge = result.plannedNewFile ? ' \x1b[32m[NOVO PLANEJADO]\x1b[0m' : '';
  printLine('\n\x1b[1m\x1b[36m════════════════════════════════════════════════════════════════════\x1b[0m');
  printLine(`\x1b[1m💥 ANÁLISE DE BLAST RADIUS: \x1b[37m${result.target}${newBadge}\x1b[0m`);
  printLine(`\x1b[1m🏛️  Camada Arquitetural:   \x1b[35m[${result.layer}] ${result.layerLabel}\x1b[0m`);
  printLine(`\x1b[1m🧭 Eixo Regra 1.11:       \x1b[34m[${result.governanceAxis}] ${result.governanceAxisLabel}\x1b[0m`);
  printLine(`\x1b[1m⚠️  Nível de Risco:        ${riskColor}${result.riskLevel}\x1b[0m`);
  printLine(`\x1b[1m⚡ Ceremony Tier:         \x1b[36m${result.ceremonyTier}\x1b[0m`);
  printLine('\x1b[36m════════════════════════════════════════════════════════════════════\x1b[0m\n');

  printSectionItems({ heading: `\x1b[1m📥 O que este arquivo consome (${result.directDependencies.length}):\x1b[0m`, items: result.directDependencies, emptyMessage: '   (Nenhuma dependência interna local)', itemPrefix: '   └─ \x1b[90m' });
  printSectionItems({ heading: `\n\x1b[1m💥 Quem depende diretamente deste arquivo (${result.directConsumers.length}):\x1b[0m`, items: result.directConsumers, emptyMessage: '   \x1b[32m✔ Nenhum consumidor direto de aplicação (módulo folha/isolado)\x1b[0m', itemPrefix: '   ├─ \x1b[33m' });
  if (result.transitiveConsumers.length > 0) {
    printSectionItems({ heading: `\n\x1b[1m🌊 Impacto Transitivo (${result.transitiveConsumers.length}):\x1b[0m`, items: result.transitiveConsumers, emptyMessage: '', itemPrefix: '   └─ \x1b[90m' });
  }
  printSectionItems({ heading: `\n\x1b[1m🧪 Suítes de Teste Impactadas (${result.impactedTestSuites.length}):\x1b[0m`, items: result.impactedTestSuites, emptyMessage: '   \x1b[33m⚠️  Nenhum teste unitário consome este arquivo diretamente!\x1b[0m', itemPrefix: '   ✔ \x1b[32m' });
  if (result.impactedE2ESuites.length > 0) {
    printSectionItems({ heading: `\n\x1b[1m🎭 Suítes Dual E2E Impactadas (${result.impactedE2ESuites.length}):\x1b[0m`, items: result.impactedE2ESuites, emptyMessage: '', itemPrefix: '   🎭 \x1b[36m' });
  }

  printLine('\n\x1b[36m────────────────────────────────────────────────────────────────────\x1b[0m');
  printLine(`\x1b[1mResumo Pré-Voo:\x1b[0m ${result.metrics.directConsumersCount} dependentes diretos | ${result.metrics.impactedTestsCount} suítes de teste | ${result.metrics.impactedE2ECount} suítes E2E.`);
  printLine('\x1b[36m────────────────────────────────────────────────────────────────────\x1b[0m\n');
}

function normalizeSafeIssueId(rawIssue) {
  const clean = String(rawIssue ?? '').trim().replace(/^#/, '');
  if (!clean || RESERVED_ISSUE_KEYS.has(clean)) return '';
  return clean;
}

function readNextCliValue(args, idx, flagName) {
  const next = args[idx + 1];
  if (!next || next.startsWith('-')) return { ok: false, value: '', error: `Flag ${flagName} exige um valor subsequente.` };
  return { ok: true, value: next, error: '' };
}

const VALUE_CLI_FLAGS = new Set(['--new', '--issue', '--plan', '--out']);

function applyCliValueFlag(state, flag, flagValue) {
  if (flag === '--new') state.newTargetArgs.push(flagValue);
  else if (flag === '--issue') state.issueId = flagValue;
  else if (flag === '--plan') state.planPath = flagValue;
  else if (flag === '--out') state.outPath = flagValue;
}

function consumeBlastCliToken(state, args, i) {
  const arg = args[i];
  if (arg === '--json') { state.isJson = true; return i; }
  if (arg === '--compact') { state.isCompact = true; return i; }
  if (arg === '--goldfish') { state.isGoldfish = true; return i; }
  if (arg === '--register') { state.registerPlan = true; return i; }
  if (arg === '--prepare-plan-review') { state.preparePlanReview = true; return i; }
  if (VALUE_CLI_FLAGS.has(arg)) {
    const res = readNextCliValue(args, i, arg);
    if (!res.ok) { state.parseError = res.error; return i; }
    applyCliValueFlag(state, arg, res.value);
    return i + 1;
  }
  const eqIdx = arg.indexOf('=');
  if (eqIdx > 0 && VALUE_CLI_FLAGS.has(arg.slice(0, eqIdx))) {
    const [flag, flagValue] = [arg.slice(0, eqIdx), arg.slice(eqIdx + 1)];
    if (!flagValue) { state.parseError = `Flag ${flag}= exige um valor não vazio.`; return i; }
    applyCliValueFlag(state, flag, flagValue);
    return i;
  }
  if (!arg.startsWith('--')) state.targetArgs.push(arg);
  return i;
}

function parseCliArgs(args) {
  const state = {
    isJson: false, isCompact: false, isGoldfish: false, registerPlan: false, preparePlanReview: false,
    issueId: '', planPath: '', outPath: '',
    targetArgs: /** @type {string[]} */ ([]), newTargetArgs: /** @type {string[]} */ ([]), parseError: '',
  };
  for (let i = 0; i < args.length && !state.parseError; i += 1) {
    i = consumeBlastCliToken(state, args, i);
  }
  if (!state.parseError && state.registerPlan) {
    const cleanIssue = normalizeSafeIssueId(state.issueId);
    if (!cleanIssue) state.parseError = 'Flag --register exige --issue <ID> válido (não reservado).';
    else state.issueId = cleanIssue;
  }
  if (!state.parseError && state.preparePlanReview && !state.planPath) {
    state.parseError = 'Flag --prepare-plan-review exige --plan <caminho.md>.';
  }
  return state;
}

async function maybeValidatePlanReviewInputs({ activeRoot, preparePlanReview, planPath, outPath }) {
  if (!preparePlanReview) return { ok: true, error: '' };
  const { validatePlanReviewInputs } = await import('./plan-review-dossier.mjs');
  const check = validatePlanReviewInputs({ repoRoot: activeRoot, planPath, outPath });
  return { ok: check.ok, error: check.error ?? '' };
}

async function maybeGeneratePlanReviewDossier({ activeRoot, preparePlanReview, planPath, outPath, blastReport }) {
  if (!preparePlanReview) return null;
  const { generatePlanReviewDossier } = await import('./plan-review-dossier.mjs');
  return generatePlanReviewDossier({ repoRoot: activeRoot, planPath, blastReport, outPath });
}

async function maybeRegisterPlanForCli({ activeRoot, registerPlan, issueId, evaluatedFiles }) {
  if (!registerPlan) return null;
  if (!fs.existsSync(path.join(activeRoot, '.git')) || evaluatedFiles.length === 0) {
    return { skipped: true, issue: issueId, hasCollision: false, collisions: [] };
  }
  const { registerPlanScope } = await import('./plan-collision.mjs');
  const report = registerPlanScope({ issue: issueId, files: evaluatedFiles, rootDir: activeRoot });
  return { issue: issueId, ...report };
}

function emitSingleTargetError(singleResult, isJson) {
  if (isJson) printLine(JSON.stringify(singleResult, null, 2));
  else {
    process.stderr.write(`\x1b[31m✖ ${singleResult.error}\x1b[0m\n`);
    singleResult.availableFilesSample.forEach((/** @type {string} */ f) => printLine(`  - ${f}`));
  }
  process.exit(1);
}

function compactSingleTargetSummary(t) {
  return {
    target: t.target,
    plannedNewFile: Boolean(t.plannedNewFile),
    layer: t.layer,
    riskLevel: t.riskLevel,
    ceremonyTier: t.ceremonyTier,
    securitySurfaceTouched: Boolean(t.securitySurfaceTouched),
    metrics: t.metrics,
  };
}

/**
 * Reduz o payload JSON de stdout (--compact) em > 80% preservando todos os campos decisórios (GF-02).
 * Exemplo: const slim = formatCompactBlastPayload(outputPayload);
 * @param {Record<string, any>} payload
 * @returns {Record<string, any>}
 */
export function formatCompactBlastPayload(payload) {
  const base = {
    ceremonyTier: payload.ceremonyTier,
    planGoldfishRequired: payload.planGoldfishRequired,
    codeGoldfishRequired: payload.codeGoldfishRequired,
    goldfishRequired: payload.goldfishRequired,
    securitySurfaceTouched: payload.securitySurfaceTouched,
    docsUpdateScope: payload.docsUpdateScope,
    recommendedTestCommand: payload.recommendedTestCommand,
    recommendedE2ECommand: payload.recommendedE2ECommand,
    recommendedSkills: payload.recommendedSkills,
    ...(payload.planRegistration ? { planRegistration: payload.planRegistration } : {}),
    ...(payload.planReviewDossier ? { planReviewDossier: payload.planReviewDossier } : {}),
  };
  if (Array.isArray(payload.targets)) {
    return { ...base, targets: payload.targets.map(compactSingleTargetSummary) };
  }
  return { ...base, ...compactSingleTargetSummary(payload) };
}

async function handleSingleTargetCli(cliCtx) {
  const { targetArg, plannedNew, isJson, isCompact, registerPlan, issueId, preparePlanReview, planPath, outPath, activeRoot } = cliCtx;
  const singleResult = calculateBlastRadius(targetArg, buildGraph(activeRoot), { plannedNew });
  if (singleResult.error) emitSingleTargetError(singleResult, isJson);
  const evaluatedFiles = singleResult.target ? [singleResult.target] : [];
  recordBlastRadiusStamp(activeRoot, {
    planGoldfishRequired: singleResult.planGoldfishRequired,
    codeGoldfishRequired: singleResult.codeGoldfishRequired,
    ceremonyTier: singleResult.ceremonyTier,
    evaluatedFiles,
  });
  const planRegistration = await maybeRegisterPlanForCli({ activeRoot, registerPlan, issueId, evaluatedFiles });
  const basePayload = { ...singleResult, docsUpdateScope: computeDocsUpdateScope([singleResult]) };
  const planReviewDossier = await maybeGeneratePlanReviewDossier({
    activeRoot, preparePlanReview, planPath, outPath, blastReport: basePayload,
  });
  const outputPayload = { ...basePayload };
  if (planRegistration) outputPayload.planRegistration = planRegistration;
  if (planReviewDossier) outputPayload.planReviewDossier = planReviewDossier;
  const stdoutPayload = isCompact ? formatCompactBlastPayload(outputPayload) : outputPayload;
  if (isJson) printLine(JSON.stringify(stdoutPayload, null, 2));
  else printHumanReadableBlastRadius(outputPayload);
  if (planRegistration?.hasCollision) process.exit(1);
}

async function handleMultiTargetCli(cliCtx) {
  const { targetArgs, newTargetArgs, isJson, isCompact, registerPlan, issueId, preparePlanReview, planPath, outPath, activeRoot } = cliCtx;
  const fileMap = buildGraph(activeRoot);
  const multiReport = calculateMultiTargetBlastRadius(targetArgs, fileMap, { plannedNewPaths: newTargetArgs });
  const hasCwe22 = multiReport.targets.some((t) => t.securityViolation === 'CWE-22');
  const evaluatedFiles = Array.from(new Set(multiReport.targets.filter((t) => !t.error && t.target).map((t) => t.target)));
  if (hasCwe22) {
    if (isJson) printLine(JSON.stringify(multiReport, null, 2));
    else process.stderr.write(`\x1b[31m✖ ${multiReport.targets.find((t) => t.securityViolation === 'CWE-22')?.error}\x1b[0m\n`);
    process.exit(1);
  }
  if (evaluatedFiles.length > 0) {
    recordBlastRadiusStamp(activeRoot, {
      planGoldfishRequired: multiReport.planGoldfishRequired,
      codeGoldfishRequired: multiReport.codeGoldfishRequired,
      ceremonyTier: multiReport.ceremonyTier,
      evaluatedFiles,
    });
  }
  const planRegistration = await maybeRegisterPlanForCli({ activeRoot, registerPlan, issueId, evaluatedFiles });
  const planReviewDossier = await maybeGeneratePlanReviewDossier({
    activeRoot, preparePlanReview, planPath, outPath, blastReport: multiReport,
  });
  const outputPayload = {
    ...multiReport,
    ...(planRegistration ? { planRegistration } : {}),
    ...(planReviewDossier ? { planReviewDossier } : {}),
  };
  const stdoutPayload = isCompact ? formatCompactBlastPayload(outputPayload) : outputPayload;
  printLine(isJson ? JSON.stringify(stdoutPayload, null, 2) : formatGoldfishDossierMarkdown(outputPayload));
  if (planRegistration?.hasCollision) process.exit(1);
}

async function dispatchBlastCli(parsed, activeRoot, totalTargets) {
  const shared = {
    isJson: parsed.isJson, isCompact: parsed.isCompact, registerPlan: parsed.registerPlan, issueId: parsed.issueId,
    preparePlanReview: parsed.preparePlanReview, planPath: parsed.planPath, outPath: parsed.outPath, activeRoot,
  };
  if (parsed.isGoldfish || totalTargets > 1) {
    return handleMultiTargetCli({ ...shared, targetArgs: parsed.targetArgs, newTargetArgs: parsed.newTargetArgs });
  }
  const isSingleNew = parsed.newTargetArgs.length === 1;
  return handleSingleTargetCli({
    ...shared, targetArg: isSingleNew ? parsed.newTargetArgs[0] : parsed.targetArgs[0], plannedNew: isSingleNew,
  });
}

async function runCli(args) {
  const parsed = parseCliArgs(args);
  if (parsed.parseError) {
    process.stderr.write(`\x1b[31m✖ ${parsed.parseError}\x1b[0m\n`);
    process.exit(1);
  }
  const totalTargets = parsed.targetArgs.length + parsed.newTargetArgs.length;
  if (totalTargets === 0) {
    process.stderr.write('Uso: node .agents/scripts/blast-radius.mjs <arquivo1> [arquivo2...] [--new <arquivoNovo>...] [--register --issue <ID>] [--prepare-plan-review --plan <plano.md> [--out scratch/arq.md]] [--json] [--goldfish]\n');
    process.exit(1);
  }
  const activeRoot = resolveActiveRoot();
  const planInputCheck = await maybeValidatePlanReviewInputs({
    activeRoot, preparePlanReview: parsed.preparePlanReview, planPath: parsed.planPath, outPath: parsed.outPath,
  });
  if (!planInputCheck.ok) {
    process.stderr.write(`\x1b[31m✖ ${planInputCheck.error}\x1b[0m\n`);
    process.exit(1);
  }
  await dispatchBlastCli(parsed, activeRoot, totalTargets);
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isCli) {
  await runCli(process.argv.slice(2));
}
