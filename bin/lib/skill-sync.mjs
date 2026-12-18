// @ts-check
/**
 * bin/lib/skill-sync.mjs — Sincronização de Upstreams e Consolidação de Hubs de Agent Skills (GF-05, GF-06)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const GIT_CLONE_TIMEOUT_MS = 60000;
const RM_MAX_RETRIES = 3;
const RM_RETRY_DELAY_MS = 150;
const FS_WRITE_MAX_ATTEMPTS = 5;
const FS_WRITE_BASE_DELAY_MS = 40;
const WRITABLE_FILE_MODE = 0o666;
const SLEEP_BUFFER_BYTES = 4;
const PINNED_SHA_RE = /^[0-9a-f]{40}$/i;
const TRANSIENT_FS_CODES = new Set(['EPERM', 'EBUSY', 'UNKNOWN', 'EACCES']);

export const HUB_MAP = {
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
  'architecture-diagrams': [],
  'modern-web-guidance': [],
  'ux-engineering': ['web-interface-guidelines', 'impeccable-ux', 'heuristic-eval', 'cognitive-walkthrough', 'cognitive-friction-detector', 'journey-map'],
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

export const PRESERVE_SIBLING_MD_HUBS = new Set(['engineering-craft', 'ux-engineering']);
export const RETIRED_SKILLS = ['mcp-ecosystem-guide', 'skill-inspector', 'archify', 'archify-pr', 'chrome-extensions'];
const MANTIS_ISOLATED_TOP = new Set(['mantis-meta-agent', 'mantis-advise']);
/** @type {Record<string, string>} */
const HUB_GUARDRAIL_NOTES = {
  'engineering-craft': '> **Aegis Guardrail:** use `docs/DIRETRIZES_DOMINIO.md` (Seção 2) no lugar de `GLOSSARY.md` e nunca oficialize termos sem confirmação do usuário; salve protótipos standalone em `scratch/prototypes/`.',
};

function defaultPrint(message) {
  process.stdout.write(`${message}\n`);
}

function isExcludedRelPath(relPosix, entryName, filterSpec) {
  const excludeDirs = filterSpec.excludeDirs ?? [];
  if (excludeDirs.includes(relPosix) || excludeDirs.includes(entryName)) return true;
  const suffixes = filterSpec.excludeFileSuffixes ?? [];
  return suffixes.some((ext) => entryName.endsWith(ext));
}

function hasIncludeFilesFilter(filterSpec) {
  return Array.isArray(filterSpec?.includeFiles) && filterSpec.includeFiles.length > 0;
}

function isIncludedEntry({ relPosix, entryName, isDir, includeFiles }) {
  if (isDir) return includeFiles.some((item) => item.startsWith(`${relPosix}/`));
  return includeFiles.includes(relPosix) || includeFiles.includes(entryName) || entryName === 'LICENSE';
}

function runWithTransientFsRetry(targetPath, operation) {
  for (let attempt = 1; attempt <= FS_WRITE_MAX_ATTEMPTS; attempt += 1) {
    try {
      operation();
      return;
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
      if (!TRANSIENT_FS_CODES.has(code) || attempt === FS_WRITE_MAX_ATTEMPTS) throw err;
      try {
        if (fs.existsSync(targetPath)) fs.chmodSync(targetPath, WRITABLE_FILE_MODE);
      } catch {
        // Ignora falha de chmod e aguarda liberação do lock transitório (OneDrive/Defender)
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(SLEEP_BUFFER_BYTES)), 0, 0, attempt * FS_WRITE_BASE_DELAY_MS);
    }
  }
}

/**
 * Grava texto UTF-8 com retry síncrono contra locks transitórios do Windows (`EPERM`, `EBUSY`, `UNKNOWN`, `EACCES`).
 * Exemplo: writeTextResilient(destPath, content);
 * @param {string} filePath
 * @param {string} content
 * @param {fs.WriteFileOptions} [options]
 */
export function writeTextResilient(filePath, content, options = 'utf8') {
  runWithTransientFsRetry(filePath, () => fs.writeFileSync(filePath, content, options));
}

/**
 * Copia arquivo com retry síncrono contra locks transitórios do Windows (`EPERM`, `EBUSY`, `UNKNOWN`, `EACCES`).
 * Exemplo: copyFileResilient(srcPath, destPath);
 * @param {string} srcPath
 * @param {string} destPath
 */
