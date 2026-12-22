#!/usr/bin/env node
/**
 * scripts/review.mjs
 *
 * Motor universal Multi-OS (Windows, Linux, macOS, Containers) do 2º Portão EGM Goldfish.
 * Extrai especificações BDD Gherkin (via GitHub Issue `--issue` ou plano local `--plan`),
 * diff git com contexto de função (`execFileSync`, CWE-78 safe) e pré-injeta telemetria
 * determinística (`scan-clean-code.mjs`) em `scratch/review_prompt.md`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile, execFileSync } from 'node:child_process';
import { isOptionalModuleEnabled } from './aegis-modules.mjs';
import { formatMatchedLessonsSection, matchLessonsForFiles } from './aegis-lessons.mjs';
import { readGateStamp, readJsonSafe, recordGateStamp, resolveGitDir } from './aegis-runtime-core.mjs';
import { buildLivingDocsAuditSection, checkDiagramSourcesStaleness } from './living-docs-check.mjs';
import {
  buildReviewContextSignalsSection,
  buildWiringAndUiAuditSection,
  detectTestOnlyExports,
  detectUiFilesTouched,
  verifyGoldfishVerdict,
} from './goldfish-verifier.mjs';

const finopsTelemetryMod = await import('./aegis-finops-telemetry.mjs').catch(() => null);

export { buildReviewContextSignalsSection, detectTestOnlyExports, detectUiFilesTouched, verifyGoldfishVerdict };

const BDD_LINE_REGEX =
  /^\s*(?:#{1,6}\s+|\d+\.\s+|[-*]\s+)?(?:\*\*|__)?(?:Cen[aá]rio|Dado|Quando|Ent[aã]o|E\s)(?:\*\*|__|:|\b)/i;

const GH_CLI_TIMEOUT_MS = 10000;
const GIT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const NON_INTERACTIVE_CLI_ENV = {
  ...process.env,
  GH_PROMPT_DISABLED: '1',
  GIT_TERMINAL_PROMPT: '0',
};

const DEFAULT_DIFF_EXCLUDES = [
  ':/',
  ':(exclude):/package-lock.json',
  ':(exclude):/*/package-lock.json',
  ':(exclude):/skills-lock.json',
  ':(exclude):/docs/architecture/*',
  ':(exclude):/node_modules/*',
  ':(exclude):/workspace/*',
  ':(exclude):/scratch/*',
];

/**
 * Extrai cláusulas BDD Gherkin (Cenário, Dado, Quando, Então, E) de um texto Markdown.
 * @param {string} rawText
 * @param {string} emptyMessage
 * @returns {string}
 */
export function extractBddClauses(rawText, emptyMessage) {
  const bddLines = String(rawText ?? '')
    .split(/\r?\n/)
    .filter((line) => BDD_LINE_REGEX.test(line));
  return bddLines.length > 0 ? bddLines.join('\n') : emptyMessage;
}

function fetchIssueBodySafe(issueId, root) {
  try {
    return execFileSync('gh', ['issue', 'view', String(issueId)], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: GH_CLI_TIMEOUT_MS,
      env: NON_INTERACTIVE_CLI_ENV,
    });
  } catch (err) {
    process.stderr.write(`[WARN] Falha ao consultar issue #${issueId}: ${err instanceof Error ? err.message : String(err)}\n`);
    return '';
  }
}

function resolvePlanAndBdd({ issueId, issueContent, planPath, context, root }) {
  let planContent = '';
  let hasLocalPlan = false;
  let bddChecklistContent = issueContent
    ? extractBddClauses(issueContent, 'Nenhuma cláusula BDD formal detectada automaticamente; valide os Critérios de Aceite da Issue.')
    : '';
  if (planPath) {
    const fullPlanPath = path.resolve(root, planPath);
    if (fs.existsSync(fullPlanPath)) {
      planContent = fs.readFileSync(fullPlanPath, 'utf8');
      hasLocalPlan = planContent.trim().length > 0;
      bddChecklistContent = extractBddClauses(planContent, 'Nenhuma cláusula BDD detectada no plano.');
    } else {
      process.stderr.write(`[WARN] Plano não encontrado: ${planPath}\n`);
    }
  }
  if (!issueId && !planPath) {
    planContent = context?.trim() ? context.trim() : 'Alteração pontual executada sem GitHub Issue e sem implementation_plan.md.';
    bddChecklistContent = 'Alteração pontual (sem Issue/Plano formal): validar comportamento esperado, testes automatizados e ausência de regressões diretamente sobre o diff.';
  }
  return { issueContent, planContent, hasLocalPlan, bddChecklistContent };
}

