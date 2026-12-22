#!/usr/bin/env node
/**
 * templates/scripts/blast-radius-heuristics.mjs — Heurísticas, Classificação de Tiers & Formatadores do Blast Radius
 *
 * Submódulo profundo extraído de `blast-radius.mjs` (Issue #15 / R1) cobrindo resolução de raiz,
 * superfície de segurança, camadas/eixos (Regra 1.11), classificação de Ceremony Tiers
 * (`DOC_OR_CHORE` / `XS_EXPRESS` / `FULL_EGM_DAG`), injeção de skills contextuais/UI e
 * renderização de dossiê Goldfish, saída humana e JSON `--compact` (zero ciclos).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonSafe, resolveRepoRoot, resolveScriptRepoRoot } from './aegis-runtime-core.mjs';
import { classifyRepoFile } from './aegis-project-topology.mjs';
import { isPolyglotTestFile } from './blast-radius-polyglot.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HIGH_RISK_CONSUMER_THRESHOLD = 5;
const MAX_XS_EXPRESS_PROD_FILES = 3;
const MAX_SURGICAL_EXPRESS_PROD_FILES = 2;
const MAX_SURGICAL_EXPRESS_CONSUMERS = 1;
const BLAST_CONFIG_CACHE = new Map();

const PERSISTENCE_LAYER_TOKENS = ['db/', 'database/', 'migrations/', 'storage/', 'repositories/', 'prisma/', 'firestore', 'firebase/'];

const LAYER_RULES = [
  { test: (/** @type {string} */ n) => n.includes('export/') || n.includes('publish/'), id: 'PUBLICATION', label: 'Exportação & Publicação de Artefatos' },
  { test: (/** @type {string} */ n) => n.includes('app/api/') || n.includes('routes/') || n.includes('controllers/'), id: 'CORE', label: 'Core Handlers & Rotas de API' },
  { test: (/** @type {string} */ n) => n.includes('components/') || n.includes('pages/') || n.includes('app/'), id: 'CLIENTS', label: 'Borda & Componentes de Interface' },
  { test: (/** @type {string} */ n) => n.includes('ai/') || n.includes('prompts/') || n.includes('services/'), id: 'SERVICES', label: 'Motores de Domínio, Serviços & IA' },
  { test: (/** @type {string} */ n) => PERSISTENCE_LAYER_TOKENS.some((tok) => n.includes(tok)), id: 'PERSISTENCE', label: 'Persistência & Resiliência de Estado' },
];

const GOVERNANCE_AXIS_RULES = [
  {
    id: 'B_SECURITY_HARDENING',
    label: 'Eixo B — Segurança & Hardening / CWE',
    regex: /(?:^|\/|[._-])(?:oidc|auth|sanitize|prompt-shield|security|permissions|rbac|jwt|oauth)(?:[._-]|\/|$)|(?:^|\/)(?:firestore|storage)\.rules$/i,
  },
  {
    id: 'A_INFRA_SERVERLESS',
    label: 'Eixo A — Infraestrutura & Runtime',
    regex: /(?:Dockerfile|docker-compose|cloudbuild|terraform|k8s\/|infra\/|workers?\/|queues?\/|\.github\/workflows\/)/i,
  },
  {
    id: 'C_AI_AND_DOMAIN',
    label: 'Eixo C — Lógica de Domínio & Motores de IA',
    regex: /(?:^|\/)(?:ai|prompts|llm|agents?|domain|services|pkg|internal|crates)\//i,
  },
  {
    id: 'E_PERSISTENCE_STATE',
    label: 'Eixo E — Persistência & Estado',
    regex: /(?:^|\/)(?:db|database|migrations|schemas?|storage|repositories|prisma)\/|firestore|firebase\//i,
  },
];

const FALLBACK_CACHE_SEGMENT_REGEX = /(?:^|\/)fallback-cache(?:\/|$)/i;

const GOVERNANCE_SURFACE_REGEX =
  /^(?:harness\.config\.json|AGENTS\.md|CLAUDE\.md|\.github\/workflows\/.*|\.agents?\/hooks\.json|\.claude\/settings\.json|\.mcp\.json|\.agents?\/scripts\/.*|\.opencode\/plugins\/.*|\.husky\/.*|\.githooks\/.*|scripts\/aegis-.*)$/i;

const AEGIS_SOURCE_REPO_SURFACE_REGEX = /^(?:bin\/(?:init-harness|mcp-setup)\.mjs|bin\/lib\/.+|templates\/scripts\/.+)$/i;

