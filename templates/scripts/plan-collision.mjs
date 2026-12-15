#!/usr/bin/env node
/**
 * templates/scripts/plan-collision.mjs
 *
 * Radar determinístico de colisão de arquivos entre Implementation Plans paralelos
 * e Hard Sandbox de Whitelist (GF-01) para fatias concorrentes do Grafo DAG.
 * Persiste o estado atomicamente em `<gitDir>/active-plans.json` ancorado ao `HEAD`.
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listDirtyRelPaths,
  readHeadShaOrUnborn,
  readJsonSafe,
  resolveGitDirs,
  writeJsonAtomic,
} from './aegis-runtime-core.mjs';

function resolveRegistryPath(rootDir) {
  const baseDir = path.resolve(rootDir ?? process.cwd());
  const dotGit = path.join(baseDir, '.git');
  if (!fs.existsSync(dotGit)) {
    return path.join(dotGit, 'active-plans.json');
  }
  const { gitDir } = resolveGitDirs(baseDir);
  return path.join(gitDir, 'active-plans.json');
}

/**
 * Normaliza caminhos de arquivo para barras POSIX relativas à raiz do repositório.
 * Exemplo: normalizeFilePath('frontend\\src\\a.ts') === 'frontend/src/a.ts'
 * @param {string} rawPath
 * @param {string} [rootDir]
 * @returns {string}
 */
