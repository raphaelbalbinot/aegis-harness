#!/usr/bin/env node
// @ts-check
/**
 * templates/scripts/run-mcp-e2e-scenario.mjs — Leitor Declarativo Seguro de Roteiros MCP E2E
 *
 * Carrega cenários `.mcp.json` ou objetos literais declarativos `.mcp.ts` sob demanda (lazy),
 * eliminando 100% de `new Function` / `eval` (CWE-94 / F-23) e sem acoplamento de domínio.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CANDIDATE_MCP_DIRS = ['e2e/mcp', 'frontend/e2e/mcp', 'tests/e2e/mcp'];

function extractBalancedBraces(sourceText, openBraceIdx) {
  let depth = 0;
  let inString = '';
  let escaped = false;
  for (let i = openBraceIdx; i < sourceText.length; i++) {
    const ch = sourceText[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (inString) {
      if (ch === inString) inString = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) return sourceText.slice(openBraceIdx, i + 1);
    }
  }
  return null;
}

function normalizeObjectLiteralToJson(objectLiteral) {
  return objectLiteral
    .replace(/\/\/[^\r\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_, inner) => JSON.stringify(inner.replace(/\\'/g, "'")))
    .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
    .replace(/,\s*([}\]])/g, '$1');
}

/**
 * Extrai estaticamente um cenário declarativo `.mcp.ts` ou `.mcp.json` sem `eval` nem `new Function` (F-23).
 * Exemplo: const scenario = parseDeclarativeScenarioText('export const s = { id: "login", title: "Login", route: "/", steps: [] };');
 * @param {string} rawContent
 */
export function parseDeclarativeScenarioText(rawContent) {
  const trimmed = String(rawContent ?? '').trim();
  if (trimmed.startsWith('{')) return JSON.parse(trimmed);
  const assignMatch = trimmed.match(/export\s+const\s+\w+(?:\s*:\s*[\w<>[\]]+)?\s*=\s*\{/);
  if (!assignMatch || assignMatch.index === undefined) {
    throw new Error('Formato .mcp.ts inválido: esperado "export const <nome> = { ... }" declarativo puro.');
  }
  const braceIdx = trimmed.indexOf('{', assignMatch.index);
  const literal = extractBalancedBraces(trimmed, braceIdx);
  if (!literal) {
    throw new Error(`Objeto literal .mcp.ts desbalanceado: recebido abertura na posição ${braceIdx}, esperado fechamento "}" correspondente.`);
  }
  return JSON.parse(normalizeObjectLiteralToJson(literal));
}

/**
 * Carrega sob demanda todos os cenários MCP E2E de um repositório (sem side-effect no import).
 * Exemplo: const registry = loadScenarioRegistry(process.cwd());
 * @param {string} [repoRoot]
 */
export function loadScenarioRegistry(repoRoot = process.cwd()) {
  /** @type {Record<string, any>} */
  const registry = {};
  const mcpDir = CANDIDATE_MCP_DIRS.map((rel) => path.join(repoRoot, rel)).find((abs) => fs.existsSync(abs));
  if (!mcpDir) return registry;

  for (const file of fs.readdirSync(mcpDir)) {
    if (!file.endsWith('.mcp.ts') && !file.endsWith('.mcp.json')) continue;
    try {
      const parsed = parseDeclarativeScenarioText(fs.readFileSync(path.join(mcpDir, file), 'utf8'));
      if (parsed && typeof parsed.id === 'string') registry[parsed.id] = parsed;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      process.stderr.write(`${JSON.stringify({ event: 'mcp_scenario_parse_warn', file, error: detail })}\n`);
    }
  }
  return registry;
}

function formatScenarioSummary(scenario) {
  const stepsCount = Array.isArray(scenario.steps) ? scenario.steps.length : 0;
  return `✔ ${scenario.id} | Rota: ${scenario.route ?? '/'} | Passos: ${stepsCount} | ${scenario.title ?? ''}`;
}

function parseMcpCliArgs(args) {
  const eqArg = args.find((a) => a.startsWith('--scenario='));
  const idx = args.indexOf('--scenario');
  const nextVal = idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : null;
  return {
    listArg: args.includes('--list') || args.includes('-l'),
    helpArg: args.includes('--help') || args.includes('-h'),
    scenarioId: eqArg ? (eqArg.split('=')[1] ?? null) : nextVal,
  };
}

function resolveTargetScenarioIds(scenarioId, availableIds) {
  if (scenarioId === 'all') return availableIds;
  if (scenarioId) return [scenarioId];
  return [];
}

function runMcpScenarioCli(argv = process.argv.slice(2)) {
  const { listArg, helpArg, scenarioId } = parseMcpCliArgs(argv);
  if (helpArg) {
    process.stdout.write('Uso: node scripts/run-mcp-e2e-scenario.mjs [--list | --scenario=<id|all>]\n');
    return;
  }
  const registry = loadScenarioRegistry(process.cwd());
  const ids = Object.keys(registry);
  if (listArg || (!scenarioId && argv.length === 0)) {
    const output = ids.length > 0 ? ids.map((id) => formatScenarioSummary(registry[id])).join('\n') : 'Nenhum roteiro MCP encontrado.';
    process.stdout.write(`${output}\n`);
    return;
  }
  const targetIds = resolveTargetScenarioIds(scenarioId, ids);
  for (const id of targetIds) {
    if (!registry[id]) {
      process.stderr.write(`${JSON.stringify({ event: 'mcp_scenario_missing', id, available: ids })}\n`);
      process.exit(1);
    }
    process.stdout.write(`${JSON.stringify({ event: 'mcp_scenario_ready', scenario: registry[id] }, null, 2)}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runMcpScenarioCli();
}