const DEFAULT_SECURITY_SURFACE_REGEX =
  /(?:^|\/)(?:api|routes|routers|endpoints|handlers|webhooks?|auth|oidc|security|storage|ai|prompts|workers?|cmd\/api|internal\/auth|app\/Http\/Controllers)(?:\/|$)|(?:^|\/|[._-])(?:auth|oidc|security|webhook|prompt-shield|sanitize|jwt|oauth|rbac)(?:[._-]|\/|$)|(?:^|\/)(?:main\.py|schemas\.py|firestore\.rules|storage\.rules)$/i;

export const SAFE_ENV_TEMPLATE_REGEX = /^(?:.*\/)?\.env\.(?:example|sample|template)$/i;

const EXECUTABLE_CODE_EXT_SET = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.pyw', '.go', '.rs', '.java', '.kt', '.kts', '.cs', '.dart', '.swift', '.php', '.rb',
  '.sh', '.bash', '.zsh', '.ps1', '.psm1', '.bat', '.cmd', '.sql', '.wasm',
  '.c', '.cpp', '.cc', '.h', '.hpp', '.vue', '.svelte', '.astro',
]);

const BLOCKED_CHORE_SURFACE_REGEX = new RegExp([
  '(?:^|/)(?:package\\.json|package-lock\\.json|pnpm-lock\\.yaml|yarn\\.lock|bun\\.lockb?|npm-shrinkwrap\\.json',
  '|pyproject\\.toml|requirements[^/]*\\.txt|Pipfile(?:\\.lock)?|poetry\\.lock|uv\\.lock',
  '|go\\.mod|go\\.sum|Cargo\\.toml|Cargo\\.lock|composer\\.json|composer\\.lock',
  '|pom\\.xml|build\\.gradle(?:\\.kts)?|settings\\.gradle(?:\\.kts)?|pubspec\\.(?:ya?ml|lock)|Package\\.swift|Podfile(?:\\.lock)?',
  '|[^/]+\\.(?:csproj|sln|props|targets)|Makefile|CMakeLists\\.txt|tsconfig[^/]*\\.json|jsconfig[^/]*\\.json',
  '|Dockerfile(?:\\.[^/]+)?|Containerfile(?:\\.[^/]+)?|(?:docker-)?compose[^/]*\\.ya?ml',
  '|schema[^/]*\\.prisma|(?:firestore|storage)\\.rules|firebase\\.json|apphosting[^/]*\\.ya?ml|cloudbuild[^/]*\\.ya?ml|[^/]+\\.tf',
  '|eslint\\.config\\.[^/]+|\\.eslintrc[^/]*|vitest\\.config\\.[^/]+|jest\\.config\\.[^/]+|playwright\\.config\\.[^/]+',
  '|knip\\.jsonc?|\\.dependency-cruiser\\.[^/]+|sgconfig\\.ya?ml',
  '|\\.gitlab-ci[^/]*\\.ya?ml|[^/]+\\.(?:pem|key|p12|pfx|jks|keystore)|.*credentials[^/]*\\.json|.*service-account[^/]*\\.json)$',
  '|^(?:\\.github/(?:workflows|actions)/.+|k8s/.+|helm/.+|infra/.+|terraform/.+)$',
].join(''), 'i');

const ENV_ANY_DOTFILE_REGEX = /(?:^|\/)\.env(?:\.[^/]+)?$/i;

const INERT_DOC_EXT_SET = new Set([
  '.md', '.mdx', '.markdown', '.txt', '.rst', '.adoc',
  '.mmd', '.mermaid', '.excalidraw', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf',
]);

const INERT_CONFIG_BASENAME_REGEX =
  /^(?:LICENSE(?:\.[^/]+)?|NOTICE(?:\.[^/]+)?|AUTHORS(?:\.[^/]+)?|CODEOWNERS|OWNERS|CHANGELOG(?:\.[^/]+)?|\.editorconfig|\.gitignore|\.gitattributes|\.npmignore|\.dockerignore|\.gcloudignore|\.prettierignore|\.eslintignore|\.mailmap|\.nvmrc|\.node-version|\.python-version|\.tool-versions|\.(?:prettierrc|markdownlint|yamllint|cspell)(?:\.(?:json|jsonc|ya?ml|toml))?|(?:prettier|markdownlint|cspell)\.config\.json)$/i;

const INERT_SCOPED_DIR_REGEX = /^(?:docs\/.+|\.agents?\/rules\/.+)$/i;

const WEB_FILE_REGEX = /\.(?:tsx|jsx|css|scss|html|vue|svelte)$/i;
const STRUCTURAL_MANIFEST_REGEX = /(?:^|\/)(?:package\.json|pyproject\.toml|requirements\.txt|go\.mod|Cargo\.toml|Dockerfile(?:\.[^/]+)?|docker-compose[^/]*\.ya?ml|schema[^/]*\.prisma)$/i;

