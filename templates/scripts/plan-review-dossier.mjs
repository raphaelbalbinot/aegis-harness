// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspectProjectSkillsAndRules } from './aegis-hub-index.mjs';
import { SAFE_ENV_TEMPLATE_REGEX } from './blast-radius-heuristics.mjs';

const DEFAULT_DOSSIER_REL_PATH = 'scratch/plan_review_dossier.md';
const MAX_PLAN_BYTES = 64 * 1024;
const MAX_TARGET_FILE_BYTES = 20 * 1024;
const MAX_TARGET_FILE_LINES = 450;
const MAX_TOTAL_TARGETS_BYTES = 120 * 1024;
const BINARY_PROBE_BYTES = 8000;
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i;
const SENSITIVE_NON_ENV_RE =
  /(?:^|\/)(?:id_rsa(?:\.[^/]+)?|id_ed25519(?:\.[^/]+)?|\.npmrc|\.pypirc|\.netrc|.*\.(?:pem|key|p12|pfx|jks|keystore)|.*credentials[^/]*\.json|.*service-account[^/]*\.json|.*secrets?\.[^/]+)$/i;
const ENV_DOTFILE_RE = /(?:^|\/)\.env(?:\.[^/]+)?$/i;

function isSensitiveDossierPath(posixPath) {
  if (SENSITIVE_NON_ENV_RE.test(posixPath)) return true;
  if (ENV_DOTFILE_RE.test(posixPath)) return !SAFE_ENV_TEMPLATE_REGEX.test(posixPath);
  return false;
}

function normalizePlatformCmp(absPath) {
  return process.platform === 'win32' ? absPath.toLowerCase() : absPath;
}

function isPathInsideDir(candidateAbs, baseAbs) {
  const cmpCandidate = normalizePlatformCmp(candidateAbs);
  const cmpBase = normalizePlatformCmp(baseAbs);
  return cmpCandidate === cmpBase || cmpCandidate.startsWith(`${cmpBase}${path.sep}`);
}

function resolveRealPathOrSelf(absPath) {
  try {
    return fs.realpathSync.native(absPath);
  } catch {
    return path.resolve(absPath);
  }
}

function collectTrustedPlanRoots(repoRoot) {
  const homeDir = os.homedir();
  const roots = [
    repoRoot,
    os.tmpdir(),
    path.join(homeDir, '.gemini', 'antigravity', 'brain'),
    path.join(homeDir, '.claude'),
  ];
  if (process.env.AEGIS_PLAN_DIR) roots.push(path.resolve(process.env.AEGIS_PLAN_DIR));
  return roots.map(resolveRealPathOrSelf);
}

function hasGitSegment(relOrAbsPath) {
  return relOrAbsPath.replace(/\\/g, '/').split('/').includes('.git');
}