export function normalizeFilePath(rawPath, rootDir = process.cwd()) {
  const cleanedRaw = String(rawPath).replace(/^"+|"+$/g, '').trim();
  const rel = path.isAbsolute(cleanedRaw) ? path.relative(rootDir, cleanedRaw) : cleanedRaw;
  return rel.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

/**
 * Carrega o registro de planos e fatias de `<gitDir>/active-plans.json`.
 * Exemplo: const state = loadActivePlans();
 * @param {string} [registryFile]
 * @returns {{ plans: Record<string, any>; slices: Record<string, any> }}
 */
export function loadActivePlans(registryFile = resolveRegistryPath()) {
  const parsed = readJsonSafe(registryFile, null);
  if (!parsed || typeof parsed !== 'object') {
    return { plans: {}, slices: {} };
  }
  return {
    plans: parsed.plans && typeof parsed.plans === 'object' ? { ...parsed.plans } : {},
    slices: parsed.slices && typeof parsed.slices === 'object' ? { ...parsed.slices } : {},
  };
}

/**
 * Salva atomicamente o registro de planos e fatias em `<gitDir>/active-plans.json`.
 * Exemplo: saveActivePlans({ plans: {}, slices: {} });
 * @param {{ plans: Record<string, any>; slices?: Record<string, any> }} state
 * @param {string} [registryFile]
 */
export function saveActivePlans(state, registryFile = resolveRegistryPath()) {
  writeJsonAtomic(registryFile, {
    plans: state.plans ?? {},
    slices: state.slices ?? {},
  });
}

function pruneHeadMismatchedSlices(slicesMap, currentHead) {
  /** @type {Record<string, any>} */
  const retained = {};
  for (const [id, entry] of Object.entries(slicesMap ?? {})) {
    if (!entry || typeof entry !== 'object') continue;
    if ((entry.headSha ?? currentHead) === currentHead) {
      retained[id] = entry;
    }
  }
  return retained;
}

function pruneVerifiedAndStaleSlices(slicesMap, currentHead) {
  /** @type {Record<string, any>} */
  const retained = {};
  for (const [id, entry] of Object.entries(slicesMap ?? {})) {
    if (!entry || typeof entry !== 'object') continue;
    const sameHead = (entry.headSha ?? currentHead) === currentHead;
    if (sameHead && entry.status !== 'verified') {
      retained[id] = entry;
    }
  }
  return retained;
}

/**
 * Detecta colisões de arquivos entre a issue atual e os demais planos ativos.
 * Exemplo: const result = detectCollisions('51', ['frontend/src/a.ts'], state);
 * @param {string} issueId
 * @param {string[]} files
 * @param {{ plans: Record<string, { issue: string; files: string[]; updatedAt: string }> }} state
 * @returns {{ hasCollision: boolean; collisions: Array<{ otherIssue: string; overlappingFiles: string[] }> }}
 */
export function detectCollisions(issueId, files, state) {
  const normalizedTarget = new Set(files.map((f) => normalizeFilePath(f)).filter(Boolean));
  const collisions = [];
  for (const [otherIssue, plan] of Object.entries(state.plans ?? {})) {
    if (String(otherIssue) === String(issueId)) continue;
    const overlappingFiles = (plan.files ?? []).filter((f) => normalizedTarget.has(normalizeFilePath(f)));
    if (overlappingFiles.length > 0) {
      collisions.push({ otherIssue, overlappingFiles });
    }
  }
  return { hasCollision: collisions.length > 0, collisions };
}

function getDirtyNormalizedPaths(rootDir) {
  return listDirtyRelPaths(rootDir)
    .map((relPath) => normalizeFilePath(relPath, rootDir))
    .filter(Boolean);
}

function buildSingleFileSnapshot(rootDir, relPath) {
  const absPath = path.resolve(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return { existed: false, sha256: null, contentBase64: null };
  }
  const buf = fs.readFileSync(absPath);
  return {
    existed: true,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    contentBase64: buf.toString('base64'),
  };
}

/**
 * Registra o baseline criptográfico (SHA-256 + Base64) ancorado ao `HEAD` antes de uma fatia DAG (GF-01).
 * Exemplo: snapshotSliceBaseline({ sliceId: 'F1', allowedFiles: ['src/a.ts'] });
 * @param {{ sliceId: string; allowedFiles?: string[]; rootDir?: string }} options
 */
export function snapshotSliceBaseline({ sliceId, allowedFiles = [], rootDir = process.cwd() }) {
  const registryFile = resolveRegistryPath(rootDir);
  const state = loadActivePlans(registryFile);
  const currentHead = readHeadShaOrUnborn(rootDir);
  const prunedSlices = pruneHeadMismatchedSlices(state.slices, currentHead);
  const normalizedAllowed = allowedFiles.map((f) => normalizeFilePath(f, rootDir)).filter(Boolean);
  const relevantFiles = Array.from(new Set([...getDirtyNormalizedPaths(rootDir), ...normalizedAllowed]));

  /** @type {Record<string, { existed: boolean; sha256: string | null; contentBase64: string | null }>} */
  const baselineFiles = {};
  for (const relPath of relevantFiles) {
    baselineFiles[relPath] = buildSingleFileSnapshot(rootDir, relPath);
  }
  const sliceRecord = {
    sliceId,
    status: 'active',
    headSha: currentHead,
    allowedFiles: normalizedAllowed,
    baselineFiles,
    createdAt: new Date().toISOString(),
  };
  saveActivePlans({ plans: state.plans, slices: { ...prunedSlices, [sliceId]: sliceRecord } }, registryFile);
  return sliceRecord;
}

function collectVerifiedSiblingIndex({ slicesMap, sliceId, currentHead }) {
  /** @type {Map<string, { expectedSha: string | null; snapshot: { existed: boolean; sha256: string | null; contentBase64: string | null } | null }>} */
  const verifiedIndex = new Map();
  for (const [otherId, otherSlice] of Object.entries(slicesMap)) {
    if (otherId === sliceId || !otherSlice || otherSlice.status !== 'verified') continue;
    if ((otherSlice.headSha ?? currentHead) !== currentHead) continue;
    const hashes = otherSlice.verifiedFileHashes ?? {};
    const snapshots = otherSlice.verifiedSnapshots ?? {};
    for (const [relPath, expectedSha] of Object.entries(hashes)) {
      verifiedIndex.set(relPath, { expectedSha, snapshot: snapshots[relPath] ?? null });
    }
  }
  return verifiedIndex;
}

function matchesVerifiedSiblingHash(rootDir, relPath, verifiedEntry) {
  if (!verifiedEntry) return false;
  const absPath = path.resolve(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return verifiedEntry.expectedSha === null;
  }
  if (verifiedEntry.expectedSha === null) return false;
  const currentSha = crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
  return currentSha === verifiedEntry.expectedSha;
}

function isFileModifiedSinceBaseline({ rootDir, relPath, baselineFiles, dirtySet }) {
  const baseEntry = baselineFiles[relPath];
  if (!baseEntry) {
    return dirtySet.has(relPath);
  }
  const absPath = path.resolve(rootDir, relPath);
  if (!fs.existsSync(absPath)) {
    return Boolean(baseEntry.existed);
  }
  const currentSha = crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
  return currentSha !== baseEntry.sha256;
}

function revertFromBaselineSnapshot(absPath, baseEntry) {
  if (baseEntry.existed && baseEntry.contentBase64 !== null) {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, Buffer.from(baseEntry.contentBase64, 'base64'));
  } else if (!baseEntry.existed && fs.existsSync(absPath)) {
    fs.unlinkSync(absPath);
  }
}