export const WEB_FRONTEND_SKILLS = [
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

/**
 * Resolve deterministicamente a raiz do projeto mesmo quando o script reside em `templates/scripts/`, `.agents/scripts/` ou `.agent/scripts/` (GF-02).
 * Exemplo: const root = resolveDefaultRootDir();
 * @param {string} [scriptDir]
 * @returns {string}
 */
export function resolveDefaultRootDir(scriptDir = __dirname) {
  return resolveScriptRepoRoot(scriptDir);
}

/**
 * Resolve o diretório raiz ativo do repositório a partir de caminho explícito, `process.cwd()` ou localização do script.
 * Exemplo: const root = resolveActiveRoot();
 * @param {string} [explicitRootDir]
 * @returns {string}
 */
export function resolveActiveRoot(explicitRootDir = undefined) {
  if (explicitRootDir) return path.resolve(explicitRootDir);
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, '.git'))) return resolveRepoRoot(cwd);
  return resolveDefaultRootDir();
}

/**
 * Normaliza caminhos relativos ao repositório para formato POSIX sem `./` ou `/` inicial.
 * Exemplo: normalizeRepoRelativePath('./src\\app.ts') === 'src/app.ts'
 * @param {string} filePath
 * @returns {string}
 */
export function normalizeRepoRelativePath(filePath) {
  return String(filePath ?? '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

function compileSafeRegex(pattern) {
  try {
    return new RegExp(pattern, 'i');
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'invalid_security_regex', pattern, error: String(err) })}\n`);
    }
    return null;
  }
}

function loadHarnessBlastConfig(repoRoot = resolveActiveRoot()) {
  const cfgPath = path.join(repoRoot, 'harness.config.json');
  if (!fs.existsSync(cfgPath)) return { securityRegexes: [] };
  try {
    const { mtimeMs } = fs.statSync(cfgPath);
    const cached = BLAST_CONFIG_CACHE.get(cfgPath);
    if (cached && cached.mtimeMs === mtimeMs) return cached.value;
    const parsed = readJsonSafe(cfgPath, {});
    const rawPatterns = Array.isArray(parsed?.blastRadius?.securityPatterns) ? parsed.blastRadius.securityPatterns : [];
    const securityRegexes = rawPatterns.map(compileSafeRegex).filter(Boolean);
    const value = { securityRegexes };
    BLAST_CONFIG_CACHE.set(cfgPath, { mtimeMs, value });
    return value;
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'blast_config_skip', cfgPath, error: String(err) })}\n`);
    }
    return { securityRegexes: [] };
  }
}

function isAegisSourceRepository(repoRoot) {
  if (!repoRoot) return false;
  return (
    fs.existsSync(path.join(repoRoot, 'sources.manifest.json')) &&
    fs.existsSync(path.join(repoRoot, 'templates', 'AGENTS.template.md'))
  );
}

/**
 * Verifica se um caminho pertence à superfície de segurança sem falso positivo para `author` ou `fallback-cache` (GF-02, GF-03, BDD-10).
 * Exemplo: const sec = isSecuritySurfaceFile('src/auth/guard.ts');
 * @param {string} filePath
 * @param {string} [repoRoot]
 * @returns {boolean}
 */
export function isSecuritySurfaceFile(filePath, repoRoot = resolveActiveRoot()) {
  const norm = normalizeRepoRelativePath(filePath);
  if (!norm || FALLBACK_CACHE_SEGMENT_REGEX.test(norm)) return false;
  if (classifyRepoFile(norm).isTest || isPolyglotTestFile(norm).isTest || norm.startsWith('tests/')) return false;
  if (GOVERNANCE_SURFACE_REGEX.test(norm)) return true;
  if (AEGIS_SOURCE_REPO_SURFACE_REGEX.test(norm) && isAegisSourceRepository(repoRoot)) return true;
  if (DEFAULT_SECURITY_SURFACE_REGEX.test(norm)) return true;
  const { securityRegexes } = loadHarnessBlastConfig(repoRoot);
  return securityRegexes.some((/** @type {RegExp} */ re) => re.test(norm));
}

function isExecutableCodePath(norm) {
  return EXECUTABLE_CODE_EXT_SET.has(path.extname(norm).toLowerCase());
}

function isBlockedChoreOrSecretPath(norm, repoRoot) {
  if (isSecuritySurfaceFile(norm, repoRoot) || BLOCKED_CHORE_SURFACE_REGEX.test(norm)) return true;
  if (ENV_ANY_DOTFILE_REGEX.test(norm)) return !SAFE_ENV_TEMPLATE_REGEX.test(norm);
  return false;
}

function isAllowedInertDocOrChorePath(norm) {
  if (SAFE_ENV_TEMPLATE_REGEX.test(norm)) return true;
  const ext = path.extname(norm).toLowerCase();
  if (INERT_DOC_EXT_SET.has(ext)) return true;
  const baseName = path.posix.basename(norm);
  if (INERT_CONFIG_BASENAME_REGEX.test(baseName)) return true;
  return INERT_SCOPED_DIR_REGEX.test(norm);
}