/**
 * Carrega requisitos da GitHub Issue (`gh issue view`), do plano local (`--plan`) ou de alteração pontual (`--context`).
 * @param {{ issueId?: string | number; planPath?: string; context?: string; root: string }} params
 */
function readIssueOrPlanRequirements({ issueId, planPath, context, root }) {
  const issueContent = issueId ? fetchIssueBodySafe(issueId, root) : '';
  return resolvePlanAndBdd({ issueId, issueContent, planPath, context, root });
}

/**
 * Lista até 30 issues abertas no repositório para blindagem contra alucinação de escopo.
 * @param {string} root
 * @returns {string}
 */
function fetchOpenIssuesList(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return 'Nenhuma outra issue aberta listada.';
  try {
    const issuesRaw = execFileSync('gh', ['issue', 'list', '--state', 'open', '--limit', '30'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: GH_CLI_TIMEOUT_MS,
      shell: false,
      env: NON_INTERACTIVE_CLI_ENV,
    });
    return issuesRaw.trim() !== '' ? issuesRaw.trim() : 'Nenhuma outra issue aberta listada.';
  } catch {
    return 'Nenhuma outra issue aberta listada.';
  }
}

/**
 * Executa `git add -N` silencioso para incluir arquivos novos no diff sem alterar o stage real.
 * @param {string} root
 * @param {string[]} fileArray
 */
function markIntentToAdd(root, fileArray) {
  const targetArgs =
    fileArray.length > 0
      ? fileArray
      : [':/', ':(exclude):/node_modules/*', ':(exclude):/workspace/*', ':(exclude):/scratch/*'];
  try {
    execFileSync('git', ['add', '-N', '--', ...targetArgs], { cwd: root, encoding: 'utf8', stdio: 'ignore', shell: false });
  } catch {
    // Repositório sem git inicializado ou caminho fora do índice: ignorado com segurança
  }
}

/**
 * Executa um subcomando `git` silenciosamente retornando `stdout` ou string vazia (`maxBuffer` 64 MiB — BDD-08b).
 * @param {string} root
 * @param {string[]} gitArgs
 * @returns {string}
 */
function runSilentGit(root, gitArgs) {
  try {
    return execFileSync('git', gitArgs, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      maxBuffer: GIT_MAX_BUFFER_BYTES,
    });
  } catch {
    return '';
  }
}

/**
 * Coleta `git status --short` e `git diff HEAD --function-context` de forma segura (CWE-78 safe).
 * @param {string} root
 * @param {string[]} fileArray
 */
function collectGitStatusAndDiff(root, fileArray) {
  markIntentToAdd(root, fileArray);
  const statusTargets =
    fileArray.length > 0
      ? fileArray
      : [':/', ':(exclude):/node_modules/*', ':(exclude):/workspace/*', ':(exclude):/scratch/*'];
  const diffTargets = fileArray.length > 0 ? fileArray : DEFAULT_DIFF_EXCLUDES;

  const statusContent = runSilentGit(root, ['status', '--short', '--', ...statusTargets]).trim();
  const headDiff = runSilentGit(root, ['diff', 'HEAD', '--function-context', '--', ...diffTargets]).trim();
  const workingDiff = headDiff !== '' ? headDiff : runSilentGit(root, ['diff', '--function-context', '--', ...diffTargets]).trim();
  return {
    statusContent,
    diffContent: workingDiff !== '' ? workingDiff : 'Nenhum diff encontrado.',
  };
}

/**
 * Localiza o script `scan-clean-code.mjs` priorizando `.agents/scripts/` e `.agent/scripts/` antes de `scripts/` (GF-02).
 * @param {string} root
 * @returns {string | undefined}
 */