export function copyFileResilient(srcPath, destPath) {
  runWithTransientFsRetry(destPath, () => fs.copyFileSync(srcPath, destPath));
}

/**
 * Copia diretórios recursivamente com suporte a exclusões e `includeFiles` (GF-05).
 * @param {string} src
 * @param {string} dest
 * @param {Record<string, any>} [filterSpec]
 */
export function copyDirRecursive(src, dest, filterSpec = {}) {
  if (!fs.existsSync(src)) return;
  const rootSrc = filterSpec.rootSrc ?? src;
  const force = filterSpec.force ?? true;
  const useInclude = hasIncludeFilesFilter(filterSpec);
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const srcPath = path.join(src, entry.name);
    const relPosix = path.relative(rootSrc, srcPath).replace(/\\/g, '/');
    if (isExcludedRelPath(relPosix, entry.name, filterSpec)) continue;
    if (useInclude && !isIncludedEntry({ relPosix, entryName: entry.name, isDir: entry.isDirectory(), includeFiles: filterSpec.includeFiles })) continue;
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(srcPath, destPath, { ...filterSpec, rootSrc });
    else if (!fs.existsSync(destPath) || force) copyFileResilient(srcPath, destPath);
  }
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

function cloneVerifiedRemote(upstream, offline, print = defaultPrint) {
  if (!upstream.repo || offline) return { remoteDir: null, tempCloneDir: null };
  const tempCloneDir = fs.mkdtempSync(path.join(os.tmpdir(), `aegis-${upstream.id}-`));
  try {
    execFileSync(
      'git',
      ['-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=8', 'clone', '--depth', '1', '--branch', upstream.branch ?? 'main', upstream.repo, tempCloneDir],
      { stdio: 'ignore', timeout: GIT_CLONE_TIMEOUT_MS, shell: false }
    );
    if (!verifyPinnedRemoteCommit(tempCloneDir, upstream.pinnedCommit)) {
      print(`⚠️  [Supply Chain Pinning] Commit não verificado para ${upstream.id}; usando fallback local.`);
      return { remoteDir: null, tempCloneDir };
    }
    const subPath = upstream.remoteSubdir ? path.join(tempCloneDir, upstream.remoteSubdir) : tempCloneDir;
    return fs.existsSync(subPath) ? { remoteDir: subPath, tempCloneDir } : { remoteDir: null, tempCloneDir };
  } catch {
    print(`⚠️  [Fallback Local] Usando snapshot local para ${upstream.id}.`);
    return { remoteDir: null, tempCloneDir };
  }
}

function addEntriesFromDir(dirPath, targetSet) {
  if (!fs.existsSync(dirPath)) return;
  for (const item of fs.readdirSync(dirPath)) targetSet.add(item);
}

/**
 * Coleta nomes de skills instaladas globalmente em `~/.gemini/config` para detecção de duplicatas.
 * @param {string} [globalConfigRoot]
 */
export function collectInstalledGlobalSkillNames(globalConfigRoot = path.join(os.homedir(), '.gemini', 'config')) {
  const found = new Set();
  addEntriesFromDir(path.join(globalConfigRoot, 'skills'), found);
  const pluginsDir = path.join(globalConfigRoot, 'plugins');
  if (!fs.existsSync(pluginsDir)) return found;
  for (const plug of fs.readdirSync(pluginsDir)) {
    addEntriesFromDir(path.join(pluginsDir, plug, 'skills'), found);
  }
  return found;
}

function resolveSrcSkillDir({ sourceBase, fallbackBase, skillName, usedRemote, hasInclude }) {
  const candidate = path.join(sourceBase, skillName);
  if (fs.existsSync(candidate)) return candidate;
  const hasSingleRoot = usedRemote && (hasInclude || fs.existsSync(path.join(sourceBase, 'SKILL.md')));
  if (hasSingleRoot) return sourceBase;
  return path.join(fallbackBase, skillName);
}