function countReportGraphConsumers(report) {
  const direct = report.metrics?.directConsumersCount ?? report.directConsumers?.length ?? 0;
  const transitive = report.metrics?.transitiveConsumersCount ?? report.transitiveConsumers?.length ?? 0;
  return direct + transitive;
}

/**
 * Verifica deterministicamente (< 2ms, $0) se um caminho satisfaz as condições sintáticas de `DOC_OR_CHORE` (BDD-05, Issue #20).
 * Exemplo: const isDoc = isDocOrChoreFile('.env.example');
 * @param {string} filePath
 * @param {string} [repoRoot]
 * @returns {boolean}
 */
export function isDocOrChoreFile(filePath, repoRoot = resolveActiveRoot()) {
  const norm = normalizeRepoRelativePath(filePath);
  if (!norm || isExecutableCodePath(norm) || isBlockedChoreOrSecretPath(norm, repoRoot)) return false;
  return isAllowedInertDocOrChorePath(norm);
}

function isDocOrChoreReport(r) {
  if (r.securitySurfaceTouched || countReportGraphConsumers(r) > 0) return false;
  const norm = normalizeRepoRelativePath(r.target);
  if (!norm || isExecutableCodePath(norm) || BLOCKED_CHORE_SURFACE_REGEX.test(norm)) return false;
  if (ENV_ANY_DOTFILE_REGEX.test(norm) && !SAFE_ENV_TEMPLATE_REGEX.test(norm)) return false;
  return isAllowedInertDocOrChorePath(norm);
}

/**
 * Calcula o piso mínimo garantido de skills recomendadas com base nos arquivos avaliados (BDD-06, BDD-06b, GF-04).
 * Exemplo: const skills = computeRecommendedSkills(reports);
 * @param {Array<Record<string, any>>} validReports
 * @returns {string[]}
 */
export function computeRecommendedSkills(validReports) {
  const skills = new Set();
  const hasCode = validReports.some((r) => Boolean(r.securitySurfaceTouched) || !isDocOrChoreReport(r));
  if (hasCode) {
    skills.add('test-driven-development');
    skills.add('code-review-and-quality');
  }
  if (validReports.some((r) => Boolean(r.securitySurfaceTouched))) {
    skills.add('mantis-advise');
  }
  if (validReports.some((r) => WEB_FILE_REGEX.test(String(r.target ?? '')))) {
    for (const webSkill of WEB_FRONTEND_SKILLS) skills.add(webSkill);
  }
  if (validReports.some((r) => r.ceremonyTier === 'FULL_EGM_DAG')) {
    skills.add('egm-goldfish-review');
    skills.add('clean-code-audit');
  }
  return Array.from(skills);
}

function detectLayer(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  const matched = LAYER_RULES.find((rule) => rule.test(norm));
  return matched ? { id: matched.id, label: matched.label } : { id: 'UTILS', label: 'Utilitários & Tipagens' };
}

function detectGovernanceAxis(filePath) {
  const norm = filePath.replace(/\\/g, '/');
  const matched = GOVERNANCE_AXIS_RULES.find((rule) => rule.regex.test(norm));
  if (matched) return { id: matched.id, label: matched.label };
  if (norm.startsWith('backend/') || norm.startsWith('scripts/')) {
    return { id: 'C_AI_AND_DOMAIN', label: 'Eixo C — Lógica de Domínio & Motores de IA' };
  }
  return { id: 'D_UI_AND_EDITOR', label: 'Eixo D — Interface & Experiência do Usuário' };
}

function computeRiskLevel(totalConsumers, directConsumers) {
  const hasCriticalDirect = directConsumers.some((c) => c.includes('route.ts') || c.includes('api/') || c.includes('config'));
  if (totalConsumers >= HIGH_RISK_CONSUMER_THRESHOLD || hasCriticalDirect) return 'HIGH';
  if (directConsumers.length > 0) return 'MEDIUM';
  return 'LOW';
}

/**
 * Classifica camada arquitetural, eixo de governança, superfície de segurança e nível de risco de um alvo.
 * Exemplo: const ctx = classifyTargetContext({ foundNorm: 'src/auth/guard.ts', isTest: false, repoRoot, directConsumers: [], transitiveCount: 0 });
 * @param {{ foundNorm: string; isTest: boolean; repoRoot: string; directConsumers: string[]; transitiveCount: number }} params
 */