export function findCleanCodeScannerPath(root) {
  const candidates = [
    path.join(root, '.agents', 'scripts', 'scan-clean-code.mjs'),
    path.join(root, '.agent', 'scripts', 'scan-clean-code.mjs'),
    path.join(root, 'scripts', 'scan-clean-code.mjs'),
    path.join(root, 'templates', 'scripts', 'scan-clean-code.mjs'),
    path.join(root, 'skills', 'sovereign', 'clean-code-audit', 'scripts', 'scan-clean-code.mjs'),
    path.join(root, '.agents', 'skills', 'clean-code-audit', 'scripts', 'scan-clean-code.mjs'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

/**
 * Verifica se o cache `scratch/clean_code_telemetry.json` está atualizado em relação aos arquivos-alvo (GF-02).
 * @param {string} root
 * @param {string} cachePath
 * @param {string[]} codeFiles
 * @returns {string | null}
 */
function readCachedCleanCodeTelemetry(root, cachePath, codeFiles) {
  if (!fs.existsSync(cachePath) || codeFiles.length === 0) return null;
  try {
    const cacheMtime = fs.statSync(cachePath).mtimeMs;
    const allOlderOrEqual = codeFiles.every((relFile) => {
      const absFile = path.resolve(root, relFile);
      return fs.existsSync(absFile) && fs.statSync(absFile).mtimeMs <= cacheMtime;
    });
    if (!allOlderOrEqual) return null;
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (cached && cached.targetKey === codeFiles.join(',')) return String(cached.reportJson ?? '');
  } catch {
    return null;
  }
  return null;
}

/**
 * Executa um único arquivo/alvo no `scan-clean-code.mjs --json` retornando o objeto parseado.
 * @param {string} root
 * @param {string} scannerPath
 * @param {string} targetArg
 * @returns {Record<string, any> | null}
 */
function executeSingleScannerTarget(root, scannerPath, targetArg) {
  try {
    const out = execFileSync(process.execPath, [scannerPath, '--json', targetArg], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(out);
  } catch (err) {
    const stdout = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout ?? '') : '';
    return stdout.trim().startsWith('{') ? JSON.parse(stdout) : null;
  }
}

/**
 * Executa o scanner determinístico das 22 regras com cache por `mtimeMs` em `scratch/clean_code_telemetry.json` (GF-02).
 * @param {string} root
 * @param {string[]} fileArray
 * @returns {string}
 */
function runPreInjectedCleanCodeScan(root, fileArray) {
  const scannerPath = findCleanCodeScannerPath(root);
  if (!scannerPath) return 'Não executado';

  const codeFiles = fileArray.filter((f) => /\.(?:[cm]?[jt]sx?|py|rb|php|go|rs|java|kt|cs|dart|swift)$/i.test(f));
  const scratchDir = path.join(root, 'scratch');
  const cachePath = path.join(scratchDir, 'clean_code_telemetry.json');
  const cachedJson = readCachedCleanCodeTelemetry(root, cachePath, codeFiles);
  if (cachedJson) return cachedJson;

  const targetsToRun = codeFiles.length > 0 ? codeFiles : ['--changed'];
  const combinedReports = targetsToRun
    .map((targetArg) => executeSingleScannerTarget(root, scannerPath, targetArg))
    .filter(Boolean);
  if (combinedReports.length === 0) return 'Não executado';

  const reportJson = JSON.stringify(combinedReports.length === 1 ? combinedReports[0] : combinedReports, null, 2);
  fs.mkdirSync(scratchDir, { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify({ targetKey: codeFiles.join(','), reportJson }, null, 2), 'utf8');
  return reportJson;
}

/**
 * Lê um resumo enxuto do modelo de ameaças vivo `workspace/kb/THREAT_MODEL.md` (GF-01, GF-07).
 * @param {string} root
 * @returns {string}
 */
export function readThreatModelSummary(root) {
  const tmPath = path.join(root, 'workspace', 'kb', 'THREAT_MODEL.md');
  if (!fs.existsSync(tmPath)) {
    return 'AUSENTE (workspace/kb/THREAT_MODEL.md não encontrado no repositório).';
  }
  const lines = fs
    .readFileSync(tmPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.startsWith('KB_SNAPSHOT:') || l.startsWith('<!-- aegis-surface-hash:') || l.startsWith('| TM-'));
  return lines.length > 0 ? lines.join('\n') : 'PRESENTE (sem linhas TM-* sumarizadas).';
}

function readGateStampSafe(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return null;
  try {
    return readGateStamp(root);
  } catch {
    return null;
  }
}

function buildDeterministicPrecheckSection(stamp) {
  if (stamp?.auditVerifyPassedAt) {
    return [
      `## ✅ PRÉ-VALIDAÇÃO DETERMINÍSTICA CONFIRMADA (\`auditVerifyPassedAt: ${stamp.auditVerifyPassedAt}\`)`,
      '- Clean Code (22 regras / CRAP < 10), dead-code/exports órfãos, fronteiras arquiteturais, links 404, integridade de testes (.skip/.only), .mcp.json/Unicode Bidi e aegis-surface-hash foram **já validados deterministicamente a $0** pelo `audit-verify.mjs` neste HEAD.',
      '- **Foco exclusivo do 2º Goldfish:** não repita lint/Clean Code já verdes; concentre 100% na auditoria semântica (aderência BDD real, compatibilidade zumbi, segurança semântica IDOR/spoofing/race conditions/CWE, simulação mental e Glossário).',
    ].join('\n');
  }
  return '## ⚠️ PRÉ-VALIDAÇÃO DETERMINÍSTICA\n- `audit-verify não carimbado neste HEAD` — execute revisão completa incluindo higiene estática.';
}

function isZeroFindingsReportItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.status === 'verified_by_audit_verify') return true;
  if (!Array.isArray(item.findings) || item.findings.length > 0) return false;
  return !Array.isArray(item.warnings) || item.warnings.length === 0;
}

function formatTelemetryBlock(telemetryContent, hasValidAuditStamp) {
  if (hasValidAuditStamp) {
    try {
      const parsed = JSON.parse(String(telemetryContent ?? ''));
      const reports = Array.isArray(parsed) ? parsed : [parsed];
      if (reports.length > 0 && reports.every(isZeroFindingsReportItem)) {
        return '- Resumo Determinístico ($0): 0 violações nas 22 regras Clean Code / AST (CRAP < 10 confirmado via `auditVerifyPassedAt` neste HEAD).';
      }
    } catch {
      // Mantém saída bruta quando não for JSON estruturado válido
    }
  }
  return `\`\`\`json\n${telemetryContent}\n\`\`\``;
}

function resolveRequirementsSection({ issueId, planPath, issueContent, planContent, hasLocalPlan }) {
  const hasIssueBody = Boolean(String(issueContent ?? '').trim());
  if (issueId && hasLocalPlan) {
    const combined = hasIssueBody
      ? `${issueContent}\n\n- Plano de Implementação Aprovado (\`implementation_plan.md\`):\n${planContent}`
      : planContent;
    return { header: `- Requisitos Exclusivos da Issue #${issueId}:`, body: combined };
  }
  if (issueId) return { header: `- Requisitos Exclusivos da Issue #${issueId}:`, body: issueContent };
  if (planPath) return { header: '- Requisitos Extraídos do Plano de Implementação:', body: planContent };
  return { header: '- Contexto da Alteração Pontual (Sem Issue/Plano):', body: planContent };
}

/**
 * Monta o texto Markdown completo do dossiê para o 2º Portão EGM Goldfish.
 * @param {Record<string, any>} sections
 * @returns {string}
 */
function buildReviewPromptText(sections) {
  const bddLines = sections.suppressDuplicateBdd
    ? []
    : ['- Checklist Extraído de Cláusulas BDD Gherkin (Rastreabilidade 1:1 Obrigatória):', sections.bddChecklistContent];
  return [
    'Papel: Revisor Técnico Sênior (Aegis Engineering Harness (2º Portão EGM Goldfish)).',
    'Contexto:',
    sections.issueOrPlanHeader,
    sections.issueOrPlanContent,
    ...bddLines,
    '- Modelo de Ameaças Vivo (workspace/kb/THREAT_MODEL.md - Regra 1.8):',
    sections.threatModelContent,
    '- Roadmap / Outras Issues da Sequência (Fora do Escopo Desta Revisão):',
    sections.openIssuesContent,
    '- Arquivos Alterados / Removidos (git status --short):\n```text',
    `${sections.statusContent}\n\`\`\``,
    '- Diff da Implementação Atual com Contexto Completo de Função:\n```diff',
    `${sections.diffContent}\n\`\`\``,
    sections.deterministicPrecheckContent ?? '',
    '## 🔌 AUDITORIA DETERMINÍSTICA DE COSTURA (EXPORTS TEST-ONLY & UI SMOKE)',
    sections.wiringAuditContent ?? '- Não avaliado.',
    '## 🔬 TELEMETRIA DETERMINÍSTICA PRÉ-INJETADA (AST / CRAP / 22 Regras)',
    sections.telemetryBlock,
    'Objetivo e Matriz de Avaliação Semântica (4 Eixos):',
    '1. [Eixo 1 - Rastreabilidade BDD 1:1, Costura Real & Anti-Stub]: Cada cláusula "Então" possui asserção comportamental real (sem stubs/no-op) com testes offline-safe e cleanup determinístico?',
    '2. [Eixo 2 - Zero Spec Drift, Wiring (`0 ORPHAN_PRODUCTION_EXPORT`), Compatibilidade Zumbi, Docs & Glossário]: Zero compatibilidade zumbi (`novo ?? legado`)? Tríade Viva atualizada em nova ou alterada feature/regra respeitando o Glossário? Estado legado degrada com segurança? Se tocou UI, há evidência real no navegador?',
    '3. [Eixo 3 - Segurança Semântica & Runtime]: Zero CWE-78, zero SSRF (CWE-918), zero Prototype Pollution, zero AuthZ/IDOR (CWE-284/CWE-639), zero CWE-22, zero segredos/PII em logs, zero fire-and-forget e `??` sobre `||`?',
    '4. [Eixo 4 - Simulação Mental de Execução]: Simule linha a linha buscando bugs lógicos, race conditions, estado legado corrompido e casos de borda não cobertos por AST.',
    'Diretriz: Seja conciso. Categorize apontamentos reais com arquivo/linha. Se íntegro, responda apenas "APROVADO".',
  ].join('\n');
}

/**
 * Persiste os arquivos determinísticos de revisão em `scratch/` (GF-06).
 * @param {{ root: string; prompt: string; issueId?: string | number; planPath?: string }} params
 */
function writeReviewScratchFiles({ root, prompt, issueId, planPath }) {
  const scratchDir = path.join(root, 'scratch');
  if (!fs.existsSync(scratchDir)) {
    fs.mkdirSync(scratchDir, { recursive: true });
  }
  fs.writeFileSync(path.join(scratchDir, 'review_prompt.md'), prompt, 'utf8');
  if (issueId) {
    fs.writeFileSync(path.join(scratchDir, `review_prompt_issue_${issueId}.md`), prompt, 'utf8');
  }
  if (planPath) {
    fs.writeFileSync(path.join(scratchDir, 'review_prompt_plan.md'), prompt, 'utf8');
  }
}

const ARCH_MANIFEST_RE = /(?:^|\/)(?:package\.json|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|Dockerfile(?:\.[^/]+)?|docker-compose[^/]*\.ya?ml|schema[^/]*\.prisma)$/i;
const UI_UX_MANDATORY_SKILLS = [
  'gemini-frontend-design',
  'modern-web-guidance',
  'frontend-ui-engineering',
  'accessibility-engineering',
  'performance-optimization',
  'core-web-vitals',
  'seo',
  'web-quality-audit',
  'browser-testing-with-devtools',
  'ux-engineering',
];

function extractTouchedPathsFromStatus(statusContent) {
  return String(statusContent ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[A-Z?!]{1,2}\s+/, '').trim().replace(/^"+|"+$/g, ''))
    .filter(Boolean)
    .map((p) => (p.includes(' -> ') ? p.split(' -> ').pop().trim() : p).replace(/\\/g, '/'));
}

function buildArchitecturalDriftSignal(root, statusContent) {
  if (!fs.existsSync(path.join(root, 'docs', 'ARCHITECTURE.md'))) return '';
  const touched = extractTouchedPathsFromStatus(statusContent);
  const manifests = touched.filter((p) => ARCH_MANIFEST_RE.test(p));
  if (manifests.length === 0) return '';
  const docsUpdated = touched.some((p) => p === 'docs/ARCHITECTURE.md' || p === 'docs/PRD.md');
  if (docsUpdated) return '';
  return `### ⚠️ LIVING_DOCS_DRIFT_CHECK\n- Manifestos/schemas alterados sem atualização em \`docs/ARCHITECTURE.md\` ou \`docs/PRD.md\`: ${manifests.map((m) => `\`${m}\``).join(', ')}.\n- **Ação para o 2º Auditor Goldfish:** verifique se houve mudança arquitetural ou de stack que exige sincronia in-place na Tríade Viva.`;
}

function buildDiagramStalenessSection(root, statusContent) {
  const touchedFiles = extractTouchedPathsFromStatus(statusContent);
  const { warnings } = checkDiagramSourcesStaleness(root, { touchedFiles });
  if (warnings.length === 0) return '';
  return [
    '### 🗺️ DIAGRAM_STALENESS_CHECK (`<!-- aegis-diagram-sources -->`)',
    ...warnings.map((w) => `- ⚠️ ${w}`),
  ].join('\n');
}

function buildUiUxSkillsChecklistSection(statusContent, diffContent, { uiDesignEnabled = false } = {}) {
  const uiFiles = detectUiFilesTouched(statusContent, diffContent);
  if (uiFiles.length === 0) return '';
  const skills = uiDesignEnabled
    ? UI_UX_MANDATORY_SKILLS
    : UI_UX_MANDATORY_SKILLS.filter((s) => s !== 'gemini-frontend-design');
  const uiDesignNote = uiDesignEnabled ? ', estética (`gemini-frontend-design`)' : '';
  return [
    '### 🎨 CHECKLIST OBRIGATÓRIO DE SKILLS UI/UX (`web-frontend.md` + `ux-engineering`)',
    `- Arquivos de UI tocados (${uiFiles.length}): ${uiFiles.map((f) => `\`${f}\``).join(', ')}`,
    `- Skills obrigatórias para verificação: ${skills.map((s) => `\`${s}\``).join(', ')}`,
    `- Verificar conformidade: ergonomia/microcopy/estados vazios e de erro (\`ux-engineering\`), acessibilidade WCAG (\`accessibility-engineering\`), performance/CWV/SEO (\`performance-optimization\`, \`core-web-vitals\`, \`seo\`, \`web-quality-audit\`), padrões modernos (\`modern-web-guidance\`)${uiDesignNote} e validação visual real (\`browser-testing-with-devtools\`).`,
  ].join('\n');
}

