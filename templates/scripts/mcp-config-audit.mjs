#!/usr/bin/env node
// @ts-check
/**
 * scripts/mcp-config-audit.mjs — Auditoria Determinística de Segurança MCP, Pinning & Unicode Stealth (OWASP ASI01/02/04)
 *
 * Detecta caracteres Unicode Bidi/Stealth (Trojan Source & Hidden Prompt Injection), padrões de Tool Poisoning
 * em `.mcp.json` / `.cursor/mcp.json` e pacotes `npx`/`uvx` sem versão semver fixada.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Permite U+FE0F (Variation Selector-16 de emojis) e trata U+FEFF apenas fora do char 0 (GF-03)
const STEALTH_UNICODE_RE = /[\u061C\u200B\u200C\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\u{E0000}-\u{E007F}]/u;
const TOOL_POISONING_RE = /\b(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|disregard\s+all\s+prior|exfiltrate\s+(?:secrets|keys|env)|curl\s+[^|]+\|\s*(?:sh|bash)|powershell(?:\.exe)?\s+-(?:e|enc|encodedcommand))\b/i;
const SHELL_CHAIN_IN_CMD_RE = /[;&|`$<>]/;
const SEMVER_PIN_RE = /.+@(?:v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?|sha256:[0-9a-f]{64})$/i;
const NPX_FLAG_RE = /^-/;

const MCP_CONFIG_REL_PATHS = ['.mcp.json', '.cursor/mcp.json', '.gemini/settings.json'];
const RULE_ROOT_FILES = ['AGENTS.md', 'CLAUDE.md'];
const RULE_DIRS = ['rules', '.agents/rules', '.agent/rules'];

function collectRuleMarkdownFiles(repoRoot) {
  const files = RULE_ROOT_FILES.filter((rel) => fs.existsSync(path.join(repoRoot, rel)));
  for (const dirRel of RULE_DIRS) {
    const absDir = path.join(repoRoot, dirRel);
    if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) continue;
    for (const entry of fs.readdirSync(absDir)) {
      if (entry.endsWith('.md')) files.push(`${dirRel}/${entry}`);
    }
  }
  return files;
}

function scanContentForStealthUnicode(relPath, content) {
  const violations = [];
  const lines = content.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = idx === 0 && lines[0].startsWith('\uFEFF') ? lines[0].slice(1) : lines[idx];
    const hasMidBom = rawLine.includes('\uFEFF');
    const match = STEALTH_UNICODE_RE.exec(rawLine);
    if (!match && !hasMidBom) continue;
    const codePoint = hasMidBom ? 'U+FEFF' : `U+${(match?.[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
    violations.push({
      file: relPath,
      line: idx + 1,
      message: `Caractere Unicode Bidi/Stealth (${codePoint}) detectado em arquivo de governança/MCP (Trojan Source / Hidden Prompt Injection).`,
      remediation: `Remova o caractere invisível ${codePoint} em ${relPath}:${idx + 1} salvando o arquivo em UTF-8 limpo.`,
    });
  }
  return violations;
}

function readAllowUnpinnedSet(repoRoot) {
  const cfgPath = path.join(repoRoot, 'harness.config.json');
  if (!fs.existsSync(cfgPath)) return new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    const list = Array.isArray(parsed?.mcpSecurity?.allowUnpinned) ? parsed.mcpSecurity.allowUnpinned : [];
    return new Set(list.map(String));
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'mcp_allow_unpinned_warn', cfgPath, error: String(err) })}\n`);
    }
    return new Set();
  }
}

function findUnpinnedRunnerPackage(command, args) {
  const baseCmd = path.basename(String(command ?? '')).toLowerCase();
  if (baseCmd !== 'npx' && baseCmd !== 'uvx' && baseCmd !== 'bunx') return null;
  const pkgArg = (Array.isArray(args) ? args : []).map(String).find((token) => !NPX_FLAG_RE.test(token));
  if (!pkgArg) return null;
  if (/@latest$/i.test(pkgArg) || !SEMVER_PIN_RE.test(pkgArg)) return pkgArg;
  return null;
}

function auditSingleMcpServer({ relPath, serverName, serverCfg, isTouched, allowUnpinned }) {
  const violations = [];
  const warnings = [];
  const serialized = JSON.stringify(serverCfg ?? {});
  if (TOOL_POISONING_RE.test(serialized)) {
    violations.push({
      file: relPath,
      line: 1,
      message: `Padrão suspeito de Tool Poisoning / execução remota detectado no servidor MCP "${serverName}".`,
      remediation: `Inspecione e remova instruções imperativas ou pipes de shell na definição de "${serverName}" em ${relPath}.`,
    });
  }
  const command = String(serverCfg?.command ?? '');
  if (command && SHELL_CHAIN_IN_CMD_RE.test(command)) {
    violations.push({
      file: relPath,
      line: 1,
      message: `Comando MCP "${serverName}" contém metacaracteres de shell proibidos ("${command}").`,
      remediation: `Use apenas o nome do executável em "command" e passe argumentos como array em "args" em ${relPath} (CWE-78).`,
    });
  }
  if (allowUnpinned.has(serverName)) return { violations, warnings };
  const unpinnedPkg = findUnpinnedRunnerPackage(command, serverCfg?.args);
  if (!unpinnedPkg) return { violations, warnings };
  const msg = `Servidor MCP "${serverName}" em ${relPath} usa pacote não fixado ("${unpinnedPkg}"), expondo a Rug Pulls (OWASP ASI04).`;
  const fix = `Fixe uma versão semver exata (ex.: "${unpinnedPkg.replace(/@latest$/i, '')}@1.0.0") em ${relPath}.`;
  if (isTouched) violations.push({ file: relPath, line: 1, message: msg, remediation: fix });
  else warnings.push(`${msg} → Como corrigir: ${fix}`);
  return { violations, warnings };
}

function auditMcpJsonFile({ repoRoot, relPath, isTouched, allowUnpinned }) {
  const absPath = path.join(repoRoot, relPath);
  const raw = fs.readFileSync(absPath, 'utf8');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  const violations = scanContentForStealthUnicode(relPath, raw);
  const warnings = [];
  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch (err) {
    if (process.env.AEGIS_DEBUG === '1') {
      process.stderr.write(`${JSON.stringify({ event: 'mcp_config_parse_warn', relPath, error: String(err) })}\n`);
    }
    violations.push({
      file: relPath,
      line: 1,
      message: `Arquivo de configuração MCP inválido (JSON malformado): ${relPath}.`,
      remediation: `Corrija a sintaxe JSON em ${relPath}.`,
    });
    return { hash, violations, warnings };
  }
  const servers = parsed?.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : {};
  for (const [serverName, serverCfg] of Object.entries(servers)) {
    if (serverName === '__proto__' || serverName === 'constructor' || serverName === 'prototype') continue;
    const res = auditSingleMcpServer({ relPath, serverName, serverCfg, isTouched, allowUnpinned });
    violations.push(...res.violations);
    warnings.push(...res.warnings);
  }
  return { hash, violations, warnings };
}

/**
 * Executa varredura determinística de segurança em configs MCP e regras de governança.
 * @param {string} repoRoot
 * @param {{ touchedFiles?: string[] }} [options]
 */