function revertSingleUnauthorizedFile(rootDir, relPath, baseEntry) {
  const realRoot = fs.realpathSync(rootDir);
  const absPath = path.resolve(realRoot, relPath);
  const relativeToRoot = path.relative(realRoot, absPath);
  if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) return;
  if (fs.existsSync(absPath) && fs.lstatSync(absPath).isSymbolicLink()) return;
  if (baseEntry) {
    revertFromBaselineSnapshot(absPath, baseEntry);
    return;
  }
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', '--', relPath], { cwd: rootDir, stdio: 'ignore', shell: false });
    execFileSync('git', ['checkout', 'HEAD', '--', relPath], { cwd: rootDir, stdio: 'ignore', shell: false });
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'untracked_revert_unlink', relPath, error: String(err) })}\n`);
    }
    if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
  }
}

function buildVerifiedFileState(rootDir, allowedFiles) {
  /** @type {Record<string, string | null>} */
  const verifiedFileHashes = {};
  /** @type {Record<string, { existed: boolean; sha256: string | null; contentBase64: string | null }>} */
  const verifiedSnapshots = {};
  for (const relPath of allowedFiles) {
    const snap = buildSingleFileSnapshot(rootDir, relPath);
    verifiedFileHashes[relPath] = snap.existed ? snap.sha256 : null;
    verifiedSnapshots[relPath] = snap;
  }
  return { verifiedFileHashes, verifiedSnapshots };
}

function buildVerifiedSliceRecord({ rootDir, sliceEntry, normalizedExtra, currentHead }) {
  const mergedAllowed = Array.from(new Set([...(sliceEntry.allowedFiles ?? []), ...normalizedExtra]));
  const { verifiedFileHashes, verifiedSnapshots } = buildVerifiedFileState(rootDir, mergedAllowed);
  return {
    sliceId: sliceEntry.sliceId,
    status: 'verified',
    headSha: sliceEntry.headSha ?? currentHead,
    allowedFiles: mergedAllowed,
    verifiedFileHashes,
    verifiedSnapshots,
    baselineFiles: {},
    createdAt: sliceEntry.createdAt,
    verifiedAt: new Date().toISOString(),
  };
}

function revertUnauthorizedList({ rootDir, unauthorizedFiles, verifiedSiblings, baselineFiles }) {
  const reverted = [];
  for (const relPath of unauthorizedFiles) {
    const restoreEntry = verifiedSiblings.get(relPath)?.snapshot ?? baselineFiles[relPath];
    revertSingleUnauthorizedFile(rootDir, relPath, restoreEntry);
    reverted.push(relPath);
  }
  return reverted;
}

/**
 * Verifica o confinamento de arquivos pós-execução de uma fatia DAG com isolamento estrito intra-onda (GF-01, ACH-03).
 * Exemplo: verifySliceWhitelist({ sliceId: 'F1', revertUnauthorized: true });
 * @param {{ sliceId: string; allowedFiles?: string[]; revertUnauthorized?: boolean; rootDir?: string }} options
 */
export function verifySliceWhitelist({ sliceId, allowedFiles = [], revertUnauthorized = false, rootDir = process.cwd() }) {
  const registryFile = resolveRegistryPath(rootDir);
  const state = loadActivePlans(registryFile);
  const sliceEntry = state.slices[sliceId];
  if (!sliceEntry) return { ok: false, sliceId, unauthorizedFiles: [], reverted: [], error: 'Slice not found' };
  const currentHead = readHeadShaOrUnborn(rootDir);
  const sameHeadSlices = pruneHeadMismatchedSlices(state.slices, currentHead);
  const normalizedExtra = allowedFiles.map((f) => normalizeFilePath(f, rootDir)).filter(Boolean);
  const ownAllowed = new Set([...(sliceEntry.allowedFiles ?? []), ...normalizedExtra]);
  const verifiedSiblings = collectVerifiedSiblingIndex({ slicesMap: sameHeadSlices, sliceId, currentHead });
  const dirtyFiles = getDirtyNormalizedPaths(rootDir);
  const dirtySet = new Set(dirtyFiles);
  const baselineFiles = sliceEntry.baselineFiles ?? {};
  const filesToCheck = Array.from(new Set([...dirtyFiles, ...Object.keys(baselineFiles), ...verifiedSiblings.keys()]));
  const unauthorizedFiles = filesToCheck.filter(
    (relPath) => !ownAllowed.has(relPath)
      && isFileModifiedSinceBaseline({ rootDir, relPath, baselineFiles, dirtySet })
      && !matchesVerifiedSiblingHash(rootDir, relPath, verifiedSiblings.get(relPath)),
  );
  const reverted = revertUnauthorized ? revertUnauthorizedList({ rootDir, unauthorizedFiles, verifiedSiblings, baselineFiles }) : [];
  const ok = unauthorizedFiles.length === 0;
  if (ok || revertUnauthorized) {
    const record = buildVerifiedSliceRecord({ rootDir, sliceEntry, normalizedExtra, currentHead });
    saveActivePlans({ plans: state.plans, slices: { ...sameHeadSlices, [sliceId]: record } }, registryFile);
  }
  return { ok, sliceId, unauthorizedFiles, reverted };
}

/**
 * Registra um plano ativo para `issue` e poda automaticamente fatias já verificadas ou de outro `HEAD`.
 * Exemplo: registerPlanScope({ issue: '42', files: ['src/a.ts'] });
 * @param {{ issue: string; files: string[]; rootDir?: string }} options
 */
export function registerPlanScope({ issue, files, rootDir = process.cwd() }) {
  const registryFile = resolveRegistryPath(rootDir);
  const state = loadActivePlans(registryFile);
  const currentHead = readHeadShaOrUnborn(rootDir);
  const prunedSlices = pruneVerifiedAndStaleSlices(state.slices, currentHead);
  const normalizedFiles = files.map((f) => normalizeFilePath(f, rootDir)).filter(Boolean);
  const report = detectCollisions(issue, normalizedFiles, state);
  if (!report.hasCollision) {
    const nextPlans = {
      ...state.plans,
      [issue]: { issue, files: normalizedFiles, updatedAt: new Date().toISOString() },
    };
    saveActivePlans({ plans: nextPlans, slices: prunedSlices }, registryFile);
  }
  return report;
}

/**
 * Libera o plano de `issue` e poda automaticamente fatias verificadas ou de outro `HEAD`.
 * Exemplo: releasePlanScope({ issue: '42' });
 * @param {{ issue: string; rootDir?: string }} options
 */
export function releasePlanScope({ issue, rootDir = process.cwd() }) {
  const registryFile = resolveRegistryPath(rootDir);
  const state = loadActivePlans(registryFile);
  const currentHead = readHeadShaOrUnborn(rootDir);
  const nextPlans = { ...state.plans };
  delete nextPlans[issue];
  const prunedSlices = pruneVerifiedAndStaleSlices(state.slices, currentHead);
  saveActivePlans({ plans: nextPlans, slices: prunedSlices }, registryFile);
  return { action: 'release', issue, released: true };
}

function parseArgs(argv) {
  const action = argv[2] ?? 'list';
  let issue = '';
  let slice = '';
  let revertUnauthorized = false;
  let rootDir = process.cwd();
  const files = [];

  for (let idx = 3; idx < argv.length; idx += 1) {
    const arg = argv[idx];
    if (arg === '--issue' && argv[idx + 1]) issue = String(argv[++idx]).replace(/^#/, '');
    else if (arg === '--slice' && argv[idx + 1]) slice = String(argv[++idx]);
    else if (arg === '--root' && argv[idx + 1]) rootDir = path.resolve(argv[++idx]);
    else if (arg === '--revert-unauthorized') revertUnauthorized = true;
    else if (arg === '--files' && argv[idx + 1]) {
      files.push(...argv[++idx].split(',').map((part) => normalizeFilePath(part, rootDir)).filter(Boolean));
    }
  }
  return { action, issue, slice, revertUnauthorized, rootDir, files: Array.from(new Set(files)) };
}

function formatCollisionBanner(report) {
  if (!report.hasCollision) {
    return '🟢 ZERO COLISÃO PARALELA: Nenhum arquivo deste plano colide com planos ativos em outras conversas.';
  }
  const summary = report.collisions.map((c) => `Issue #${c.otherIssue} (${c.overlappingFiles.join(', ')})`).join('; ');
  return `⚠️ ALERTA DE COLISÃO PARALELA: Conflito com ${summary}`;
}