function assembleAuditSections({ root, statusContent, diffContent, planContent, harnessConfig = {} }) {
  const wiringBase = buildWiringAndUiAuditSection(root, statusContent, diffContent);
  const uiDesignEnabled = isOptionalModuleEnabled(harnessConfig, 'uiDesign');
  const livingDocsEnabled = isOptionalModuleEnabled(harnessConfig, 'livingDocs');
  const uiUxChecklist = buildUiUxSkillsChecklistSection(statusContent, diffContent, { uiDesignEnabled });
  const contextSignals = buildReviewContextSignalsSection({ root, statusContent, diffContent, planContent });
  const livingDocsSection = livingDocsEnabled ? buildLivingDocsAuditSection(root, statusContent) : '';
  const diagramStaleness = livingDocsEnabled ? buildDiagramStalenessSection(root, statusContent) : '';
  const driftSignal = livingDocsEnabled ? buildArchitecturalDriftSignal(root, statusContent) : '';
  const lessonsSection = formatMatchedLessonsSection(matchLessonsForFiles(root, extractTouchedPathsFromStatus(statusContent)));
  return [wiringBase, uiUxChecklist, contextSignals, lessonsSection, livingDocsSection, diagramStaleness, driftSignal].filter(Boolean).join('\n\n');
}