function findDeepestExistingAncestor(targetPath) {
  let cursor = path.dirname(targetPath);
  while (cursor && !fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return cursor;
}

function lstatSafe(absPath) {
  try {
    return fs.lstatSync(absPath);
  } catch {
    return null;
  }
}

function resolveSafeOutPath(repoRoot, rawOutPath) {
  const relCandidate = (rawOutPath ? rawOutPath : DEFAULT_DOSSIER_REL_PATH).replace(/\\/g, '/').replace(/^\.\//, '');
  if (!MARKDOWN_EXT_RE.test(relCandidate) || hasGitSegment(relCandidate)) {
    return { ok: false, error: `Destino --out inválido ("${relCandidate}"): exige arquivo .md dentro de scratch/.` };
  }
  const realRoot = resolveRealPathOrSelf(repoRoot);
  const scratchAbs = path.resolve(realRoot, 'scratch');
  const targetAbs = path.resolve(realRoot, relCandidate);
  if (!isPathInsideDir(targetAbs, scratchAbs) || targetAbs === scratchAbs) {
    return { ok: false, error: `Destino --out bloqueado (CWE-73): permitido apenas dentro de scratch/*.md ("${relCandidate}").` };
  }
  const scratchStat = lstatSafe(scratchAbs);
  if (scratchStat?.isSymbolicLink()) {
    return { ok: false, error: 'Destino --out bloqueado (CWE-22): diretório scratch/ é symlink.' };
  }
  const ancestorReal = resolveRealPathOrSelf(findDeepestExistingAncestor(targetAbs));
  const allowedBase = scratchStat ? resolveRealPathOrSelf(scratchAbs) : realRoot;
  const ancestorValid = scratchStat
    ? isPathInsideDir(ancestorReal, allowedBase)
    : normalizePlatformCmp(ancestorReal) === normalizePlatformCmp(realRoot);
  if (!ancestorValid) {
    return { ok: false, error: 'Destino --out bloqueado (CWE-22): escape por symlink fora de scratch/.' };
  }
  if (lstatSafe(targetAbs)?.isSymbolicLink()) {
    return { ok: false, error: 'Destino --out bloqueado (CWE-22): symlink não permitido no destino.' };
  }
  return { ok: true, absPath: targetAbs, relPath: path.relative(realRoot, targetAbs).replace(/\\/g, '/') };
}

function resolveSafePlanPath(repoRoot, rawPlanPath) {
  if (!rawPlanPath) return { ok: false, error: 'Flag --prepare-plan-review exige --plan <caminho.md>.' };
  const candidateAbs = path.isAbsolute(rawPlanPath) ? path.resolve(rawPlanPath) : path.resolve(repoRoot, rawPlanPath);
  if (!fs.existsSync(candidateAbs)) return { ok: false, error: `Plano não encontrado: "${rawPlanPath}".` };
  const realPlan = resolveRealPathOrSelf(candidateAbs);
  const stat = fs.statSync(realPlan);
  if (!stat.isFile()) return { ok: false, error: `Caminho --plan não é arquivo regular: "${rawPlanPath}".` };
  const posixPlan = realPlan.replace(/\\/g, '/');
  if (!MARKDOWN_EXT_RE.test(posixPlan) || hasGitSegment(posixPlan) || isSensitiveDossierPath(posixPlan)) {
    return { ok: false, error: `Plano bloqueado por segurança (CWE-22/CWE-200): "${rawPlanPath}".` };
  }
  const trusted = collectTrustedPlanRoots(repoRoot);
  if (!trusted.some((root) => isPathInsideDir(realPlan, root))) {
    return { ok: false, error: `Plano fora das raízes confiáveis (CWE-22): "${rawPlanPath}".` };
  }
  return { ok: true, absPath: realPlan };
}

/**
 * Valida fail-closed os parâmetros --plan e --out antes de gravar qualquer carimbo ou registro em .git/.
 * Exemplo: validatePlanReviewInputs({ repoRoot: process.cwd(), planPath: 'implementation_plan.md' })
 * @param {{ repoRoot: string, planPath: string, outPath?: string }} options
 */
export function validatePlanReviewInputs({ repoRoot, planPath, outPath = '' }) {
  const planCheck = resolveSafePlanPath(repoRoot, planPath);
  if (!planCheck.ok) return { ok: false, error: planCheck.error };
  const outCheck = resolveSafeOutPath(repoRoot, outPath);
  if (!outCheck.ok) return { ok: false, error: outCheck.error };
  return { ok: true, planAbsPath: planCheck.absPath, outAbsPath: outCheck.absPath, outRelPath: outCheck.relPath };
}

function readPlanTextCapped(planAbsPath) {
  const raw = fs.readFileSync(planAbsPath, 'utf8');
  if (Buffer.byteLength(raw, 'utf8') <= MAX_PLAN_BYTES) return raw;
  const sliced = Buffer.from(raw, 'utf8').subarray(0, MAX_PLAN_BYTES).toString('utf8');
  return `${sliced}\n\n> [AVISO: plano truncado em ${MAX_PLAN_BYTES} bytes — leia o restante via read_file se necessário.]`;
}

function normalizeBlastTargets(blastReport) {
  if (Array.isArray(blastReport?.targets)) return blastReport.targets;
  return blastReport ? [blastReport] : [];
}

function formatSymbolsLine(targetReport) {
  const symbols = (targetReport.exportedSymbols ?? []).map((sym) => `${sym.name} (L${sym.line})`).slice(0, 25);
  return symbols.length > 0 ? `- **Símbolos exportados:** ${symbols.join(', ')}` : '';
}

function formatConsumersSummary(targets) {
  const rows = [];
  for (const targetReport of targets) {
    if (targetReport.error || !targetReport.target) continue;
    const consumers = Object.entries(targetReport.consumerSymbolMap ?? {});
    for (const [consumerFile, info] of consumers) {
      const syms = Array.isArray(info?.symbols) ? info.symbols.join(', ') : '';
      const symLabel = syms ? syms : 'import';
      rows.push(`- \`${targetReport.target}\` → \`${consumerFile}\` (L${info?.line ?? '?'}: ${symLabel})`);
    }
  }
  return rows.length > 0 ? rows.join('\n') : '- Nenhum consumidor direto detectado no grafo.';
}

function readSafeTargetSnippet(realRoot, targetReport, budgetState) {
  const relTarget = String(targetReport.target).replace(/\\/g, '/');
  if (isSensitiveDossierPath(relTarget) || hasGitSegment(relTarget)) return { body: '[CONTEÚDO OMITIDO POR SEGURANÇA]', truncated: false };
  const absTarget = path.resolve(realRoot, relTarget);
  const preStat = lstatSafe(absTarget);
  if (!preStat) return { body: '[Arquivo ausente no disco]', truncated: false };
  if (preStat.isSymbolicLink()) return { body: '[CONTEÚDO OMITIDO POR SEGURANÇA]', truncated: false };
  const realTarget = resolveRealPathOrSelf(absTarget);
  if (!isPathInsideDir(realTarget, realRoot)) return { body: '[CONTEÚDO OMITIDO — FORA DA RAIZ]', truncated: false };
  const posixReal = realTarget.replace(/\\/g, '/');
  if (isSensitiveDossierPath(posixReal) || hasGitSegment(posixReal)) return { body: '[CONTEÚDO OMITIDO POR SEGURANÇA]', truncated: false };
  if (!fs.statSync(realTarget).isFile()) return { body: '[Arquivo ausente no disco]', truncated: false };
  const rawBuf = fs.readFileSync(realTarget);
  if (rawBuf.subarray(0, BINARY_PROBE_BYTES).includes(0)) return { body: '[CONTEÚDO BINÁRIO OMITIDO]', truncated: false };
  return sliceTargetTextByBudget(rawBuf.toString('utf8'), budgetState);
}

function sliceTargetTextByBudget(fullText, budgetState) {
  const remaining = Math.max(0, MAX_TOTAL_TARGETS_BYTES - budgetState.usedBytes);
  const byteLimit = Math.min(MAX_TARGET_FILE_BYTES, remaining);
  const lines = fullText.split(/\r?\n/);
  const overLines = lines.length > MAX_TARGET_FILE_LINES;
  const lineSliced = overLines ? lines.slice(0, MAX_TARGET_FILE_LINES).join('\n') : fullText;
  const overBytes = Buffer.byteLength(lineSliced, 'utf8') > byteLimit;
  const finalText = overBytes ? Buffer.from(lineSliced, 'utf8').subarray(0, byteLimit).toString('utf8') : lineSliced;
  budgetState.usedBytes += Buffer.byteLength(finalText, 'utf8');
  return { body: finalText, truncated: overLines || overBytes };
}

function renderSingleTargetSection(realRoot, targetReport, budgetState) {
  if (targetReport.error || !targetReport.target) {
    return `### ⚠️ Alvo não resolvido\n- ${targetReport.error ?? 'Alvo ausente no grafo.'}`;
  }
  const relTarget = String(targetReport.target).replace(/\\/g, '/');
  if (targetReport.plannedNewFile) {
    return `### 📄 \`${relTarget}\` *(Arquivo novo planejado via \`--new\` — ainda não existe no disco)*`;
  }
  const { body, truncated } = readSafeTargetSnippet(realRoot, targetReport, budgetState);
  if (truncated) budgetState.truncatedFiles.push(relTarget);
  const symbolsLine = formatSymbolsLine(targetReport);
  const truncNote = truncated
    ? `\n> [TRUNCADO em ${MAX_TARGET_FILE_LINES} linhas / ${MAX_TARGET_FILE_BYTES} bytes — use \`read_file\` apenas para trechos adicionais.]`
    : '';
  return [
    `### 📄 \`${relTarget}\` (Camada: \`${targetReport.layer ?? 'N/A'}\` | Risco: \`${targetReport.riskLevel ?? 'N/A'}\`)`,
    ...(symbolsLine ? [symbolsLine] : []),
    '```',
    body,
    '```',
    ...(truncNote ? [truncNote] : []),
  ].join('\n');
}

function writeTextAtomic(outAbsPath, content) {
  fs.mkdirSync(path.dirname(outAbsPath), { recursive: true });
  const tempPath = `${outAbsPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempPath, content, 'utf8');
    fs.renameSync(tempPath, outAbsPath);
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
}

function resolveDossierProjectContext(realRoot, blastReport, included) {
  const hasPrecomputed = Array.isArray(blastReport?.requiredProjectRules) && Array.isArray(blastReport?.projectCustomSkills);
  if (hasPrecomputed) {
    return {
      requiredProjectRules: blastReport.requiredProjectRules,
      projectCustomSkills: blastReport.projectCustomSkills,
    };
  }
  const fallback = inspectProjectSkillsAndRules(realRoot, included);
  return { requiredProjectRules: fallback.requiredProjectRules, projectCustomSkills: fallback.projectCustomSkills };
}

function formatCustomItemBadge(item) {
  const suffix = item.description ? ` — ${item.description}` : '';
  return `\`${item.name}\` (\`${item.path}\`${suffix})`;
}

function formatProjectCustomSummaryLines(realRoot, blastReport, included) {
  const { requiredProjectRules, projectCustomSkills } = resolveDossierProjectContext(realRoot, blastReport, included);
  const rulesText = requiredProjectRules.length > 0
    ? requiredProjectRules.map(formatCustomItemBadge).join('; ')
    : 'nenhuma rule customizada obrigatória';
  const skillsText = projectCustomSkills.length > 0
    ? projectCustomSkills.map(formatCustomItemBadge).join('; ')
    : 'nenhuma skill customizada do projeto';
  return [
    `- **Rules Específicas do Projeto (\`requiredProjectRules\`):** ${rulesText}`,
    `- **Skills Específicas do Projeto (\`projectCustomSkills\`):** ${skillsText}`,
  ];
}

function buildDossierHeaderAndSummary({ realRoot, blastReport, included, targets }) {
  const rawDocsList = blastReport?.docsUpdateScope?.recommendedDocs ?? [];
  const docsScope = rawDocsList.length > 0 ? rawDocsList.join(', ') : 'nenhum estrutural';
  const targetsSummary = included.length > 0 ? included.map((f) => `\`${f}\``).join(', ') : 'nenhum';
  const microGateLine = blastReport?.recommendedTestCommand
    ? [`- **Micro-Gate Recomendado (BUILD):** \`${blastReport.recommendedTestCommand}\``]
    : [];
  return [
    '# 🐠 Dossiê Pré-Montado — 1º Portão Goldfish (Cold Spec Review)',
    '',
    '> **Instrução ao Auditor Frio:** Todos os insumos essenciais (plano, impacto `blast-radius`, consumidores e código-alvo) estão empacotados abaixo. Evite `read_file` redundantes; leia outros arquivos apenas se houver truncamento explícito.',
    '> Audite os 4 eixos oficiais (**P1** Pre-Mortem/Multi-OS/CWE, **P2** Navalha de Occam/Clean Code, **P3** Efeitos Colaterais, **P4** DAG/BDD 1:1/Acervo Documental), retorne a Tabela Anti-Inferência (`GF-01..N`) e o veredito: `APROVADO`, `APROVADO COM RESSALVAS` (ajustes locais, 1 passada) ou `REPROVADO ESTRUTURAL` (apenas se exigir novos arquivos fora do `blast-radius`, mudança de schema/contrato público, nova fronteira de segurança ou mudança de escopo pós-decisão humana).',
    '<!-- aegis:static-prefix-end -->',
    '',
    '## 1. Resumo Determinístico (`blast-radius`)',
    `- **Ceremony Tier:** \`${blastReport?.ceremonyTier ?? 'N/A'}\` | **Superfície de Segurança:** \`${Boolean(blastReport?.securitySurfaceTouched)}\``,
    `- **Docs Recomendados (\`docsUpdateScope\`):** ${docsScope}`,
    `- **Alvos Avaliados (${included.length}):** ${targetsSummary}`,
    ...formatProjectCustomSummaryLines(realRoot, blastReport, included),
    ...microGateLine,
    '',
    '### Consumidores Diretos no Grafo',
    formatConsumersSummary(targets),
  ];
}

/**
 * Gera atomicamente o dossiê pré-montado do 1º Portão Goldfish em scratch/plan_review_dossier.md.
 * Exemplo: generatePlanReviewDossier({ repoRoot: process.cwd(), planPath: 'implementation_plan.md', blastReport })
 * @param {{ repoRoot: string, planPath: string, blastReport: any, outPath?: string }} options
 */
export function generatePlanReviewDossier({ repoRoot, planPath, blastReport, outPath = '' }) {
  const checked = validatePlanReviewInputs({ repoRoot, planPath, outPath });
  if (!checked.ok) throw new Error(checked.error);
  const realRoot = resolveRealPathOrSelf(repoRoot);
  const targets = normalizeBlastTargets(blastReport);
  const budgetState = { usedBytes: 0, truncatedFiles: /** @type {string[]} */ ([]) };
  const targetSections = targets.map((t) => renderSingleTargetSection(realRoot, t, budgetState));
  const included = targets.filter((t) => !t.error && t.target).map((t) => String(t.target).replace(/\\/g, '/'));
  const markdown = [
    ...buildDossierHeaderAndSummary({ realRoot, blastReport, included, targets }),
    '',
    '## 2. Plano de Implementação (`implementation_plan.md`)',
    readPlanTextCapped(checked.planAbsPath),
    '',
    '## 3. Arquivos-Alvo Empacotados',
    ...targetSections,
    '',
  ].join('\n');
  writeTextAtomic(checked.outAbsPath, markdown);
  return {
    path: checked.outRelPath,
    bytes: Buffer.byteLength(markdown, 'utf8'),
    targetFilesIncluded: included,
    truncatedFiles: budgetState.truncatedFiles,
  };
}