export function classifyTargetContext({ foundNorm, isTest, repoRoot, directConsumers, transitiveCount }) {
  const layer = detectLayer(foundNorm);
  const axis = detectGovernanceAxis(foundNorm);
  const securitySurfaceTouched = !isTest && isSecuritySurfaceFile(foundNorm, repoRoot);
  return {
    layer: layer.id,
    layerLabel: layer.label,
    governanceAxis: axis.id,
    governanceAxisLabel: axis.label,
    securitySurfaceTouched,
    relatedDocs: securitySurfaceTouched ? ['workspace/kb/THREAT_MODEL.md'] : [],
    riskLevel: computeRiskLevel(directConsumers.length + transitiveCount, directConsumers),
  };
}

function isReportEligibleForExpress(r) {
  if (r.securitySurfaceTouched) return false;
  const totalConsumers =
    (r.metrics?.directConsumersCount ?? r.directConsumers?.length ?? 0) +
    (r.metrics?.transitiveConsumersCount ?? r.transitiveConsumers?.length ?? 0);
  return totalConsumers === 0 && r.riskLevel === 'LOW' && r.governanceAxis !== 'B_SECURITY_HARDENING';
}

const ENTRYPOINT_CONSUMER_REGEX = /(?:^|\/)(?:index|main|app)\.[cm]?[jt]sx?$/i;

function isConsumerContainedOrEntrypoint(consumerPath, targetSet) {
  return targetSet.has(consumerPath) || ENTRYPOINT_CONSUMER_REGEX.test(normalizeRepoRelativePath(consumerPath));
}

function isReportEligibleForSurgicalExpress(r, targetSet) {
  if (r.securitySurfaceTouched || (r.plannedNewFile && !r.isTest)) return false;
  if (r.riskLevel === 'HIGH' || r.governanceAxis === 'B_SECURITY_HARDENING') return false;
  const direct = Array.isArray(r.directConsumers) ? r.directConsumers : [];
  const transitive = Array.isArray(r.transitiveConsumers) ? r.transitiveConsumers : [];
  if (direct.length > MAX_SURGICAL_EXPRESS_CONSUMERS || transitive.length > MAX_SURGICAL_EXPRESS_CONSUMERS) return false;
  return (
    direct.every((c) => isConsumerContainedOrEntrypoint(c, targetSet)) &&
    transitive.every((c) => isConsumerContainedOrEntrypoint(c, targetSet))
  );
}

function hasCoupledSurgicalPair(prodReports, targetSet) {
  if (prodReports.length !== MAX_SURGICAL_EXPRESS_PROD_FILES) return false;
  return prodReports.some((r) => Array.isArray(r.directConsumers) && r.directConsumers.some((c) => targetSet.has(c)));
}

/**
 * Resolve as flags de portão Goldfish associadas a um `ceremonyTier`.
 * Exemplo: const flags = resolveTierGateFlags('XS_EXPRESS');
 * @param {'DOC_OR_CHORE' | 'XS_EXPRESS' | 'FULL_EGM_DAG'} ceremonyTier
 */
export function resolveTierGateFlags(ceremonyTier) {
  if (ceremonyTier === 'DOC_OR_CHORE') {
    return { planGoldfishRequired: false, codeGoldfishRequired: false, goldfishRequired: false };
  }
  if (ceremonyTier === 'XS_EXPRESS') {
    return { planGoldfishRequired: false, codeGoldfishRequired: true, goldfishRequired: true };
  }
  return { planGoldfishRequired: true, codeGoldfishRequired: true, goldfishRequired: true };
}

function hasDisallowedMultiAxisScope(prodReports, targetSet, scopeHeterogeneity) {
  const prodAxes = new Set(prodReports.map((r) => r.governanceAxis).filter(Boolean));
  const axisCount = prodAxes.size > 0 ? prodAxes.size : (scopeHeterogeneity?.axesTouched?.length ?? 0);
  return axisCount > 1 && !hasCoupledSurgicalPair(prodReports, targetSet);
}

function isSurgicalExpressCandidate(validReports, prodReports, targetSet) {
  if (prodReports.length < 2 || prodReports.length > MAX_SURGICAL_EXPRESS_PROD_FILES) return false;
  return validReports.every((r) => isReportEligibleForSurgicalExpress(r, targetSet));
}

/**
 * Calcula deterministicamente o tier de cerimônia (`DOC_OR_CHORE` | `XS_EXPRESS` | `FULL_EGM_DAG`) (BDD-05).
 * Exemplo: const tier = computeCeremonyTier(validReports);
 * @param {Array<Record<string, any>>} validReports
 * @param {{ stopAndWarnTriggered?: boolean; axesTouched?: string[] }} [scopeHeterogeneity]
 * @returns {'DOC_OR_CHORE' | 'XS_EXPRESS' | 'FULL_EGM_DAG'}
 */