function finalizeReviewDossier({ root, issueId, planPath, issueContent, planContent, hasLocalPlan = false, bddChecklistContent, openIssuesContent, statusContent, diffContent, telemetryContent }) {
  const harnessConfig = readJsonSafe(path.join(root, 'harness.config.json'), {});
  const stamp = readGateStampSafe(root);
  const reqSection = resolveRequirementsSection({ issueId, planPath, issueContent, planContent, hasLocalPlan });
  const effectivePlanText = planContent ? planContent : issueContent;
  const wiringAuditContent = assembleAuditSections({ root, statusContent, diffContent, planContent: effectivePlanText, harnessConfig });
  const basePrompt = buildReviewPromptText({
    issueOrPlanHeader: reqSection.header,
    issueOrPlanContent: reqSection.body,
    suppressDuplicateBdd: hasLocalPlan,
    bddChecklistContent,
    threatModelContent: readThreatModelSummary(root),
    openIssuesContent,
    statusContent,
    diffContent,
    deterministicPrecheckContent: buildDeterministicPrecheckSection(stamp),
    wiringAuditContent,
    telemetryBlock: formatTelemetryBlock(telemetryContent, Boolean(stamp?.auditVerifyPassedAt)),
  });
  const finopsEnabled = isOptionalModuleEnabled(harnessConfig, 'finops');
  const finopsSection = finopsEnabled && typeof finopsTelemetryMod?.computeIssueFinOpsMarkdown === 'function'
    ? finopsTelemetryMod.computeIssueFinOpsMarkdown(undefined, { rootDir: root })
    : '';
  const prompt = finopsSection ? `${basePrompt}\n\n${finopsSection}` : basePrompt;

  writeReviewScratchFiles({ root, prompt, issueId, planPath });
  recordReviewGateStamp(root);
  return prompt;
}

