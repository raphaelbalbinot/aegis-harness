// @ts-check
/**
 * .opencode/plugins/aegis-hook-guard.mjs — Adaptador Fino Nativo OpenCode para o Aegis Hook Guard
 *
 * Intercepta `tool.execute.before` (incluindo `write`, `edit`, `multiedit`, `patch`, `bash`, `shell`)
 * e delega 100% da normalização e decisão determinística para `.agents/scripts/aegis-hook-guard.mjs`
 * (com fallback em `.agent/scripts/`, `scripts/` e `templates/scripts/aegis-hook-guard.mjs`, fail-closed).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const INTERCEPTED_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'patch',
  'write_file',
  'edit_file',
  'multi_edit_file',
  'bash',
  'shell',
  'run_command',
]);

const GUARD_CANDIDATES = [
  path.join('.agents', 'scripts', 'aegis-hook-guard.mjs'),
  path.join('.agent', 'scripts', 'aegis-hook-guard.mjs'),
  path.join('scripts', 'aegis-hook-guard.mjs'),
  path.join('templates', 'scripts', 'aegis-hook-guard.mjs'),
];

/**
 * Resolve o motor `aegis-hook-guard.mjs` em ordem de prioridade (.agents -> .agent -> scripts -> templates/scripts).
 * Lança erro fail-closed se nenhum candidato existir.
 * @param {string} repoRoot
 * @returns {string}
 */
function resolveGuardScriptPath(repoRoot) {
  for (const relPath of GUARD_CANDIDATES) {
    const absPath = path.resolve(repoRoot, relPath);
    if (fs.existsSync(absPath)) return absPath;
  }
  throw new Error(
    `AegisHookGuardPlugin fail-closed: script ausente em ${repoRoot} (esperado .agents/scripts/aegis-hook-guard.mjs, .agent/scripts/aegis-hook-guard.mjs, scripts/aegis-hook-guard.mjs ou templates/scripts/aegis-hook-guard.mjs).`,
  );
}

/**
 * Empacota o evento `tool.execute.before` do OpenCode no contrato nativo `{ host: 'opencode', cwd, input, output }`.
 * Exemplo: const payload = buildOpenCodeHookPayload(process.cwd(), { tool: 'write' }, { args: { filePath: 'a.ts', content: '' } });
 * @param {string} cwd
 * @param {{ tool?: string }} input
 * @param {{ args?: Record<string, any> }} output
 */
export function buildOpenCodeHookPayload(cwd, input, output) {
  const rawTool = String(input?.tool ?? '').toLowerCase();
  if (!INTERCEPTED_TOOLS.has(rawTool)) return null;
  return { host: 'opencode', cwd, input: input ?? {}, output: output ?? {} };
}

/**
 * Plugin oficial OpenCode com resolução prioritária e verificação fail-closed do Hook Guard.
 * Exemplo: const plugin = await AegisHookGuardPlugin({ directory: process.cwd() });
 * @param {{ directory?: string }} [ctx]
 */
export const AegisHookGuardPlugin = async ({ directory } = {}) => {
  const repoRoot = directory ?? process.cwd();
  const guardPath = resolveGuardScriptPath(repoRoot);
  const { evaluatePreToolUseHook } = await import(pathToFileURL(guardPath).href);

  return {
    'tool.execute.before': async (input, output) => {
      const payload = buildOpenCodeHookPayload(repoRoot, input, output);
      if (!payload) return;
      const decisionResult = evaluatePreToolUseHook(payload);
      if (decisionResult?.decision === 'deny') {
        throw new Error(decisionResult.reason ?? 'Ação bloqueada pelo Aegis Hook Guard.');
      }
    },
  };
};

export default AegisHookGuardPlugin;
