#!/usr/bin/env node
/**
 * templates/scripts/aegis-shell-guard.mjs — Motor Léxico & Guarda de Comandos Shell (S1/S2/S3)
 *
 * Extraído de `aegis-hook-guard.mjs` (Issue #15 / R1) via injeção de dependências (`createShellCommandGuard`)
 * para isolar tokenização de quotes/operadores/redirects, decodificação PowerShell (`-EncodedCommand`/`-Command`),
 * avaliação inline (`node -e`, `python -c`, `deno eval`, `bun -e`, `[IO.File]`), alvos de mutação
 * (`sed -i`, `tee`, `cp`, `mv`, `Set-Content`, `New-Item`) e subshells recursivos sem ciclos de import.
 */
import path from 'node:path';
import { resolveRepoRoot } from './aegis-runtime-core.mjs';

const BASE64_CHUNK_LEN = 4;
const MAX_SUBSHELL_DEPTH = 4;

const ENV_BYPASS_CMD_RE =
  /(?:^|[;&|\s("'`])(?:export\s+|env\s+)?(?:AEGIS_PLAN_BYPASS|AEGIS_ALLOW_GUARDRAIL_EDIT|AEGIS_BOOTSTRAP_COMMIT|AEGIS_HOTFIX_COMMIT)\s*=|\$env:(?:AEGIS_PLAN_BYPASS|AEGIS_ALLOW_GUARDRAIL_EDIT|AEGIS_BOOTSTRAP_COMMIT|AEGIS_HOTFIX_COMMIT)\s*=|\bSet-Item\s+Env:(?:AEGIS_PLAN_BYPASS|AEGIS_ALLOW_GUARDRAIL_EDIT|AEGIS_BOOTSTRAP_COMMIT|AEGIS_HOTFIX_COMMIT)\b/i;
const SUBSHELL_WRAPPER_RE =
  /^\s*(?:sh|bash|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+(?:-[A-Za-z]+\s+|\/[CcDdSs]+\s+)*(["'])([\s\S]+)\1\s*$/i;
const NULL_REDIRECT_SINKS = new Set(['/dev/null', 'nul', '$null']);
const INLINE_EVAL_BINS = new Set(['node', 'python', 'python3', 'php', 'ruby', 'perl', 'bun']);
const INLINE_EVAL_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '-r']);
const PWSH_SHELL_BINS = new Set(['powershell', 'pwsh']);
const PWSH_ENC_FLAGS = new Set(['-encodedcommand', '-enc', '-ec', '-e']);
const PWSH_CMD_FLAGS = new Set(['-command', '-c']);
const PWSH_WRITE_CMDLETS = new Set(['set-content', 'add-content', 'out-file', 'new-item', 'ni']);
const PWSH_PATH_FLAGS = new Set(['-path', '-literalpath', '-filepath', '-destination']);
const PWSH_VALUE_FLAGS = new Set(['-value', '-encoding', '-delimiter', '-filter', '-include', '-exclude', '-stream', '-width', '-itemtype', '-type', '-force']);
const DOTNET_FILE_MUTATION_RE =
  /\[\s*(?:System\.)?IO\.File\s*\]::(?:Write\w*|Append\w*|Delete|Copy|Move|Create\w*|Replace)\b/i;
const DELETE_BINS = new Set(['rm', 'del', 'erase', 'remove-item', 'ri']);
const COPY_MOVE_BINS = new Set(['cp', 'mv', 'copy-item', 'move-item']);

function readShellQuoteSpan(cmd, startIdx) {
  const quote = cmd[startIdx];
  let out = '';
  let idx = startIdx + 1;
  while (idx < cmd.length) {
    if (quote === '"' && cmd[idx] === '\\' && idx + 1 < cmd.length) {
      out += cmd[idx + 1];
      idx += 2;
      continue;
    }
    if (cmd[idx] === quote) return { text: out, nextIdx: idx + 1 };
    out += cmd[idx];
    idx += 1;
  }
  return { text: out, nextIdx: cmd.length };
}

function consumeShellOperator(cmd, idx, prevChar) {
  const ch = cmd[idx];
  if (ch === ';' || ch === '\r' || ch === '\n') return { kind: 'sep', step: 1 };
  if (ch === '|') return { kind: 'sep', step: cmd[idx + 1] === '|' ? 2 : 1 };
  if (ch === '&' && cmd[idx + 1] === '&') return { kind: 'sep', step: 2 };
  if (ch === '>' && prevChar !== '-' && prevChar !== '=') {
    return { kind: 'redirect', step: cmd[idx + 1] === '>' ? 2 : 1 };
  }
  return null;
}

function advanceShellToken({ cleaned, idx, state }) {
  const ch = cleaned[idx];
  if (ch === '"' || ch === "'") {
    const span = readShellQuoteSpan(cleaned, idx);
    return { nextIdx: span.nextIdx, state: { buf: state.buf + span.text, hasWord: true }, emitted: [] };
  }
  if (ch === ' ' || ch === '\t') {
    const emitted = state.hasWord ? [{ kind: /** @type {const} */ ('word'), value: state.buf }] : [];
    return { nextIdx: idx + 1, state: { buf: '', hasWord: false }, emitted };
  }
  const op = consumeShellOperator(cleaned, idx, idx > 0 ? cleaned[idx - 1] : '');
  if (op) {
    const isFdPrefix = op.kind === 'redirect' && /^(?:\d+|\*)$/.test(state.buf);
    const emitted = [];
    if (state.hasWord && !isFdPrefix) emitted.push({ kind: /** @type {const} */ ('word'), value: state.buf });
    emitted.push({ kind: op.kind, value: ch });
    return { nextIdx: idx + op.step, state: { buf: '', hasWord: false }, emitted };
  }
  return { nextIdx: idx + 1, state: { buf: state.buf + ch, hasWord: true }, emitted: [] };
}

function tokenizeShellCommand(rawCommand) {
  const cleaned = rawCommand.replace(/\d*>&(?:\d+|-)/g, ' ').replace(/&>\s*(?:\/dev\/null|NUL|\$null)\b/gi, ' ');
  /** @type {Array<{ kind: 'word' | 'redirect' | 'sep'; value: string }>} */
  const tokens = [];
  let state = { buf: '', hasWord: false };
  let idx = 0;
  while (idx < cleaned.length) {
    const step = advanceShellToken({ cleaned, idx, state });
    tokens.push(...step.emitted);
    idx = step.nextIdx;
    state = step.state;
  }
  if (state.hasWord) tokens.push({ kind: 'word', value: state.buf });
  return tokens;
}

function consumeRedirectToken(tokens, idx) {
  const nextTok = tokens[idx + 1];
  if (!nextTok || nextTok.kind !== 'word') return { nextIdx: idx, redirect: '' };
  const redirect = NULL_REDIRECT_SINKS.has(nextTok.value.toLowerCase()) ? '' : nextTok.value;
  return { nextIdx: idx + 1, redirect };
}

function splitTokensIntoSegments(tokens) {
  /** @type {Array<{ words: string[]; redirects: string[] }>} */
  const segments = [];
  let current = { words: [], redirects: [] };
  const hasContent = (seg) => seg.words.length > 0 || seg.redirects.length > 0;
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx];
    if (tok.kind === 'sep') {
      if (hasContent(current)) segments.push(current);
      current = { words: [], redirects: [] };
    } else if (tok.kind === 'redirect') {
      const res = consumeRedirectToken(tokens, idx);
      if (res.redirect) current.redirects.push(res.redirect);
      idx = res.nextIdx;
    } else {
      current.words.push(tok.value);
    }
  }
  if (hasContent(current)) segments.push(current);
  return segments;
}

function normalizeCmdBin(firstWord) {
  return path.posix.basename(firstWord.replace(/\\/g, '/')).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
}

function isDenoEvalSubcommand(args) {
  for (let idx = 0; idx < args.length; idx += 1) {
    const arg = args[idx];
    if (!arg.startsWith('-')) return arg.toLowerCase() === 'eval';
    if ((arg === '--config' || arg === '-c' || arg === '--import-map') && args[idx + 1]) idx += 1;
  }
  return false;
}

function isPwshEncodedSegment(words) {
  const offset = words[0] === '&' ? 1 : 0;
  if (!PWSH_SHELL_BINS.has(normalizeCmdBin(words[offset] ?? ''))) return false;
  return words.slice(offset + 1).some((w) => PWSH_ENC_FLAGS.has(w.toLowerCase()));
}

function decodeUtf16LeBase64(b64Token) {
  const clean = b64Token.trim();
  if (clean.length < BASE64_CHUNK_LEN || clean.length % BASE64_CHUNK_LEN !== 0) return '';
  if (!/^[A-Za-z0-9+/]+=*$/.test(clean)) return '';
  return Buffer.from(clean, 'base64').toString('utf16le');
}

function extractPwshEncodedPayloads(words) {
  const offset = words[0] === '&' ? 1 : 0;
  if (!PWSH_SHELL_BINS.has(normalizeCmdBin(words[offset] ?? ''))) return [];
  const decoded = [];
  for (let idx = offset + 1; idx < words.length; idx += 1) {
    if (!PWSH_ENC_FLAGS.has(words[idx].toLowerCase()) || !words[idx + 1]) continue;
    const text = decodeUtf16LeBase64(words[idx + 1]);
    if (text) decoded.push(text);
    idx += 1;
  }
  return decoded;
}

function extractPwshCommandBody(words) {
  const offset = words[0] === '&' ? 1 : 0;
  if (!PWSH_SHELL_BINS.has(normalizeCmdBin(words[offset] ?? ''))) return '';
  for (let idx = offset + 1; idx < words.length; idx += 1) {
    if (PWSH_CMD_FLAGS.has(words[idx].toLowerCase())) return words.slice(idx + 1).join(' ').trim();
  }
  return '';
}

function extractNestedSubshellScripts(segments) {
  const nested = [];
  for (const seg of segments) {
    nested.push(...extractPwshEncodedPayloads(seg.words));
    const pwshBody = extractPwshCommandBody(seg.words);
    if (pwshBody) nested.push(pwshBody);
  }
  return nested;
}

function isInlineEvalSegment(words) {
  if (words.length === 0) return false;
  if (words.some((w) => DOTNET_FILE_MUTATION_RE.test(w)) || isPwshEncodedSegment(words)) return true;
  const offset = words[0] === '&' ? 1 : 0;
  const bin = normalizeCmdBin(words[offset] ?? '');
  const args = words.slice(offset + 1);
  if (bin === 'deno') return isDenoEvalSubcommand(args);
  return args.length > 0 && INLINE_EVAL_BINS.has(bin) && args.some((w) => INLINE_EVAL_FLAGS.has(w.split('=')[0]));
}

function extractPwshCmdletTargets(args) {
  const explicitPaths = [];
  const positional = [];
  let explicitName = '';
  for (let idx = 0; idx < args.length; idx += 1) {
    const lower = args[idx].toLowerCase();
    if (PWSH_PATH_FLAGS.has(lower) && args[idx + 1]) explicitPaths.push(args[++idx]);
    else if (lower === '-name' && args[idx + 1]) explicitName = args[++idx];
    else if (PWSH_VALUE_FLAGS.has(lower)) idx += 1;
    else if (!args[idx].startsWith('-')) positional.push(args[idx]);
  }
  if (explicitPaths.length > 0) {
    return explicitName ? explicitPaths.map((p) => path.posix.join(p.replace(/\\/g, '/'), explicitName)) : explicitPaths;
  }
  return explicitName ? [explicitName] : positional.slice(0, 1);
}

function extractInPlaceEditTargets(bin, args) {
  const isInPlace = args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place');
  if (!isInPlace) return [];
  const hasExplicitExpr = args.some((a) => a === '-e' || a === '-f');
  const positional = [];
  for (let idx = 0; idx < args.length; idx += 1) {
    if ((args[idx] === '-e' || args[idx] === '-f') && args[idx + 1]) {
      idx += 1;
      continue;
    }
    if (!args[idx].startsWith('-')) positional.push(args[idx]);
  }
  return bin === 'sed' && !hasExplicitExpr ? positional.slice(1) : positional;
}

function extractCopyMoveTargets(bin, args) {
  const explicit = [];
  const positional = [];
  for (let idx = 0; idx < args.length; idx += 1) {
    const lower = args[idx].toLowerCase();
    if (PWSH_PATH_FLAGS.has(lower) && args[idx + 1]) {
      explicit.push(args[idx + 1]);
      idx += 1;
    } else if (!args[idx].startsWith('-')) {
      positional.push(args[idx]);
    }
  }
  if (bin === 'mv' || bin === 'move-item') return [...explicit, ...positional];
  return explicit.length > 0 ? explicit.slice(-1) : positional.slice(-1);
}

function extractCommandMutationTargets(words) {
  if (words.length === 0) return [];
  const offset = words[0] === '&' ? 1 : 0;
  const bin = normalizeCmdBin(words[offset] ?? '');
  const args = words.slice(offset + 1);
  if (bin === 'tee') return args.filter((a) => !a.startsWith('-'));
  if (PWSH_WRITE_CMDLETS.has(bin)) return extractPwshCmdletTargets(args);
  if (bin === 'sed' || bin === 'perl') return extractInPlaceEditTargets(bin, args);
  if (DELETE_BINS.has(bin)) return args.filter((a) => !a.startsWith('-'));
  if (COPY_MOVE_BINS.has(bin)) return extractCopyMoveTargets(bin, args);
  return [];
}

function commandMentionsGuardrailOutsideTemplates(rawCommand, repoRoot, deps) {
  if (process.env.AEGIS_ALLOW_GUARDRAIL_EDIT === '1') return false;
  const normCmd = rawCommand.replace(/\\/g, '/');
  for (const suffix of deps.protectedGuardrailSuffixes) {
    if (!normCmd.includes(suffix)) continue;
    const tokenMatch = normCmd.match(new RegExp(`[A-Za-z0-9_./:-]*${suffix.replace(/\./g, '\\.')}[A-Za-z0-9_.-]*`));
    const candidate = tokenMatch ? tokenMatch[0] : suffix;
    if (!deps.isInsideRepoTemplatesDir(candidate, repoRoot)) return true;
  }
  return false;
}

function evaluateManagedShellTargets({ writeTargets, hasInlineEval, rawCommand, repoRoot, cwd, deps }) {
  const hitManaged = writeTargets.find((target) => deps.isManagedAegisFile({ filePath: target, repoRoot, cwd }));
  if (hitManaged) return deps.buildDenyDecision(deps.buildManagedFileDenyMessage(hitManaged));
  if (hasInlineEval) {
    const inlineManaged = deps.findManagedTargetInInlineEval(rawCommand, repoRoot, cwd);
    if (inlineManaged) return deps.buildDenyDecision(deps.buildManagedFileDenyMessage(inlineManaged));
  }
  return null;
}

function evaluateParsedShellSegments({ segments, rawCommand, repoRoot, cwd, deps }) {
  const writeTargets = segments.flatMap((seg) => [...seg.redirects, ...extractCommandMutationTargets(seg.words)]);
  const hasInlineEval = segments.some((seg) => isInlineEvalSegment(seg.words));
  const hitProtectedTarget = writeTargets.find((target) => deps.isProtectedGuardrailPath(target, repoRoot));
  if (hitProtectedTarget) {
    return deps.buildDenyDecision(`Proteção de Guardrail (F-07): mutação via shell bloqueada em ${hitProtectedTarget}.`);
  }
  if (hasInlineEval && commandMentionsGuardrailOutsideTemplates(rawCommand, repoRoot, deps)) {
    return deps.buildDenyDecision('Proteção de Guardrail (F-07): avaliação inline referenciando guardrail protegido bloqueada.');
  }
  const managedDecision = evaluateManagedShellTargets({ writeTargets, hasInlineEval, rawCommand, repoRoot, cwd, deps });
  if (managedDecision) return managedDecision;
  if (deps.hasValidPlanAuthorization(repoRoot)) return null;
  if (hasInlineEval) {
    return deps.softDenyOrWarn(
      repoRoot,
      'BUILD bloqueado (Plan-Before-Code Gate): execução inline (node -e / python -c) bloqueada antes de validar implementation_plan.md.',
      { continueOnWarn: true },
    );
  }
  const blockedPrePlan = writeTargets.find((target) => !deps.isPrePlanAllowedPath(target, repoRoot));
  if (blockedPrePlan) {
    return deps.softDenyOrWarn(
      repoRoot,
      `BUILD bloqueado (Plan-Before-Code Gate): escrita via shell bloqueada em "${blockedPrePlan}" sem plano validado (planValidatedAt).`,
      { continueOnWarn: true },
    );
  }
  return null;
}

/**
 * Instancia o avaliador recursivo de comandos shell (S1/S2/S3) com dependências injetadas para evitar ciclos com `aegis-hook-guard.mjs`.
 * Exemplo: const { evaluateShellCommandGuard } = createShellCommandGuard(deps);
 * @param {{
 *   protectedGuardrailSuffixes: string[];
 *   isProtectedGuardrailPath: (target: string, repoRoot: string) => boolean;
 *   isInsideRepoTemplatesDir: (candidate: string, repoRoot: string) => boolean;
 *   isManagedAegisFile: (opts: { filePath: string; repoRoot: string; cwd?: string }) => boolean;
 *   buildManagedFileDenyMessage: (targetPath: string) => string;
 *   findManagedTargetInInlineEval: (rawCommand: string, repoRoot: string, cwd: string) => string;
 *   hasValidPlanAuthorization: (repoRoot: string) => boolean;
 *   isPrePlanAllowedPath: (target: string, repoRoot: string) => boolean;
 *   buildDenyDecision: (reason: string) => Record<string, any>;
 *   softDenyOrWarn: (repoRoot: string, reason: string, opts?: Record<string, any>) => Record<string, any> | null;
 * }} deps
 * @returns {{ evaluateShellCommandGuard: (rawCommand: string, cwd: string, depth?: number) => Record<string, any> | null }}
 */
export function createShellCommandGuard(deps) {
  function evaluateNestedSubshells(scripts, cwd, depth) {
    if (depth >= MAX_SUBSHELL_DEPTH) return null;
    for (const script of scripts) {
      const innerDecision = evaluateShellCommandGuard(script, cwd, depth + 1);
      if (innerDecision) return innerDecision;
    }
    return null;
  }

  function evaluateShellCommandGuard(rawCommand, cwd, depth = 0) {
    if (ENV_BYPASS_CMD_RE.test(rawCommand)) {
      return deps.buildDenyDecision(
        'Bypass bloqueado (F-07): proibido definir AEGIS_PLAN_BYPASS, AEGIS_ALLOW_GUARDRAIL_EDIT ou AEGIS_BOOTSTRAP_COMMIT via shell.',
      );
    }
    const repoRoot = resolveRepoRoot(cwd);
    const subshellMatch = rawCommand.match(SUBSHELL_WRAPPER_RE);
    if (subshellMatch && depth < MAX_SUBSHELL_DEPTH) {
      const innerDecision = evaluateShellCommandGuard(subshellMatch[2], cwd, depth + 1);
      if (innerDecision) return innerDecision;
    }
    const segments = splitTokensIntoSegments(tokenizeShellCommand(rawCommand));
    const nestedDecision = evaluateNestedSubshells(extractNestedSubshellScripts(segments), cwd, depth);
    if (nestedDecision) return nestedDecision;
    return evaluateParsedShellSegments({ segments, rawCommand, repoRoot, cwd, deps });
  }

  return { evaluateShellCommandGuard };
}