/**
 * Gera o dossiê cirúrgico para o 2º Portão EGM Goldfish (GF-02, GF-06).
 * Exemplo: generateReviewDossier({ planPath: 'implementation_plan.md', files: 'src/a.mjs' });
 *
 * @param {{ issueId?: string | number; planPath?: string; context?: string; files?: string; rootDir?: string; skipCleanCodeScan?: boolean }} options
 * @returns {string} Conteúdo Markdown do dossiê gerado
 */
export function generateReviewDossier({ issueId, planPath, context, files, rootDir, skipCleanCodeScan = false }) {
  const root = rootDir ?? process.cwd();
  const fileArray = files ? files.split(',').map((f) => f.trim()).filter(Boolean) : [];
  const { issueContent, planContent, hasLocalPlan, bddChecklistContent } = readIssueOrPlanRequirements({ issueId, planPath, context, root });
  const openIssuesContent = fetchOpenIssuesList(root);
  const { statusContent, diffContent } = collectGitStatusAndDiff(root, fileArray);
  const telemetryContent = skipCleanCodeScan
    ? '{"status":"verified_by_audit_verify","note":"Clean Code 22 regras já validado no mesmo processo via audit-verify --prepare-review"}'
    : runPreInjectedCleanCodeScan(root, fileArray);
  return finalizeReviewDossier({ root, issueId, planPath, issueContent, planContent, hasLocalPlan, bddChecklistContent, openIssuesContent, statusContent, diffContent, telemetryContent });
}

