// @ts-check
/**
 * .opencode/plugins/aegis-hook-guard.mjs — Adaptador Nativo OpenCode para o Aegis Hook Guard
 *
 * Intercepta `tool.execute.before` (incluindo `write`, `edit`, `multiedit`, `patch`, `bash`)
 * e delega 100% da lógica determinística para `.agents/scripts/aegis-hook-guard.mjs` (com fallback
 * em `.agent/scripts/`, `scripts/` e `templates/scripts/aegis-hook-guard.mjs`, fail-closed se ausente).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HEADER_LINE_LIMIT = 5;
const DRAFT_HEADER_RE = /^\s*(?:Status:\s*DRAFT\b|RequestFeedback:\s*false\b|<!--\s*(?:aegis-)?draft\s*-->)/i;
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'patch', 'write_file', 'edit_file', 'multi_edit_file']);
const SHELL_TOOLS = new Set(['bash', 'shell', 'run_command']);
const GUARD_CANDIDATES = [
  path.join('.agents', 'scripts', 'aegis-hook-guard.mjs'),
  path.join('.agent', 'scripts', 'aegis-hook-guard.mjs'),
  path.join('scripts', 'aegis-hook-guard.mjs'),
  path.join('templates', 'scripts', 'aegis-hook-guard.mjs'),
];

/**
 * Verifica se as primeiras 5 linhas contêm marcador explícito de rascunho (F-29).
 * @param {string} rawText
 */
function hasAnchoredDraftMarker(rawText) {
  const headerLines = String(rawText ?? '').split(/\r?\n/).slice(0, HEADER_LINE_LIMIT);
  return headerLines.some((line) => DRAFT_HEADER_RE.test(line));
}

function resolveMappedWriteToolName(rawTool) {
  if (rawTool.includes('multi')) return 'multi_edit_file';
  if (rawTool.startsWith('edit')) return 'edit_file';
  return 'write_file';
}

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
    `AegisHookGuardPlugin fail-closed: script ausente em ${repoRoot} (esperado .agents/scripts/aegis-hook-guard.mjs, .agent/scripts/aegis-hook-guard.mjs, scripts/aegis-hook-guard.mjs ou templates/scripts/aegis-hook-guard.mjs).`
  );
}

/**
 * Normaliza argumentos de escrita/edição/patch do OpenCode para o contrato do Hook Guard.
 * @param {string} rawTool
 * @param {Record<string, any>} args
 */
function buildWriteCallArgs(rawTool, args) {
  const targetPath = String(args.filePath ?? args.file_path ?? args.path ?? args.Path ?? '');
  const content = args.content ?? args.patch ?? args.Content;
  const replacement = args.newString ?? args.new_string ?? args.Replacement;
  const rawEdits = Array.isArray(args.edits ?? args.Edits) ? (args.edits ?? args.Edits) : undefined;
  const sampleText = String(content ?? replacement ?? rawEdits?.[0]?.newString ?? '');
  const normTarget = targetPath.replace(/\\/g, '/');
  const isPlan = normTarget === 'implementation_plan.md' || normTarget.endsWith('/implementation_plan.md');
  const artifactMeta = args.ArtifactMetadata ?? (isPlan ? { RequestFeedback: !hasAnchoredDraftMarker(sampleText) } : undefined);
  const mappedName = resolveMappedWriteToolName(rawTool);

  return {
    name: mappedName,
    args: {
      Path: targetPath,
      Content: content,
      Target: args.oldString ?? args.old_string ?? args.Target,
      Replacement: replacement,
      Edits: rawEdits,
      ArtifactMetadata: artifactMeta,
    },
  };
}

/**
 * Converte o evento `tool.execute.before` do OpenCode no payload do `aegis-hook-guard.mjs`.
 * @param {string} cwd
 * @param {{ tool?: string }} input
 * @param {{ args?: Record<string, any> }} output
 */
export function buildOpenCodeHookPayload(cwd, input, output) {
  const rawTool = String(input?.tool ?? '').toLowerCase();
  const args = output?.args ?? {};
  if (SHELL_TOOLS.has(rawTool)) {
    return {
      cwd,
      toolCall: { name: 'run_command', args: { CommandLine: String(args.command ?? args.CommandLine ?? '') } },
    };
  }
  if (WRITE_TOOLS.has(rawTool)) {
    return { cwd, toolCall: buildWriteCallArgs(rawTool, args) };
  }
  return null;
}

/**
 * Plugin oficial OpenCode com resolução prioritária e verificação fail-closed do Hook Guard.
 * Exemplo: const plugin = await AegisHookGuardPlugin({ directory: process.cwd() });
 * @param {{ directory?: string }} ctx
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
