#!/usr/bin/env node
/**
 * templates/scripts/audit-repo.mjs — Auditoria Estrutural Multi-OS (CWE-78 & Fence-Break Safe)
 *
 * Gera `scratch/repo_audit_prompt.md` com `execFileSync` (timeout + non-interactive env),
 * diagnóstico explícito de erros (F-18) e cercas dinâmicas anti-fence-break (F-24).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const CMD_TIMEOUT_MS = 15000;
const MIN_FENCE_TICKS = 4;
const EXCLUDED_TREE_RE = /node_modules|\.git|dist|build|\.next|^workspace\/|^scratch\//;
const SAFE_CLI_ENV = {
  ...process.env,
  GH_PROMPT_DISABLED: '1',
  GIT_TERMINAL_PROMPT: '0',
};

function resolveWinNodeCli(cmd, args) {
  if (process.platform !== 'win32' || (cmd !== 'npm' && cmd !== 'npx')) return { bin: cmd, finalArgs: args };
  const cliJs = path.join(path.dirname(process.execPath), 'node_modules', cmd, 'bin', `${cmd}-cli.js`);
  return fs.existsSync(cliJs) ? { bin: process.execPath, finalArgs: [cliJs, ...args] } : { bin: cmd, finalArgs: args };
}

/**
 * Envolve conteúdo arbitrário em cerca Markdown dinâmica imune a injeção de crases (F-24).
 * Exemplo: wrapDynamicFence('a ``` b', 'text')
 * @param {string} rawText
 * @param {string} [lang]
 */
export function wrapDynamicFence(rawText, lang = 'text') {
  const safeBody = String(rawText ?? '');
  const runs = safeBody.match(/`+/g) ?? [];
  const maxRun = runs.reduce((acc, item) => Math.max(acc, item.length), MIN_FENCE_TICKS - 1);
  const fence = '`'.repeat(maxRun + 1);
  return `${fence}${lang}\n${safeBody}\n${fence}`;
}

function runSafeCommand({ cmd, args, cwd, fallbackMessage }) {
  const { bin, finalArgs } = resolveWinNodeCli(cmd, args);
  try {
    const out = execFileSync(bin, finalArgs, {
      cwd,
      encoding: 'utf8',
      timeout: CMD_TIMEOUT_MS,
      env: SAFE_CLI_ENV,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    return out.trim() !== '' ? out.trim() : fallbackMessage;
  } catch (err) {
    const errObj = /** @type {{ stdout?: string; stderr?: string; status?: number; message?: string }} */ (err ?? {});
    const stdOut = String(errObj.stdout ?? '').trim();
    const stdErr = String(errObj.stderr ?? '').trim();
    if (stdOut || stdErr) {
      return `[Falha exit=${errObj.status ?? 'err'}]\n${[stdOut, stdErr].filter(Boolean).join('\n')}`;
    }
    return fallbackMessage;
  }
}

function collectRepoTree(root) {
  const raw = runSafeCommand({ cmd: 'git', args: ['ls-files'], cwd: root, fallbackMessage: '' });
  if (!raw || raw.startsWith('[Falha')) return 'Git não inicializado ou falha ao listar arquivos.';
  return raw.split(/\r?\n/).filter((f) => f && !EXCLUDED_TREE_RE.test(f)).join('\n');
}

function readWorkspaceManifests(root) {
  const candidates = ['package.json', 'frontend/package.json', 'backend/package.json', 'pyproject.toml', 'composer.json', 'go.mod', 'Cargo.toml'];
  const chunks = [];
  for (const rel of candidates) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) chunks.push(`// ${rel}\n${fs.readFileSync(abs, 'utf8')}`);
  }
  return chunks.length > 0 ? chunks.join('\n\n') : '// Nenhum manifesto encontrado';
}

function runOptionalPackageScript(root, subDir, scriptName) {
  const dir = subDir ? path.join(root, subDir) : root;
  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) return 'Não aplicável';
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (!pkg.scripts?.[scriptName]) return `Script "${scriptName}" ausente em ${subDir || '.'}/package.json`;
  const args = subDir ? ['run', scriptName, '--prefix', subDir] : ['run', scriptName];
  return runSafeCommand({ cmd: 'npm', args, cwd: root, fallbackMessage: 'OK (sem saída)' });
}