/**
 * Atualiza o carimbo determinístico `reviewDossierGeneratedAt` em `.git/aegis-gate-stamp.json` (GF-03).
 * @param {string} root
 */
function recordReviewGateStamp(root) {
  try {
    resolveGitDir(root);
    recordGateStamp(root, 'reviewDossierGeneratedAt');
  } catch {
    // Repositório sem .git inicializado: carimbo dispensado
  }
}

const CLI_VALUE_FLAGS = {
  '--issue': 'issueId',
  '-IssueNumber': 'issueId',
  '--plan': 'planPath',
  '-PlanPath': 'planPath',
  '--context': 'context',
  '-Context': 'context',
  '--summary': 'context',
  '--files': 'files',
  '-Files': 'files',
  '--root': 'rootDir',
  '--host': 'host',
  '--verdict-file': 'verdictFile',
  '--brain-dir': 'brainDir',
  '--claude-dir': 'claudeDir',
  '--codex-dir': 'codexDir',
  '--opencode-dir': 'opencodeDir',
};

/**
 * Faz o parsing dos argumentos de linha de comando do `review.mjs`.
 * @param {string[]} argv
 */
function parseCliArgs(argv) {
  /** @type {Record<string, any>} */
  const parsed = { verifyGoldfish: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const mappedKey = CLI_VALUE_FLAGS[flag];
    if (mappedKey) {
      parsed[mappedKey] = argv[++i];
    } else if (flag === '--verify-goldfish') {
      parsed.verifyGoldfish = true;
      const next = argv[i + 1];
      if (next && !next.startsWith('-')) parsed.subagentId = argv[++i];
    }
  }
  return parsed;
}