export function computeCeremonyTier(validReports, scopeHeterogeneity) {
  if (!validReports || validReports.length === 0) return 'FULL_EGM_DAG';
  if (scopeHeterogeneity?.stopAndWarnTriggered) return 'FULL_EGM_DAG';
  if (validReports.some((r) => Boolean(r.securitySurfaceTouched))) return 'FULL_EGM_DAG';
  if (validReports.every(isDocOrChoreReport)) return 'DOC_OR_CHORE';

  const prodReports = validReports.filter((r) => !r.isTest && !isDocOrChoreReport(r));
  if (prodReports.length > MAX_XS_EXPRESS_PROD_FILES) return 'FULL_EGM_DAG';

  const targetSet = new Set(validReports.map((r) => r.target).filter(Boolean));
  if (hasDisallowedMultiAxisScope(prodReports, targetSet, scopeHeterogeneity)) return 'FULL_EGM_DAG';
  if (validReports.every(isReportEligibleForExpress)) return 'XS_EXPRESS';
  return isSurgicalExpressCandidate(validReports, prodReports, targetSet) ? 'XS_EXPRESS' : 'FULL_EGM_DAG';
}

/**
 * Avalia heterogeneidade de escopo entre os 5 eixos de governança (Regra 1.11).
 * Exemplo: const het = evaluateScopeHeterogeneity(validReports);
 * @param {Array<Record<string, any>>} validReports
 */
export function evaluateScopeHeterogeneity(validReports) {
  const axesTouched = Array.from(new Set(validReports.map((r) => r.governanceAxis).filter(Boolean)));
  const touchesInfraWithOther = axesTouched.includes('A_INFRA_SERVERLESS') && axesTouched.length > 1;
  const stopAndWarnTriggered = touchesInfraWithOther || axesTouched.length > 2;
  const axesJoined = axesTouched.length > 0 ? axesTouched.join(', ') : 'N/A';
  const reason = stopAndWarnTriggered
    ? `Gatilho Stop-and-Warn (Regra 1.11) ativado: escopo cruza os eixos [${axesTouched.join(', ')}].`
    : `Escopo coeso dentro dos limites da Regra 1.11 (${axesJoined}).`;
  return { axesTouched, stopAndWarnTriggered, reason };
}

/**
 * Calcula a recomendação determinística de atualização da Tríade Viva e Threat Model (`docsUpdateScope`).
 * Exemplo: const scope = computeDocsUpdateScope(validReports);
 * @param {Array<Record<string, any>>} validReports
 */
export function computeDocsUpdateScope(validReports) {
  const hasPlannedNew = validReports.some((r) => Boolean(r.plannedNewFile));
  const hasManifest = validReports.some((r) => STRUCTURAL_MANIFEST_REGEX.test(String(r.target ?? '')));
  const hasSecurity = validReports.some((r) => Boolean(r.securitySurfaceTouched));
  const recommendedDocs = [];
  if (hasPlannedNew || hasManifest) recommendedDocs.push('docs/ARCHITECTURE.md');
  if (hasSecurity) recommendedDocs.push('workspace/kb/THREAT_MODEL.md');
  return {
    structuralChangeDetected: hasPlannedNew || hasManifest,
    recommendedDocs,
    businessRuleTrigger:
      'Atualize docs/PRD.md (e docs/DIRETRIZES_DOMINIO.md se alterar invariantes/termos) tanto em nova quanto em mudança de feature/regra de negócio; bugfix puro ou refactor interno sem alteração de regra/contrato/topologia fica isento.',
  };
}

function formatPlannedNewDossierLine(report) {
  return report.plannedNewFile
    ? '- **Origem:** `plannedNewFile: true` (Arquivo novo planejado — avaliação virtual)'
    : null;
}

function renderTargetDossierSectionMarkdown(report) {
  if (report.error) return `### ❌ Alvo Não Encontrado\n- ${report.error}`;
  const exportedList =
    report.exportedSymbols.length === 0
      ? '_Nenhum símbolo público exportado_'
      : report.exportedSymbols.map((/** @type {{ name: string; kind: string; line: number }} */ s) => `\`${s.name}\` (${s.kind} :L${s.line})`).join(', ');
  const consumerEntries = Object.entries(report.consumerSymbolMap ?? {});
  const consumerLines =
    consumerEntries.length === 0
      ? ['  - _Sem imports nomeados diretos mapeados_']
      : consumerEntries.map(([cPath, meta]) => `  - \`${cPath}:L${meta.line}\` consome: ${meta.symbols.map((/** @type {string} */ s) => `\`${s}\``).join(', ')}`);
  const originLine = formatPlannedNewDossierLine(report);
  const lines = [
    `### 🎯 Alvo: \`${report.target}\``,
    ...(originLine ? [originLine] : []),
    `- **Camada:** \`[${report.layer}]\` ${report.layerLabel}`,
    `- **Eixo de Governança (Regra 1.11):** \`${report.governanceAxis}\` (${report.governanceAxisLabel})`,
    `- **Nível de Risco:** **${report.riskLevel}** (${report.metrics.directConsumersCount} diretos | ${report.metrics.transitiveConsumersCount} transitivos)`,
    `- **Símbolos Públicos Exportados (${report.exportedSymbols.length}):** ${exportedList}`,
    `- **Mapa de Símbolos por Consumidor Direto:**`,
    ...consumerLines,
  ];
  return lines.join('\n');
}