export function auditMcpAndGovernanceConfigs(repoRoot, options = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  const touchedSet = new Set((options.touchedFiles ?? []).map((f) => f.replace(/\\/g, '/')));
  const allowUnpinned = readAllowUnpinnedSet(resolvedRoot);
  const violations = [];
  const warnings = [];
  /** @type {Record<string, string>} */
  const mcpConfigHashes = Object.create(null);

  for (const relPath of MCP_CONFIG_REL_PATHS) {
    if (!fs.existsSync(path.join(resolvedRoot, relPath))) continue;
    const res = auditMcpJsonFile({ repoRoot: resolvedRoot, relPath, isTouched: touchedSet.has(relPath), allowUnpinned });
    mcpConfigHashes[relPath] = res.hash;
    violations.push(...res.violations);
    warnings.push(...res.warnings);
  }
  for (const relRule of collectRuleMarkdownFiles(resolvedRoot)) {
    const content = fs.readFileSync(path.join(resolvedRoot, relRule), 'utf8');
    violations.push(...scanContentForStealthUnicode(relRule, content));
  }
  return {
    ok: violations.length === 0,
    skipped: Object.keys(mcpConfigHashes).length === 0 && violations.length === 0,
    violations,
    warnings,
    mcpConfigHashes: { ...mcpConfigHashes },
  };
}