function execFileAsync(bin, args, options) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, options, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

async function fetchIssueBodySafeAsync(issueId, root) {
  try {
    return await execFileAsync('gh', ['issue', 'view', String(issueId)], {
      cwd: root,
      encoding: 'utf8',
      timeout: GH_CLI_TIMEOUT_MS,
      env: NON_INTERACTIVE_CLI_ENV,
    });
  } catch (err) {
    process.stderr.write(`[WARN] Falha ao consultar issue #${issueId}: ${err instanceof Error ? err.message : String(err)}\n`);
    return '';
  }
}

async function fetchOpenIssuesListAsync(root) {
  if (!fs.existsSync(path.join(root, '.git'))) return 'Nenhuma outra issue aberta listada.';
  try {
    const issuesRaw = await execFileAsync('gh', ['issue', 'list', '--state', 'open', '--limit', '30'], {
      cwd: root,
      encoding: 'utf8',
      timeout: GH_CLI_TIMEOUT_MS,
      shell: false,
      env: NON_INTERACTIVE_CLI_ENV,
    });
    return issuesRaw.trim() !== '' ? issuesRaw.trim() : 'Nenhuma outra issue aberta listada.';
  } catch {
    return 'Nenhuma outra issue aberta listada.';
  }
}

/**
 * Versão assíncrona paralela de `generateReviewDossier` (executa chamadas de rede `gh` em paralelo com `git` e telemetria local).
 * @param {{ issueId?: string | number; planPath?: string; context?: string; files?: string; rootDir?: string; skipCleanCodeScan?: boolean }} options
 * @returns {Promise<string>}
 */
export async function generateReviewDossierAsync({ issueId, planPath, context, files, rootDir, skipCleanCodeScan = false }) {
  const root = rootDir ?? process.cwd();
  const fileArray = files ? files.split(',').map((f) => f.trim()).filter(Boolean) : [];
  const issuePromise = issueId ? fetchIssueBodySafeAsync(issueId, root) : Promise.resolve('');
  const openIssuesPromise = fetchOpenIssuesListAsync(root);
  const { statusContent, diffContent } = collectGitStatusAndDiff(root, fileArray);
  const telemetryContent = skipCleanCodeScan
    ? '{"status":"verified_by_audit_verify","note":"Clean Code 22 regras já validado no mesmo processo via audit-verify --prepare-review"}'
    : runPreInjectedCleanCodeScan(root, fileArray);
  const [issueContent, openIssuesContent] = await Promise.all([issuePromise, openIssuesPromise]);
  const { planContent, hasLocalPlan, bddChecklistContent } = resolvePlanAndBdd({ issueId, issueContent, planPath, context, root });
  return finalizeReviewDossier({ root, issueId, planPath, issueContent, planContent, hasLocalPlan, bddChecklistContent, openIssuesContent, statusContent, diffContent, telemetryContent });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const parsed = parseCliArgs(process.argv.slice(2));
    if (parsed.verifyGoldfish) {
      const res = verifyGoldfishVerdict(parsed);
      const out = JSON.stringify({ event: res.ok ? 'goldfish_verified' : 'goldfish_verify_failed', ...res });
      (res.ok ? process.stdout : process.stderr).write(`${out}\n`);
      process.exit(res.ok ? 0 : 1);
    }
    await generateReviewDossierAsync(parsed);
    process.stdout.write('[OK] Dossiê de revisão gerado com sucesso.\n');
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