function runRepoGuardrailChecks(root) {
  const depTarget = fs.existsSync(path.join(root, 'src')) ? 'src' : '.';
  const depCfg = ['.dependency-cruiser.cjs', '.dependency-cruiser.js'].find((f) => fs.existsSync(path.join(root, f)));
  const depCruiserContent = depCfg
    ? runSafeCommand({ cmd: 'npx', args: ['depcruise', '--config', depCfg, depTarget], cwd: root, fallbackMessage: 'Sem violações reportadas.' })
    : 'Não configurado (.dependency-cruiser.cjs ausente)';
  const tscRoot = runOptionalPackageScript(root, '', 'typecheck');
  const tscFront = runOptionalPackageScript(root, 'frontend', 'typecheck');
  const tscBack = runOptionalPackageScript(root, 'backend', 'typecheck');
  const astOut = runOptionalPackageScript(root, '', 'ast:scan');
  const knipOut = runOptionalPackageScript(root, '', 'audit:dead-code');

  return {
    depCruiserContent,
    tscContent: [`Root: ${tscRoot}`, `Frontend: ${tscFront}`, `Backend: ${tscBack}`].join('\n'),
    guardrailsContent: `// ast-grep:\n${astOut}\n\n// knip:\n${knipOut}`,
  };
}

function readArchitectureHeadings(root) {
  const found = ['ARCHITECTURE.md', 'architecture.md'].map((n) => path.join(root, 'docs', n)).find((p) => fs.existsSync(p));
  if (!found) return 'Arquivo docs/ARCHITECTURE.md não encontrado.';
  const headings = fs.readFileSync(found, 'utf8').split(/\r?\n/).filter((line) => /^#{1,3}\s+/.test(line));
  return headings.length > 0 ? headings.join('\n') : 'Sem cabeçalhos detectados.';
}

function buildRepoAuditPromptText(sections) {
  return [
    'Papel: Arquiteto de Software e Auditor de Segurança Sênior.',
    'Contexto: Auditoria estrutural e arquitetural do repositório (Aegis Engineering Harness).',
    '',
    '0. Panorama Incremental (Issues Abertas e Índice Arquitetural):',
    wrapDynamicFence(sections.openIssuesContent, 'text'),
    wrapDynamicFence(sections.archOutlineContent, 'text'),
    '',
    '1. Árvore de arquivos do repositório:',
    wrapDynamicFence(sections.treeContent, 'text'),
    '',
    '2. Manifestos do Projeto:',
    wrapDynamicFence(sections.manifestsContent, 'json'),
    '',
    '3. Relatório de Fronteiras / Dependency-Cruiser:',
    wrapDynamicFence(sections.depCruiserContent, 'text'),
    '',
    '4. Verificação de Tipos:',
    wrapDynamicFence(sections.tscContent, 'text'),
    '',
    '5. Guardrails Sintáticos (ast-grep) e Código Morto (Knip):',
    wrapDynamicFence(sections.guardrailsContent, 'text'),
    '',
    'Objetivo: Aponte desvios estruturais como "Propostas de Novas Issues Atômicas" com Gherkin. Se íntegro, responda "APROVADO".',
  ].join('\n');
}

/**
 * Gera o dossiê completo de auditoria estrutural em `scratch/repo_audit_prompt.md` e `scratch/audit_prompt.md`.
 * Exemplo: generateRepoAuditDossier({ root: process.cwd() });
 * @param {{ root?: string }} [options]
 */
export function generateRepoAuditDossier(options = {}) {
  const root = options.root ?? process.cwd();
  const checks = runRepoGuardrailChecks(root);
  const prompt = buildRepoAuditPromptText({
    openIssuesContent: runSafeCommand({ cmd: 'gh', args: ['issue', 'list', '--state', 'open', '--limit', '30'], cwd: root, fallbackMessage: 'Nenhuma issue aberta listada no momento.' }),
    archOutlineContent: readArchitectureHeadings(root),
    treeContent: collectRepoTree(root),
    manifestsContent: readWorkspacePackageManifestsCompat(root),
    depCruiserContent: checks.depCruiserContent,
    tscContent: checks.tscContent,
    guardrailsContent: checks.guardrailsContent,
  });

  const scratchDir = path.join(root, 'scratch');
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.writeFileSync(path.join(scratchDir, 'repo_audit_prompt.md'), prompt, 'utf8');
  fs.writeFileSync(path.join(scratchDir, 'audit_prompt.md'), prompt, 'utf8');
  return prompt;
}

function readWorkspacePackageManifestsCompat(root) {
  return readWorkspaceManifests(root);
}

function parseAuditCliArgs(argv) {
  /** @type {{ root?: string }} */
  const parsed = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) parsed.root = argv[++i];
  }
  return parsed;
}