function formatThreatModelDossierLine(multiReport) {
  return multiReport.securitySurfaceTouched
    ? '- **Superfície de Segurança / Threat Model (Regra 1.8):** `workspace/kb/THREAT_MODEL.md` (Leitura Obrigatória)'
    : '- **Superfície de Segurança / Threat Model (Regra 1.8):** _Não acionada diretamente_';
}

/**
 * Renderiza o Dossiê Pré-Compilado em Markdown enxuto para alimentar o subagente `Goldfish Cold Spec Auditor` (`--goldfish`).
 * Exemplo: const markdown = formatGoldfishDossierMarkdown(multiReport);
 * @param {Record<string, any>} multiReport
 */
export function formatGoldfishDossierMarkdown(multiReport) {
  const { scopeHeterogeneity, ceremonyTier, targets, recommendedTestCommand, recommendedE2ECommand } = multiReport;
  const stopAndWarnBadge = scopeHeterogeneity.stopAndWarnTriggered ? '🚨 **SIM (STOP-AND-WARN ATIVADO)**' : '✅ **NÃO (Escopo Coeso)**';
  const targetSections = targets.map((t) => renderTargetDossierSectionMarkdown(t)).join('\n\n');
  const axesDisplay = scopeHeterogeneity.axesTouched.length > 0 ? scopeHeterogeneity.axesTouched.map((a) => `\`${a}\``).join(', ') : '_Nenhum_';
  const unitCmdDisplay = recommendedTestCommand !== '' ? recommendedTestCommand : 'Nenhuma suíte unitária impactada';
  const e2eCmdDisplay = recommendedE2ECommand !== '' ? recommendedE2ECommand : 'Nenhuma suíte E2E impactada';

  return [
    `# 🐠 Dossiê Pré-Compilado para Cold Spec Review (EGM Goldfish)`,
    `## 🧭 Diagnóstico Preventivo de Heterogeneidade (Regra 1.11 — 5 Eixos)`,
    `- **Ceremony Tier:** \`${ceremonyTier}\``,
    formatThreatModelDossierLine(multiReport),
    `- **Eixos Tocados:** ${axesDisplay}`,
    `- **Gatilho Stop-and-Warn:** ${stopAndWarnBadge}`,
    `- **Parecer:** ${scopeHeterogeneity.reason}`,
    `## 📦 Contratos, Símbolos e Dependentes por Arquivo-Alvo\n\n${targetSections}`,
    `## 🧪 Comandos de Verificação Consolidados`,
    `- **TDD Unitário/Integração:** \`${unitCmdDisplay}\``,
    `- **Playwright / Dual E2E (\`.spec.ts\` + \`.mcp.ts\`):** \`${e2eCmdDisplay}\``,
  ].join('\n');
}

function writeStdoutLine(text = '') {
  process.stdout.write(`${text}\n`);
}

function resolveRiskAnsiColor(riskLevel) {
  if (riskLevel === 'HIGH') return '\x1b[31m';
  if (riskLevel === 'MEDIUM') return '\x1b[33m';
  return '\x1b[32m';
}

function printSectionItems(sectionSpec) {
  const { heading, items, emptyMessage, itemPrefix } = sectionSpec;
  writeStdoutLine(heading);
  if (items.length === 0) {
    writeStdoutLine(emptyMessage);
    return;
  }
  items.forEach((/** @type {string} */ item) => writeStdoutLine(`${itemPrefix}${item}\x1b[0m`));
}

/**
 * Imprime o relatório legível em terminal ANSI para um único alvo do Blast Radius.
 * Exemplo: printHumanReadableBlastRadius(result);
 * @param {Record<string, any>} result
 */
