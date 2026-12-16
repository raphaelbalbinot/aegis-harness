#!/usr/bin/env node
// @ts-check
/**
 * scripts/dogfood-skills.mjs — Hidrata os 15 Hub-Skills em `.agents/skills/` no próprio `aegis-harness`
 *
 * Usa o snapshot offline auditado (`skills/sovereign/` + `skills/fallback-cache/`) sem duplicar
 * 10 MB no Git (`.agents/skills/` permanece no `.gitignore`), garantindo 100% de dogfooding local.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installGitPostCommitHook, installGitPreCommitHook } from '../bin/lib/git-hooks.mjs';
import { syncBootstrapSkills } from '../bin/lib/skill-sync.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_HARNESS_ROOT = path.resolve(__dirname, '..');

/**
 * @param {string} message
 */
function defaultPrint(message) {
  process.stdout.write(`${message}\n`);
}

function cleanDogfoodRepoHygiene(harnessRoot) {
  const residuals = [path.join(harnessRoot, 'templates', '.git'), path.join(harnessRoot, 'bin', '__pycache__')];
  for (const target of residuals) {
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
  }
  if (fs.existsSync(path.join(harnessRoot, '.git'))) {
    installGitPreCommitHook(harnessRoot, { force: false, upgrade: true });
    installGitPostCommitHook(harnessRoot, { force: false, upgrade: true });
  }
}

/**
 * Consolida os 15 Hub-Skills do `aegis-harness` em `targetSkillsDir` em modo offline.
 * Exemplo: hydrateDogfoodSkills({ harnessRoot: process.cwd() });
 * @param {{ harnessRoot?: string; targetSkillsDir?: string; print?: (msg: string) => void }} [options]
 */
export function hydrateDogfoodSkills({
  harnessRoot = DEFAULT_HARNESS_ROOT,
  targetSkillsDir = path.join(harnessRoot, '.agents', 'skills'),
  print = defaultPrint,
} = {}) {
  cleanDogfoodRepoHygiene(harnessRoot);
  const manifestPath = path.join(harnessRoot, 'sources.manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  fs.mkdirSync(targetSkillsDir, { recursive: true });
  syncBootstrapSkills({
    manifest,
    targetSkillsDir,
    opts: { offline: true, skipSkills: false, refreshSkills: false, updateCache: false, skipGlobalDuplicates: false, allSkills: false, withHallmark: true },
    globalSkillNames: new Set(),
    harnessRoot,
    print,
  });
  const hubs = fs.readdirSync(targetSkillsDir).filter((name) => fs.statSync(path.join(targetSkillsDir, name)).isDirectory()).sort();
  const relTarget = path.relative(harnessRoot, targetSkillsDir);
  const displayTarget = relTarget.length > 0 ? relTarget : targetSkillsDir;
  print(`🛡️  [dogfood:skills] ${hubs.length} Hub-Skills hidratados em ${displayTarget}`);
  return { hubs, targetSkillsDir };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  hydrateDogfoodSkills();
}