function copyLicenseFallbackIfMissing({ destSkill, tempCloneDir, fallbackSkillDir }) {
  const destLicense = path.join(destSkill, 'LICENSE');
  if (fs.existsSync(destLicense)) return;
  const candidates = [
    ...(tempCloneDir ? [path.join(tempCloneDir, 'LICENSE')] : []),
    path.join(fallbackSkillDir, 'LICENSE'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (found) copyFileResilient(found, destLicense);
}

function syncSingleUpstreamSkill({ upstream, skillName, sourceBase, fallbackBase, tempCloneDir, usedRemote, targetSkillsDir, syncOpts }) {
  if (syncOpts.skipGlobalDuplicates && syncOpts.globalSkillNames.has(skillName)) return;
  const hasInclude = hasIncludeFilesFilter(upstream);
  const srcSkill = resolveSrcSkillDir({ sourceBase, fallbackBase, skillName, usedRemote, hasInclude });
  if (!fs.existsSync(srcSkill)) return;
  const fallbackSkillDir = path.join(fallbackBase, skillName);
  const destSkill = path.join(targetSkillsDir, skillName);
  if (usedRemote && syncOpts.updateCache) {
    copyDirRecursive(srcSkill, fallbackSkillDir, upstream);
    if (hasInclude) copyLicenseFallbackIfMissing({ destSkill: fallbackSkillDir, tempCloneDir, fallbackSkillDir });
  }
  copyDirRecursive(srcSkill, destSkill, upstream);
  if (hasInclude) copyLicenseFallbackIfMissing({ destSkill, tempCloneDir, fallbackSkillDir });
}

function cleanupTempCloneDir(tempCloneDir, print = defaultPrint) {
  if (!tempCloneDir || !fs.existsSync(tempCloneDir)) return;
  try {
    fs.rmSync(tempCloneDir, { recursive: true, force: true, maxRetries: RM_MAX_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') print(`[WARN] Falha ao limpar temp ${tempCloneDir}: ${String(err)}`);
  }
}

function hasCompleteLocalFallback(fallbackBase, skills) {
  if (!fallbackBase || !fs.existsSync(fallbackBase)) return false;
  return Array.isArray(skills) && skills.length > 0 && skills.every((skillName) => fs.existsSync(path.join(fallbackBase, skillName)));
}

/**
 * Sincroniza um upstream do `sources.manifest.json` para `targetSkillsDir` com suporte a `includeFiles` (GF-05).
 * Usa o snapshot empacotado verificado em `skills/fallback-cache/` por padrão (0 clones remotos redundantes),
 * acionando clone remoto apenas quando `--update-cache`, `--refresh-skills` ou cache local ausente.
 * @param {Record<string, any>} upstream
 * @param {string} targetSkillsDir
 * @param {Record<string, any>} syncOpts
 */
export function syncUpstreamSkills(upstream, targetSkillsDir, syncOpts) {
  const harnessRoot = syncOpts.harnessRoot ?? path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
  const print = syncOpts.print ?? defaultPrint;
  const fallbackBase = path.join(harnessRoot, upstream.fallbackDir ?? '');
  const forceRemote = Boolean(syncOpts.updateCache || syncOpts.refreshSkills);
  const needRemote = forceRemote || !hasCompleteLocalFallback(fallbackBase, upstream.skills);
  const { remoteDir, tempCloneDir } = needRemote
    ? cloneVerifiedRemote(upstream, syncOpts.offline, print)
    : { remoteDir: null, tempCloneDir: null };
  try {
    const sourceBase = remoteDir ?? fallbackBase;
    const usedRemote = Boolean(remoteDir);
    for (const skillName of upstream.skills) {
      syncSingleUpstreamSkill({ upstream, skillName, sourceBase, fallbackBase, tempCloneDir, usedRemote, targetSkillsDir, syncOpts });
    }
  } finally {
    cleanupTempCloneDir(tempCloneDir, print);
  }
}

function hasSiblingMarkdownFiles(dirPath) {
  return fs.readdirSync(dirPath, { withFileTypes: true }).some(
    (entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'SKILL.md'
  );
}

function listSubdirMarkdownRefs(refsDir, subName) {
  const subDir = path.join(refsDir, subName);
  if (!fs.existsSync(subDir)) return [];
  return fs.readdirSync(subDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => `${subName}/${entry.name}`)
    .sort();
}

function resolveConsolidatedRefs(refsDir, subName, preserveSiblings = false) {
  if (fs.existsSync(path.join(refsDir, subName, 'SKILL.md'))) return [`${subName}/SKILL.md`];
  if (fs.existsSync(path.join(refsDir, `${subName}.md`))) return [`${subName}.md`];
  if (preserveSiblings) return listSubdirMarkdownRefs(refsDir, subName);
  return [];
}

function copySubSkillFlat(srcDir, refsDir, subName) {
  const srcMd = path.join(srcDir, 'SKILL.md');
  if (fs.existsSync(srcMd)) copyFileResilient(srcMd, path.join(refsDir, `${subName}.md`));
  for (const subEntry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (subEntry.isDirectory()) {
      copyDirRecursive(path.join(srcDir, subEntry.name), path.join(refsDir, subName, subEntry.name));
    }
  }
}

function moveSubSkillIntoReferences({ targetSkillsDir, refsDir, subName, preserveSiblings = false }) {
  const srcDir = path.join(targetSkillsDir, subName);
  const destMd = path.join(refsDir, `${subName}.md`);
  if (fs.existsSync(srcDir)) {
    if (preserveSiblings && hasSiblingMarkdownFiles(srcDir)) {
      if (fs.existsSync(destMd)) fs.rmSync(destMd, { force: true });
      copyDirRecursive(srcDir, path.join(refsDir, subName));
    } else {
      copySubSkillFlat(srcDir, refsDir, subName);
    }
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
  return resolveConsolidatedRefs(refsDir, subName, preserveSiblings);
}

function upsertHubIndexBlock(hubSkillMd, { heading, refNames, note = '' }) {
  if (refNames.length === 0 || !fs.existsSync(hubSkillMd)) return;
  const current = fs.readFileSync(hubSkillMd, 'utf8');
  const lines = [...new Set(refNames)]
    .sort()
    .map((name) => `- \`references/${name.endsWith('.md') ? name : `${name}.md`}\``)
    .join('\n');
  const noteBlock = note ? `\n\n${note}` : '';
  const block = `<!-- AEGIS-HUB-INDEX:START -->\n## ${heading}\n${lines}${noteBlock}\n<!-- AEGIS-HUB-INDEX:END -->`;
  const updated = current.includes('<!-- AEGIS-HUB-INDEX:START -->')
    ? current.replace(/<!-- AEGIS-HUB-INDEX:START -->[\s\S]*?<!-- AEGIS-HUB-INDEX:END -->/, () => block)
    : `${current.trimEnd()}\n\n${block}\n`;
  if (updated !== current) {
    writeTextResilient(hubSkillMd, updated);
  }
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
    if (moveSubSkillIntoReferences({ targetSkillsDir, refsDir, subName: entry.name }).length > 0) moved.push(entry.name);
  }
  upsertHubIndexBlock(path.join(hubDir, 'SKILL.md'), { heading: 'Estágios Consolidados em `references/`', refNames: moved });
  return moved.sort();
}

/**
 * Consolida as Agent Skills nos Hubs canônicos com índice idempotente e limpeza de skills aposentadas (GF-04, GF-05).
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
    const activeRefs = subSkills.flatMap((sub) =>
      moveSubSkillIntoReferences({ targetSkillsDir, refsDir, subName: sub, preserveSiblings })
    );
    upsertHubIndexBlock(path.join(hubDir, 'SKILL.md'), {
      heading: 'Sub-Skills Consolidadas (`references/`)',
      refNames: activeRefs,
      note: HUB_GUARDRAIL_NOTES[hubName] ?? '',
    });
  }
}

/**
 * Sincroniza todos os upstreams do manifesto e consolida os hubs (exceto quando `--all-skills` ou `--skip-skills`).
 * @param {{ manifest: Record<string, any>; targetSkillsDir: string; opts: Record<string, any>; globalSkillNames: Set<string>; harnessRoot: string; print?: (msg: string) => void }} ctx
 */
export function syncBootstrapSkills({ manifest, targetSkillsDir, opts, globalSkillNames, harnessRoot, print }) {
  if (opts.skipSkills) return;
  for (const upstream of manifest.upstreams ?? []) {
    if (upstream.id === 'hallmark' && !opts.withHallmark && !opts.allSkills) continue;
    syncUpstreamSkills(upstream, targetSkillsDir, { ...opts, globalSkillNames, harnessRoot, print });
  }
  if (!opts.allSkills) consolidateSkillHubs(targetSkillsDir);
}
