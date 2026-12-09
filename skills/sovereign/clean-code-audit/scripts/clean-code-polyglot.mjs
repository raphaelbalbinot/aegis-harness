/**
 * clean-code-polyglot.mjs
 *
 * Motor estrutural poliglota da skill `clean-code-audit` para Go, Rust, Java,
 * Kotlin, C#, Dart, Swift e PHP, além de utilitários de paridade para Python.
 * Avalia R1 (tamanho de função/arquivo), R7 (pastas vagas), R8 (nomes efêmeros
 * de teste), R9 (aninhamento, complexidade ciclomática e CRAP < 10), R13
 * (blocos catch/recover/Err vazios), R15 (parâmetros posicionais <= 3) e R20.
 */

import path from 'node:path';

export const POLYGLOT_BRACE_EXTENSIONS = new Set([
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.cs',
  '.dart',
  '.swift',
  '.php',
]);

const MAX_IDEAL_FN_LINES = 25;
const CRITICAL_FN_LINES = 40;
const WARN_FILE_LINES = 300;
const CRITICAL_FILE_LINES = 500;
const MAX_POSITIONAL_PARAMS = 3;
const NESTING_WARN_DEPTH = 3;
const NESTING_CRITICAL_DEPTH = 4;
const CRAP_WARN_THRESHOLD = 10;
const CRAP_CRITICAL_THRESHOLD = 30;
const MAX_SIGNATURE_SCAN_LINES = 12;
const MAX_BODY_OPEN_LOOKAHEAD = 4;
const CRAP_ROUNDING_FACTOR = 100;

const VAGUE_DIRECTORY_NAMES = new Set([
  'misc',
  'helpers2',
  'util2',
  'utils2',
  'stuff',
  'temp',
  'tmp',
  'dump',
  'old',
]);

const FORBIDDEN_TEST_PATTERNS = [
  /issue[-_]?\d+/i,
  /pr[-_]?\d+/i,
  /task[-_]?\d+/i,
  /fatia[-_]?\d+/i,
];

const CONTROL_OR_CALL_KEYWORDS = new Set([
  'if', 'else', 'for', 'foreach', 'while', 'do', 'switch', 'case',
  'catch', 'try', 'finally', 'return', 'throw', 'new', 'using',
  'lock', 'fixed', 'checked', 'unchecked', 'synchronized', 'super',
  'this', 'assert', 'when', 'guard', 'defer', 'go', 'select', 'match', 'loop',
]);