export function printHumanReadableBlastRadius(result) {
  const riskColor = resolveRiskAnsiColor(result.riskLevel);
  const newBadge = result.plannedNewFile ? ' \x1b[32m[NOVO PLANEJADO]\x1b[0m' : '';
  writeStdoutLine('\n\x1b[1m\x1b[36m════════════════════════════════════════════════════════════════════\x1b[0m');
  writeStdoutLine(`\x1b[1m💥 ANÁLISE DE BLAST RADIUS: \x1b[37m${result.target}${newBadge}\x1b[0m`);
  writeStdoutLine(`\x1b[1m🏛️  Camada Arquitetural:   \x1b[35m[${result.layer}] ${result.layerLabel}\x1b[0m`);
  writeStdoutLine(`\x1b[1m🧭 Eixo Regra 1.11:       \x1b[34m[${result.governanceAxis}] ${result.governanceAxisLabel}\x1b[0m`);
  writeStdoutLine(`\x1b[1m⚠️  Nível de Risco:        ${riskColor}${result.riskLevel}\x1b[0m`);
  writeStdoutLine(`\x1b[1m⚡ Ceremony Tier:         \x1b[36m${result.ceremonyTier}\x1b[0m`);
  writeStdoutLine('\x1b[36m════════════════════════════════════════════════════════════════════\x1b[0m\n');

  printSectionItems({ heading: `\x1b[1m📥 O que este arquivo consome (${result.directDependencies.length}):\x1b[0m`, items: result.directDependencies, emptyMessage: '   (Nenhuma dependência interna local)', itemPrefix: '   └─ \x1b[90m' });
  printSectionItems({ heading: `\n\x1b[1m💥 Quem depende diretamente deste arquivo (${result.directConsumers.length}):\x1b[0m`, items: result.directConsumers, emptyMessage: '   \x1b[32m✔ Nenhum consumidor direto de aplicação (módulo folha/isolado)\x1b[0m', itemPrefix: '   ├─ \x1b[33m' });
  if (result.transitiveConsumers.length > 0) {
    printSectionItems({ heading: `\n\x1b[1m🌊 Impacto Transitivo (${result.transitiveConsumers.length}):\x1b[0m`, items: result.transitiveConsumers, emptyMessage: '', itemPrefix: '   └─ \x1b[90m' });
  }
  printSectionItems({ heading: `\n\x1b[1m🧪 Suítes de Teste Impactadas (${result.impactedTestSuites.length}):\x1b[0m`, items: result.impactedTestSuites, emptyMessage: '   \x1b[33m⚠️  Nenhum teste unitário consome este arquivo diretamente!\x1b[0m', itemPrefix: '   ✔ \x1b[32m' });
  if (result.impactedE2ESuites.length > 0) {
    printSectionItems({ heading: `\n\x1b[1m🎭 Suítes Dual E2E Impactadas (${result.impactedE2ESuites.length}):\x1b[0m`, items: result.impactedE2ESuites, emptyMessage: '', itemPrefix: '   🎭 \x1b[36m' });
  }

  writeStdoutLine('\n\x1b[36m────────────────────────────────────────────────────────────────────\x1b[0m');
  writeStdoutLine(`\x1b[1mResumo Pré-Voo:\x1b[0m ${result.metrics.directConsumersCount} dependentes diretos | ${result.metrics.impactedTestsCount} suítes de teste | ${result.metrics.impactedE2ECount} suítes E2E.`);
  writeStdoutLine('\x1b[36m────────────────────────────────────────────────────────────────────\x1b[0m\n');
}

function compactSingleTargetSummary(t) {
  return {
    target: t.target,
    plannedNewFile: Boolean(t.plannedNewFile),
    layer: t.layer,
    riskLevel: t.riskLevel,
    ceremonyTier: t.ceremonyTier,
    securitySurfaceTouched: Boolean(t.securitySurfaceTouched),
    metrics: t.metrics,
  };
}

/**
 * Reduz o payload JSON de stdout (--compact) em > 80% preservando todos os campos decisórios (GF-02).
 * Exemplo: const slim = formatCompactBlastPayload(outputPayload);
 * @param {Record<string, any>} payload
 * @returns {Record<string, any>}
 */
export function formatCompactBlastPayload(payload) {
  const base = {
    ceremonyTier: payload.ceremonyTier,
    planGoldfishRequired: payload.planGoldfishRequired,
    codeGoldfishRequired: payload.codeGoldfishRequired,
    goldfishRequired: payload.goldfishRequired,
    securitySurfaceTouched: payload.securitySurfaceTouched,
    docsUpdateScope: payload.docsUpdateScope,
    recommendedTestCommand: payload.recommendedTestCommand,
    recommendedE2ECommand: payload.recommendedE2ECommand,
    recommendedSkills: payload.recommendedSkills,
    projectCustomSkills: payload.projectCustomSkills ?? [],
    requiredProjectRules: payload.requiredProjectRules ?? [],
    ...(payload.planRegistration ? { planRegistration: payload.planRegistration } : {}),
    ...(payload.planReviewDossier ? { planReviewDossier: payload.planReviewDossier } : {}),
  };
  if (Array.isArray(payload.targets)) {
    return { ...base, targets: payload.targets.map(compactSingleTargetSummary) };
  }
  return { ...base, ...compactSingleTargetSummary(payload) };
}
