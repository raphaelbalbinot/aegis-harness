// @ts-check
/**
 * tests/governance/helpers/git-seed.mjs — Fábrica de Repositórios Git Seed para Testes Rápidos
 *
 * Cria 1 repositório Git base em `os.tmpdir()` (sem hooks nem artefatos efêmeros) e clona via
 * `fs.cpSync` com 0 spawns adicionais de `git.exe`, preservando isolamento total e cleanup resiliente
 * no Windows/NTFS (GF-05).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RM_MAX_RETRIES = 5;
const RM_RETRY_DELAY_MS = 50;

/**
 * Remove diretório temporário com retries contra locks transitórios no Windows/NTFS.
 * @param {string} dirPath
 */
export function removeTempDirSafe(dirPath) {
  if (!dirPath) return;
  fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: RM_MAX_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
}

function writeFilesMap(rootDir, filesMap) {
  for (const [relPath, content] of Object.entries(filesMap)) {
    const absPath = path.join(rootDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, 'utf8');
  }
}

function appendGitIdentityConfig(repoDir, userName, userEmail) {
  const cfgPath = path.join(repoDir, '.git', 'config');
  const snippet = `\n[user]\n\tname = ${userName}\n\temail = ${userEmail}\n`;
  fs.appendFileSync(cfgPath, snippet, 'utf8');
}

/**
 * Cria fábrica reutilizável de clones isolados a partir de um único repositório seed.
 * @param {{ prefix?: string; files?: Record<string, string>; untrackedFiles?: Record<string, string>; commitMessage?: string; userName?: string; userEmail?: string; initialCommit?: boolean }} [options]
 */
export function createGitSeedFactory({
  prefix = 'aegis-git-seed-',
  files = {},
  untrackedFiles = {},
  commitMessage = 'chore: init repo',
  userName = 'Aegis Test',
  userEmail = 'aegis-test@example.com',
  initialCommit = true,
} = {}) {
  /** @type {string | null} */
  let seedDir = null;
  /** @type {string[]} */
  const clonedDirs = [];

  const ensureSeed = () => {
    if (seedDir && fs.existsSync(seedDir)) return seedDir;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    execFileSync('git', ['-c', 'init.defaultBranch=main', 'init'], { cwd: dir, stdio: 'ignore', shell: false });
    appendGitIdentityConfig(dir, userName, userEmail);
    writeFilesMap(dir, files);
    if (initialCommit && Object.keys(files).length > 0) {
      execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore', shell: false });
      execFileSync('git', ['commit', '-m', commitMessage], { cwd: dir, stdio: 'ignore', shell: false });
    }
    writeFilesMap(dir, untrackedFiles);
    seedDir = dir;
    return dir;
  };

  return {
    clone(clonePrefix = 'aegis-git-clone-') {
      const base = ensureSeed();
      const target = fs.mkdtempSync(path.join(os.tmpdir(), clonePrefix));
      fs.cpSync(base, target, { recursive: true, force: true });
      clonedDirs.push(target);
      return target;
    },
    cleanup() {
      for (const dir of clonedDirs.splice(0)) removeTempDirSafe(dir);
      if (seedDir) {
        removeTempDirSafe(seedDir);
        seedDir = null;
      }
    },
  };
}