const DOUBLE_QUOTED_RE = /"(?:\\.|[^"\\])*"/g;
const SINGLE_QUOTED_RE = /'(?:\\.|[^'\\])*'/g;
const BACKTICK_STR_RE = /`[^`]*`/g;
const CLOSING_BRACES_ONLY_RE = /^[});,\]]+$/;

const KEYWORD_FN_PATTERNS = {
  '.go': /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\])?\s*\(/,
  '.rs': /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\(/,
  '.kt': /^\s*(?:@[A-Za-z0-9_.]+(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|internal|open|final|override|suspend|inline|tailrec|operator|infix)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[A-Za-z0-9_<>?.,]+\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/,
  '.swift': /^\s*(?:@[A-Za-z0-9_.]+(?:\([^)]*\))?\s+)*(?:(?:public|private|internal|fileprivate|open|static|class|final|override|mutating|nonmutating)\s+)*func\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\(/,
  '.php': /^\s*(?:(?:public|protected|private|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/,
};

const CFAMILY_METHOD_RE =
  /^\s*(?:(?:public|protected|private|internal|static|final|virtual|override|async|sealed|partial|synchronized|default|external)\s+)*(?:[A-Za-z_][A-Za-z0-9_<>\[\],.?]*\s+)+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\(/;

function computePolyglotCrap(complexity, coverageRatio = 1.0) {
  const comp = Math.max(1, Number(complexity) || 1);
  const cov = Math.min(1, Math.max(0, Number.isFinite(coverageRatio) ? coverageRatio : 1.0));
  const rawScore = Math.pow(comp, 2) * Math.pow(1 - cov, 3) + comp;
  return Math.round(rawScore * CRAP_ROUNDING_FACTOR) / CRAP_ROUNDING_FACTOR;
}

/**
 * Verifica se um caminho de arquivo corresponde a uma suíte de testes em qualquer uma das 10 stacks.
 * Exemplo: isPolyglotTestFile('src/order_test.go') === true
 *
 * @param {string} filePath Caminho do arquivo
 * @returns {boolean} Verdadeiro se for arquivo de teste
 */
export function isPolyglotTestFile(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  if (norm.includes('/tests/') || norm.includes('/test/') || norm.includes('/e2e/fixtures/')) {
    return true;
  }
  return (
    /\.(test|spec|mcp)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(norm) ||
    /(?:_test\.(?:go|rs|dart|py)|Tests?\.(?:java|kt|cs|swift|php))$/.test(norm) ||
    /(?:^|\/)test_[^/]+\.py$/.test(norm)
  );
}

function stripInlineLineComments(withoutStrings, ext) {
  const noSlashes = withoutStrings.replace(/\/\/.*$/, '');
  if (ext === '.php' || ext === '.py' || ext === '.rb') {
    return noSlashes.replace(/#.*$/, '');
  }
  return noSlashes;
}

function sanitizeSourceLines(lines, ext) {
  let inBlockComment = false;
  return lines.map((rawLine) => {
    let chunk = rawLine;
    if (inBlockComment) {
      const endIdx = chunk.indexOf('*/');
      if (endIdx === -1) return '';
      chunk = chunk.slice(endIdx + 2);
      inBlockComment = false;
    }
    chunk = chunk.replace(/\/\*[\s\S]*?\*\//g, ' ');
    const openIdx = chunk.indexOf('/*');
    if (openIdx !== -1) {
      chunk = chunk.slice(0, openIdx);
      inBlockComment = true;
    }
    const noStrings = chunk
      .replace(DOUBLE_QUOTED_RE, '""')
      .replace(SINGLE_QUOTED_RE, "''")
      .replace(BACKTICK_STR_RE, '``');
    return stripInlineLineComments(noStrings, ext);
  });
}

function splitTopLevelParams(rawParams) {
  const trimmed = rawParams.trim();
  if (!trimmed) return [];
  const items = [];
  let depth = 0;
  let buf = '';
  for (const ch of trimmed) {
    if (ch === '<' || ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === '>' || ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (buf.trim()) items.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) items.push(buf.trim());
  return items;
}

function isReceiverParam(firstParam, ext) {
  const clean = firstParam.trim();
  if (ext === '.rs') {
    return /^(?:&\s*(?:mut\s+)?|mut\s+)?self(?:\s*:.*)?$/.test(clean);
  }
  if (ext === '.cs' || ext === '.java') {
    return /^this\s+\S+/.test(clean) || /\bthis$/.test(clean);
  }
  return false;
}

function countBraceLanguageParams(rawParams, ext) {
  const parts = splitTopLevelParams(rawParams);
  if (parts.length === 0) return 0;
  const withoutReceiver = isReceiverParam(parts[0], ext) ? parts.slice(1) : parts;
  return withoutReceiver.filter((part) => !part.startsWith('{')).length;
}

/**
 * Conta os parâmetros posicionais em Python ignorando `self`/`cls` iniciais, `/` e keyword-only após `*`.
 * Exemplo: countPythonPositionalParams('self, a: int, b: int, *, flag: bool = False') === 2
 *
 * @param {string} rawParams Texto bruto entre os parênteses de `def ...(...)`
 * @returns {number} Quantidade de parâmetros posicionais efetivos
 */
export function countPythonPositionalParams(rawParams) {
  const parts = splitTopLevelParams(rawParams);
  let count = 0;
  for (let idx = 0; idx < parts.length; idx += 1) {
    const token = parts[idx].trim();
    if (!token || token === '/' || token.startsWith('**')) continue;
    if (token === '*' || token.startsWith('*')) break;
    const paramName = token.split(/[:=]/)[0].trim();
    if (idx === 0 && (paramName === 'self' || paramName === 'cls')) continue;
    count += 1;
  }
  return count;
}

/**
 * Calcula pontos de decisão ciclomática em uma linha limpa de código Python.
 * Exemplo: countPythonDecisionPoints('if x > 0 and y > 0:') === 2
 *
 * @param {string} cleanLine Linha Python sem strings nem comentários
 * @returns {number} Pontos de decisão na linha
 */
export function countPythonDecisionPoints(cleanLine) {
  const trimmed = cleanLine.trim();
  if (!trimmed) return 0;
  const branches = trimmed.match(/\b(?:if|elif|for|while|except|case)\b/g)?.length ?? 0;
  const boolOps = trimmed.match(/\b(?:and|or)\b/g)?.length ?? 0;
  return branches + boolOps;
}

function stripLeadingAnnotations(cleanLine) {
  return cleanLine
    .replace(/^\s*(?:@[A-Za-z0-9_.]+(?:\([^)]*\))?\s+)+/, '')
    .replace(/^\s*(?:\[[A-Za-z0-9_.,\s()]+\]\s*)+/, '');
}

function matchPolyglotHeader(cleanLine, ext, braceDepth) {
  const kwRegex = KEYWORD_FN_PATTERNS[ext];
  if (kwRegex) {
    if (ext === '.go' && braceDepth !== 0) return null;
    const match = cleanLine.match(kwRegex);
    return match ? { fnName: match[1], openParenCol: match[0].length - 1 } : null;
  }
  if (braceDepth > 2) return null;
  const stripped = stripLeadingAnnotations(cleanLine);
  if (/^\s*(?:return|throw|new|else|case|await)\b/.test(stripped) || stripped.includes('=')) return null;
  const match = stripped.match(CFAMILY_METHOD_RE);
  if (!match || CONTROL_OR_CALL_KEYWORDS.has(match[1])) return null;
  const offset = cleanLine.length - stripped.length;
  return { fnName: match[1], openParenCol: offset + match[0].length - 1 };
}

function locateBodyStartAfterSignature(cleanLines, sigEndIdx, afterCloseText) {
  const maxIdx = Math.min(cleanLines.length - 1, sigEndIdx + MAX_BODY_OPEN_LOOKAHEAD);
  for (let idx = sigEndIdx; idx <= maxIdx; idx += 1) {
    const segment = idx === sigEndIdx ? afterCloseText : cleanLines[idx];
    const semiPos = segment.indexOf(';');
    const bracePos = segment.indexOf('{');
    const arrowPos = segment.indexOf('=>');
    if (arrowPos !== -1 && (bracePos === -1 || arrowPos < bracePos)) {
      return { hasBody: true, bodyLineIdx: -1 };
    }
    if (semiPos !== -1 && (bracePos === -1 || semiPos < bracePos)) {
      return { hasBody: false, bodyLineIdx: -1 };
    }
    if (bracePos !== -1) return { hasBody: true, bodyLineIdx: idx };
  }
  return { hasBody: false, bodyLineIdx: -1 };
}

function extractPolyglotSignature(cleanLines, startIdx, openParenCol) {
  let parenDepth = 0;
  let paramBuf = '';
  const limit = Math.min(cleanLines.length, startIdx + MAX_SIGNATURE_SCAN_LINES);
  for (let lineIdx = startIdx; lineIdx < limit; lineIdx += 1) {
    const text = cleanLines[lineIdx];
    const startCol = lineIdx === startIdx ? openParenCol : 0;
    for (let col = startCol; col < text.length; col += 1) {
      const ch = text[col];
      if (ch === '(') {
        if (parenDepth > 0) paramBuf += ch;
        parenDepth += 1;
      } else if (ch === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) {
          const bodyInfo = locateBodyStartAfterSignature(cleanLines, lineIdx, text.slice(col + 1));
          return { rawParams: paramBuf, ...bodyInfo };
        }
        paramBuf += ch;
      } else if (parenDepth > 0) {
        paramBuf += ch;
      }
    }
    if (parenDepth > 0) paramBuf += ' ';
  }
  return null;
}

function countBraceDecisionPoints(cleanLine) {
  const trimmed = cleanLine.trim();
  if (!trimmed) return 0;
  const branches = trimmed.match(/\b(?:if|for|foreach|while|case|catch|when)\b/g)?.length ?? 0;
  const logicalOps = trimmed.match(/&&|\|\|/g)?.length ?? 0;
  const noNullish = trimmed.replace(/\?\./g, '').replace(/\?\?/g, '').replace(/\?:/g, '');
  const ternaries = noNullish.match(/\s\?\s/g)?.length ?? 0;
  return branches + logicalOps + ternaries;
}

function isControlNestingStarter(trimmed) {
  if (/^(?:\}\s*)?else\s+if\b/.test(trimmed) || /^try\b/.test(trimmed)) return false;
  return /^(?:if|for|foreach|while|switch|match|when|loop|select)\b/.test(trimmed);
}

function updateBraceBalance(cleanLine, state) {
  for (const ch of cleanLine) {
    if (ch === '{') {
      if (state.pendingControl) {
        state.controlStack.push(state.braceDepth);
        state.maxNesting = Math.max(state.maxNesting, state.controlStack.length);
        state.pendingControl = false;
      }
      state.braceDepth += 1;
    } else if (ch === '}') {
      state.braceDepth -= 1;
      while (state.controlStack.length > 0 && state.braceDepth <= state.controlStack[state.controlStack.length - 1]) {
        state.controlStack.pop();
      }
    }
  }
}

function measureBraceBodyMetrics(cleanLines, sigStartIdx, bodyLineIdx) {
  const state = { braceDepth: 0, maxNesting: 0, controlStack: [], pendingControl: false };
  let logicLines = 0;
  let complexity = 1;
  for (let idx = bodyLineIdx; idx < cleanLines.length; idx += 1) {
    const clean = cleanLines[idx];
    const trimmed = clean.trim();
    if (idx > bodyLineIdx && trimmed.length > 0 && !CLOSING_BRACES_ONLY_RE.test(trimmed)) {
      logicLines += 1;
      complexity += countBraceDecisionPoints(clean);
      if (isControlNestingStarter(trimmed)) state.pendingControl = !trimmed.endsWith(';');
    }
    updateBraceBalance(clean, state);
    if (state.braceDepth <= 0) {
      return { endIdx: idx, logicLines, complexity, maxNesting: state.maxNesting, startLine: sigStartIdx + 1 };
    }
  }
  return { endIdx: cleanLines.length - 1, logicLines, complexity, maxNesting: state.maxNesting, startLine: sigStartIdx + 1 };
}

function buildFunctionMetricFindings(fnCtx, metrics) {
  const { filePath, fnName, isTestFile, coverageByFunction } = fnCtx;
  const findings = [];
  if (!isTestFile && metrics.logicLines > MAX_IDEAL_FN_LINES) {
    findings.push({
      ruleId: 'R1',
      severity: metrics.logicLines > CRITICAL_FN_LINES ? 'critical' : 'warning',
      easeAndRisk: '🟡 Refatoração Local (Risco Baixo)',
      file: filePath,
      line: metrics.startLine,
      message: `Função "${fnName}" possui ${metrics.logicLines} linhas de lógica efetiva (ideal: 4 a ${MAX_IDEAL_FN_LINES}).`,
      suggestion: `Extrair blocos internos de "${fnName}" em funções auxiliares privadas com responsabilidade única.`,
    });
  }
  const cov = typeof coverageByFunction?.[fnName] === 'number' ? coverageByFunction[fnName] : 1.0;
  const crapScore = computePolyglotCrap(metrics.complexity, cov);
  if (metrics.maxNesting >= NESTING_WARN_DEPTH || crapScore >= CRAP_WARN_THRESHOLD) {
    const isCrit = metrics.maxNesting >= NESTING_CRITICAL_DEPTH || crapScore >= CRAP_CRITICAL_THRESHOLD;
    findings.push({
      ruleId: 'R9',
      severity: isCrit ? 'critical' : 'warning',
      easeAndRisk: '🟡 Refatoração Local (Risco Baixo)',
      file: filePath,
      line: metrics.startLine,
      message: `Função "${fnName}" apresenta CRAP = ${crapScore} (complexidade = ${metrics.complexity}, aninhamento = ${metrics.maxNesting}, limite CRAP < ${CRAP_WARN_THRESHOLD}).`,
      suggestion: `Aplicar guard clauses (early returns) e extrair subfunções coesas em "${fnName}" para manter CRAP < 10.`,
    });
  }
  return findings;
}

function scanPolyglotFunctions(fileCtx, cleanLines) {
  const { filePath, ext, isTestFile, coverageByFunction } = fileCtx;
  const findings = [];
  let braceDepth = 0;
  for (let idx = 0; idx < cleanLines.length; idx += 1) {
    const header = matchPolyglotHeader(cleanLines[idx], ext, braceDepth);
    const sig = header ? extractPolyglotSignature(cleanLines, idx, header.openParenCol) : null;
    if (header && sig && sig.hasBody) {
      const paramCount = countBraceLanguageParams(sig.rawParams, ext);
      if (paramCount > MAX_POSITIONAL_PARAMS) {
        findings.push({
          ruleId: 'R15',
          severity: 'warning',
          easeAndRisk: '🟡 Refatoração Local (Risco Baixo)',
          file: filePath,
          line: idx + 1,
          message: `Função "${header.fnName}" recebe ${paramCount} parâmetros posicionais (limite recomendado <= ${MAX_POSITIONAL_PARAMS}).`,
          suggestion: `Agrupar os parâmetros de "${header.fnName}" em uma struct/classe/objeto de opções tipado.`,
        });
      }
      if (sig.bodyLineIdx !== -1) {
        const metrics = measureBraceBodyMetrics(cleanLines, idx, sig.bodyLineIdx);
        findings.push(...buildFunctionMetricFindings({ filePath, fnName: header.fnName, isTestFile, coverageByFunction }, metrics));
      }
    }
    for (const ch of cleanLines[idx]) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    }
  }
  return findings;
}

function isBraceBlockCompletelyEmpty(rawLines, openLineIdx, openBraceCol) {
  let depth = 0;
  let innerText = '';
  for (let idx = openLineIdx; idx < Math.min(rawLines.length, openLineIdx + 8); idx += 1) {
    const line = rawLines[idx];
    const startCol = idx === openLineIdx ? openBraceCol : 0;
    for (let col = startCol; col < line.length; col += 1) {
      const ch = line[col];
      if (ch === '{') {
        if (depth > 0) innerText += ch;
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) return innerText.trim().length === 0;
        innerText += ch;
      } else if (depth > 0) {
        innerText += ch;
      }
    }
    if (depth > 0) innerText += '\n';
  }
  return false;
}

function createSilentErrorFinding(filePath, line) {
  return {
    ruleId: 'R13',
    severity: 'critical',
    easeAndRisk: '🟢 Quick Win (Risco Zero)',
    file: filePath,
    line,
    message: 'Bloco catch/recover/Err vazio (Silent Catch) engole falhas sem comentário de proveniência nem rethrow.',
    suggestion: 'Registrar log estruturado com contexto, propagar o erro com causa ou documentar justificativa explícita.',
  };
}

function locateErrorBlockBrace(rawLines, cleanLines, idx, keywordRe) {
  const cleanMatch = keywordRe.exec(cleanLines[idx]);
  if (!cleanMatch) return null;
  const rawMatch = keywordRe.exec(rawLines[idx]);
  const rawStart = rawMatch ? rawMatch.index : 0;
  const sameLineBrace = rawLines[idx].indexOf('{', rawStart);
  if (cleanLines[idx].indexOf('{', cleanMatch.index) !== -1 && sameLineBrace !== -1) {
    return { lineIdx: idx, braceCol: sameLineBrace };
  }
  if (cleanLines[idx + 1]?.trim().startsWith('{')) {
    return { lineIdx: idx + 1, braceCol: rawLines[idx + 1].indexOf('{') };
  }
  return null;
}

function resolveErrorKeywordRegex(cleanLine, ext) {
  if (/\bcatch\b/.test(cleanLine)) return /\bcatch\b/;
  if (ext === '.go' && /\bif\b.*\b(?:err\s*!=\s*nil|recover\s*\(\s*\))/.test(cleanLine)) return /\bif\b/;
  return null;
}

function detectEmptyErrorBlocks(filePath, rawLines, cleanLines, ext) {
  const findings = [];
  for (let idx = 0; idx < cleanLines.length; idx += 1) {
    const raw = rawLines[idx];
    if (ext === '.go' && /\bdefer\s+func\s*\(\s*\)\s*\{\s*(?:_\s*=\s*)?recover\s*\(\s*\)\s*;?\s*\}\s*\(\s*\)/.test(raw)) {
      findings.push(createSilentErrorFinding(filePath, idx + 1));
      continue;
    }
    if (ext === '.rs' && /\bErr\s*\([^)]*\)\s*=>\s*\{\s*\}/.test(raw)) {
      findings.push(createSilentErrorFinding(filePath, idx + 1));
      continue;
    }
    const keywordRe = resolveErrorKeywordRegex(cleanLines[idx], ext);
    const target = keywordRe ? locateErrorBlockBrace(rawLines, cleanLines, idx, keywordRe) : null;
    if (target && target.braceCol !== -1 && isBraceBlockCompletelyEmpty(rawLines, target.lineIdx, target.braceCol)) {
      findings.push(createSilentErrorFinding(filePath, idx + 1));
    }
  }
  return findings;
}

function checkPolyglotStructureAndTests(filePath, rootDir, isTestFile, rawLines, ext) {
  const findings = [];
  const relPath = path.relative(rootDir, filePath).replace(/\\/g, '/');
  for (const seg of relPath.split('/').slice(0, -1)) {
    if (VAGUE_DIRECTORY_NAMES.has(seg.toLowerCase())) {
      findings.push({
        ruleId: 'R7',
        severity: 'warning',
        easeAndRisk: '🔴 Estrutural (Alto Blast Radius)',
        file: filePath,
        line: 1,
        message: `Diretório com nome vago/não-convencional ("${seg}/").`,
        suggestion: `Mover "${relPath}" para diretório semântico de domínio e atualizar imports.`,
      });
      break;
    }
  }
  const baseName = path.basename(filePath);
  if (isTestFile) {
    const matchedPattern = FORBIDDEN_TEST_PATTERNS.find((rx) => rx.test(baseName));
    if (matchedPattern) {
      findings.push({
        ruleId: 'R8',
        severity: 'critical',
        easeAndRisk: '🟡 Refatoração Local (Risco Baixo)',
        file: filePath,
        line: 1,
        message: `Arquivo de teste "${baseName}" usa nomenclatura efêmera proibida (${matchedPattern}).`,
        suggestion: 'Renomear o teste pelo comportamento real de domínio.',
      });
    }
  }
  if (ext === '.php') {
    rawLines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('//') && !trimmed.startsWith('#') && !trimmed.startsWith('*') && /\b(?:eval|shell_exec)\s*\(/.test(line)) {
        findings.push({
          ruleId: 'R20',
          severity: 'critical',
          easeAndRisk: '🟡 Refatoração Local (Risco Baixo)',
          file: filePath,
          line: idx + 1,
          message: 'Uso inseguro de eval() / shell_exec() em PHP.',
          suggestion: 'Substituir por parsing declarativo e execução de processo sem shell.',
        });
      }
    });
  }
  return findings;
}

/**
 * Executa a análise estrutural poliglota completa sobre um arquivo Go, Rust, Java, Kotlin, C#, Dart, Swift ou PHP.
 * Exemplo: const findings = analyzePolyglotSourceFile({ filePath, lines, ext: '.go', rootDir });
 *
 * @param {{ filePath: string; lines: string[]; ext: string; rootDir: string; coverageByFunction?: Record<string, number> }} fileCtx
 * @returns {Array<Record<string, any>>} Lista de desvios detectados
 */
export function analyzePolyglotSourceFile(fileCtx) {
  const { filePath, lines, ext, rootDir, coverageByFunction } = fileCtx;
  const isTestFile = isPolyglotTestFile(filePath);
  const cleanLines = sanitizeSourceLines(lines, ext);
  const effectiveFileLines = cleanLines.filter((l) => l.trim().length > 0).length;
  const findings = [
    ...checkPolyglotStructureAndTests(filePath, rootDir, isTestFile, lines, ext),
    ...scanPolyglotFunctions({ filePath, ext, isTestFile, coverageByFunction }, cleanLines),
    ...detectEmptyErrorBlocks(filePath, lines, cleanLines, ext),
  ];
  if (!isTestFile && effectiveFileLines > WARN_FILE_LINES) {
    findings.unshift({
      ruleId: 'R1',
      severity: effectiveFileLines > CRITICAL_FILE_LINES ? 'critical' : 'warning',
      easeAndRisk: '🟡 Refatoração Local (Risco Baixo)',
      file: filePath,
      line: 1,
      message: `Arquivo possui ${effectiveFileLines} linhas efetivas de código (limite de alerta: ${WARN_FILE_LINES}, crítico: ${CRITICAL_FILE_LINES}).`,
      suggestion: 'Dividir responsabilidades em submódulos coesos de domínio.',
    });
  }
  return findings;
}