function handleRegisterOrCheckCli({ action, issue, files, rootDir }) {
  if (!issue) {
    process.stderr.write('Erro: informe --issue <ID>\n');
    process.exit(1);
  }
  const report = action === 'register'
    ? registerPlanScope({ issue, files, rootDir })
    : detectCollisions(issue, files, loadActivePlans(resolveRegistryPath(rootDir)));
  const payload = {
    action,
    issue,
    registeredFiles: files,
    hasCollision: report.hasCollision,
    collisions: report.collisions,
    statusBanner: formatCollisionBanner(report),
  };
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  if (report.hasCollision) process.exit(1);
}

function handleSliceCliAction({ action, slice, files, revertUnauthorized, rootDir }) {
  if (!slice) {
    process.stderr.write('Erro: informe --slice <ID>\n');
    process.exit(1);
  }
  if (action === 'snapshot-slice') {
    const snap = snapshotSliceBaseline({ sliceId: slice, allowedFiles: files, rootDir });
    process.stdout.write(`${JSON.stringify(snap, null, 2)}\n`);
    return;
  }
  const res = verifySliceWhitelist({ sliceId: slice, allowedFiles: files, revertUnauthorized, rootDir });
  process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
  if (!res.ok) process.exit(1);
}

function runCli() {
  const parsed = parseArgs(process.argv);
  if (parsed.action === 'register' || parsed.action === 'check') {
    handleRegisterOrCheckCli(parsed);
    return;
  }
  if (parsed.action === 'release') {
    if (!parsed.issue) {
      process.stderr.write('Erro: informe --issue <ID>\n');
      process.exit(1);
    }
    process.stdout.write(`${JSON.stringify(releasePlanScope({ issue: parsed.issue, rootDir: parsed.rootDir }), null, 2)}\n`);
    return;
  }
  if (parsed.action === 'snapshot-slice' || parsed.action === 'verify-slice') {
    handleSliceCliAction(parsed);
    return;
  }
  process.stdout.write(`${JSON.stringify(loadActivePlans(resolveRegistryPath(parsed.rootDir)), null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runCli();
}
