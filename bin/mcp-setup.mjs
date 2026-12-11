// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeTextResilient } from './lib/skill-sync.mjs';

export const DEFAULT_ZERO_KEY_MCPS = ['chrome-devtools-mcp'];

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'mcp_json_read_warn', filePath, error: String(err) })}\n`);
    }
    return null;
  }
}

/**
 * Mescla de forma pura e não-destrutiva apenas as chaves ausentes de `allowedKeys`.
 * @param {Record<string, any>} existingConfig
 * @param {Record<string, any>} templateConfig
 * @param {{ allowedKeys?: string[]; skipKeys?: Set<string> }} [options]
 */
export function mergeMcpConfig(existingConfig, templateConfig, options = {}) {
  const allowedKeys = options.allowedKeys ?? DEFAULT_ZERO_KEY_MCPS;
  const skipKeys = options.skipKeys ?? new Set();
  const existingServers = existingConfig?.mcpServers && typeof existingConfig.mcpServers === 'object' ? existingConfig.mcpServers : {};
  const templateServers = templateConfig?.mcpServers && typeof templateConfig.mcpServers === 'object' ? templateConfig.mcpServers : {};
  const nextServers = { ...existingServers };
  /** @type {string[]} */
  const added = [];
  for (const key of allowedKeys) {
    if (skipKeys.has(key) || Object.prototype.hasOwnProperty.call(nextServers, key)) continue;
    if (templateServers[key]) {
      nextServers[key] = templateServers[key];
      added.push(key);
    }
  }
  return { merged: { ...existingConfig, mcpServers: nextServers }, added };
}

function writeMergedConfig(filePath, templateConfig, skipKeys) {
  const existing = readJsonSafe(filePath);
  if (existing === null) return { ok: false, added: [] };
  const { merged, added } = mergeMcpConfig(existing, templateConfig, { allowedKeys: DEFAULT_ZERO_KEY_MCPS, skipKeys });
  if (added.length === 0) return { ok: true, added: [] };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  writeTextResilient(filePath, `${JSON.stringify(merged, null, 2)}\n`);
  return { ok: true, added };
}

function collectGlobalMcpKeys(globalPath) {
  const globalConfig = readJsonSafe(globalPath);
  const keys = new Set(Object.keys(globalConfig?.mcpServers ?? {}));
  const mcpDir = path.join(path.dirname(globalPath), 'mcp');
  if (fs.existsSync(mcpDir)) {
    for (const entry of fs.readdirSync(mcpDir, { withFileTypes: true })) {
      if (entry.isDirectory()) keys.add(entry.name);
    }
  }
  return keys;
}

/**
 * Detecta MCPs globais e realiza merge não-destrutivo por projeto ou no global (quando `setupMcp: true`).
 * @param {{ harnessRoot: string; targetDir: string; agentHost: string; setupMcp?: boolean; mcpGlobalPath?: string; print?: (msg: string) => void }} params
 */
export function setupRecommendedMcps({ harnessRoot, targetDir, agentHost, setupMcp = false, mcpGlobalPath, print = () => {} }) {
  const tplPath = path.join(harnessRoot, 'templates', 'configs', 'mcp-servers.template.json');
  const templateConfig = readJsonSafe(tplPath) ?? {};
  const globalPath = mcpGlobalPath ?? path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
  const globalKeys = collectGlobalMcpKeys(globalPath);
  const missingGlobal = DEFAULT_ZERO_KEY_MCPS.filter((k) => !globalKeys.has(k));

  if (agentHost === 'claude' || agentHost === 'all') writeMergedConfig(path.join(targetDir, '.mcp.json'), templateConfig, globalKeys);
  if (agentHost === 'cursor' || agentHost === 'all') writeMergedConfig(path.join(targetDir, '.cursor', 'mcp.json'), templateConfig, globalKeys);

  if (missingGlobal.length === 0) {
    print('✅ [MCP] MCP recomendado (chrome-devtools-mcp) já ativo globalmente.');
    return { missingGlobal, globalAdded: [] };
  }
  if (setupMcp && (agentHost === 'antigravity' || agentHost === 'all')) {
    const res = writeMergedConfig(globalPath, templateConfig, new Set());
    if (res.added.length > 0) print(`✅ [MCP] Adicionados ao config global (${globalPath}): ${res.added.join(', ')}`);
    return { missingGlobal, globalAdded: res.added };
  }
  if (agentHost === 'antigravity' || agentHost === 'all') {
    print(`ℹ️  [MCP] MCPs opcionais ausentes no Antigravity: ${missingGlobal.join(', ')} (rode com --setup-mcp para configurar sem sobrescrever).`);
  }
  return { missingGlobal, globalAdded: [] };
}