function runSafeCommandAsync({ cmd, args, cwd, fallbackMessage }) {
  const { bin, finalArgs } = resolveWinNodeCli(cmd, args);
  return new Promise((resolve) => {
    execFile(bin, finalArgs, { cwd, encoding: 'utf8', timeout: CMD_TIMEOUT_MS, env: SAFE_CLI_ENV, shell: false }, (err, stdout, stderr) => {
      if (!err) {
        resolve(String(stdout ?? '').trim() || fallbackMessage);
        return;
      }
      const stdOut = String(stdout ?? '').trim();
      const stdErr = String(stderr ?? '').trim();
      if (stdOut || stdErr) {
        const code = /** @type {{ code?: number | string }} */ (err).code ?? 'err';
        resolve(`[Falha exit=${code}]\n${[stdOut, stdErr].filter(Boolean).join('\n')}`);
        return;
      }
      resolve(fallbackMessage);
    });
  });
}

function runOptionalPackageScriptAsync(root, subDir, scriptName) {
  const dir = subDir ? path.join(root, subDir) : root;
  const pkgPath = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgPath)) return Promise.resolve('Não aplicável');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  if (!pkg.scripts?.[scriptName]) return Promise.resolve(`Script "${scriptName}" ausente em ${subDir || '.'}/package.json`);
  const args = subDir ? ['run', scriptName, '--prefix', subDir] : ['run', scriptName];
  return runSafeCommandAsync({ cmd: 'npm', args, cwd: root, fallbackMessage: 'OK (sem saída)' });
}

/**
 * Versão assíncrona paralela de `generateRepoAuditDossier`.
 * @param {{ root?: string }} [options]
 */
export async function generateRepoAuditDossierAsync(options = {}) {
  const root = options.root ?? process.cwd();
  const depTarget = fs.existsSync(path.join(root, 'src')) ? 'src' : '.';
  const depCfg = ['.dependency-cruiser.cjs', '.dependency-cruiser.js'].find((f) => fs.existsSync(path.join(root, f)));
  const [openIssuesContent, rawTree, depCruiserContent, tscRoot, tscFront, tscBack, astOut, knipOut] = await Promise.all([
    runSafeCommandAsync({ cmd: 'gh', args: ['issue', 'list', '--state', 'open', '--limit', '30'], cwd: root, fallbackMessage: 'Nenhuma issue aberta listada no momento.' }),
    runSafeCommandAsync({ cmd: 'git', args: ['ls-files'], cwd: root, fallbackMessage: '' }),
    depCfg
      ? runSafeCommandAsync({ cmd: 'npx', args: ['depcruise', '--config', depCfg, depTarget], cwd: root, fallbackMessage: 'Sem violações reportadas.' })
      : Promise.resolve('Não configurado (.dependency-cruiser.cjs ausente)'),
    runOptionalPackageScriptAsync(root, '', 'typecheck'),
    runOptionalPackageScriptAsync(root, 'frontend', 'typecheck'),
    runOptionalPackageScriptAsync(root, 'backend', 'typecheck'),
    runOptionalPackageScriptAsync(root, '', 'ast:scan'),
    runOptionalPackageScriptAsync(root, '', 'audit:dead-code'),
  ]);
  const treeContent = !rawTree || rawTree.startsWith('[Falha')
    ? 'Git não inicializado ou falha ao listar arquivos.'
    : rawTree.split(/\r?\n/).filter((f) => f && !EXCLUDED_TREE_RE.test(f)).join('\n');
  const prompt = buildRepoAuditPromptText({
    openIssuesContent,
    archOutlineContent: readArchitectureHeadings(root),
    treeContent,
    manifestsContent: readWorkspacePackageManifestsCompat(root),
    depCruiserContent,
    tscContent: [`Root: ${tscRoot}`, `Frontend: ${tscFront}`, `Backend: ${tscBack}`].join('\n'),
    guardrailsContent: `// ast-grep:\n${astOut}\n\n// knip:\n${knipOut}`,
  });

  const scratchDir = path.join(root, 'scratch');
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.writeFileSync(path.join(scratchDir, 'repo_audit_prompt.md'), prompt, 'utf8');
  fs.writeFileSync(path.join(scratchDir, 'audit_prompt.md'), prompt, 'utf8');
  return prompt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await generateRepoAuditDossierAsync(parseAuditCliArgs(process.argv.slice(2)));
  process.stdout.write(`${JSON.stringify({ event: 'repo_audit_generated', output: 'scratch/repo_audit_prompt.md' })}\n`);
}
