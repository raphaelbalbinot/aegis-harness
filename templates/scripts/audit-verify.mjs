#!/usr/bin/env node
// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  checkRuleFilesBudget,
  checkSkillsFrontmatterBudget,
  diagnoseParallelIssueBlocker,
  recordGateStamp,
} from './aegis-hook-guard.mjs';

const TIMEOUT_MS = 120000;
const ALLOWED_BINS = new Set(['node', 'npm', 'npx', 'pnpm', 'yarn', 'python', 'python3', 'pytest', 'uv', 'ruff', 'mypy', 'php', 'composer', 'phpunit', 'pest', 'phpstan', 'vendor/bin/phpunit', 'vendor/bin/pest', 'vendor/bin/phpstan', 'go', 'cargo', 'mvn', 'gradle', 'dotnet']);
const METACHARS = /([;|&><$`'"\r\n])/;
const EVAL_FLAGS = new Set(['-e', '--eval', '-c', '-r']);
const TOKEN_REGEX = /^[a-zA-Z0-9_./\\@:=+-]+$/;

function parseGateCommand(command) {
  const args = Array.isArray(command) ? command : command.split(/\s+/).filter(Boolean);
  if (args.length === 0) throw new Error('Vazio', { cause: 'empty_command' });
  return args;
}

function validateSafety(args) {
  const executable = args[0];
  if (!ALLOWED_BINS.has(executable)) return false;
  for (const token of args) {
    if (METACHARS.test(token)) return false;
    if (EVAL_FLAGS.has(token) && ['node', 'python', 'python3', 'php'].includes(executable)) return false;
  }
  return true;
}

function resolveWinCommand(executable, args, cwd) {
  if (executable === 'npm' || executable === 'npx') {
    const cliScript = `${executable}-cli.js`;
    const binPath = path.join(path.dirname(process.execPath), 'node_modules', executable, 'bin', cliScript);
    return { bin: process.execPath, finalArgs: [binPath, ...args.slice(1)] };
  }
  try {
    const whereOut = execFileSync('where.exe', [executable], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const resolvedPath = (whereOut.split('\r\n')[0] ?? '');
    if (resolvedPath.endsWith('.cmd') || resolvedPath.endsWith('.bat')) {
      for (const token of args) {
        if (!TOKEN_REGEX.test(token)) throw new Error('Invalido', { cause: 'untrusted_input' });
      }
      return { bin: process.env.ComSpec ?? 'cmd.exe', finalArgs: ['/d', '/s', '/c', resolvedPath, ...args.slice(1)] };
    }
  } catch (error) {
    // Falha silenciosa
  }
  return { bin: executable, finalArgs: args.slice(1) };
}

function runGateCommand(command, cwd) {
  const args = parseGateCommand(command);
  if (!validateSafety(args)) throw new Error('Bloqueado', { cause: 'unsafe_command' });
  const isWin = process.platform === 'win32';
  const { bin, finalArgs } = isWin ? resolveWinCommand(args[0], args, cwd) : { bin: args[0], finalArgs: args.slice(1) };
  return execFileSync(bin, finalArgs, { cwd, shell: false, timeout: TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
}

function processGates(gates, currentIssueId) {
  for (let idx = 0; idx < gates.length; idx++) {
    const gate = gates[idx];
    if (!gate.command) {
      process.stderr.write('Gate sem comando\n');
      process.exit(1);
    }
    try {
      const out = runGateCommand(gate.command, process.cwd());
      if (out) process.stdout.write(out);
    } catch (err) {
      const errObj = /** @type {any} */ (err);
      const combined = `${errObj.stdout ?? ''}\n${errObj.stderr ?? ''}\n${errObj.message ?? ''}`;
      process.stderr.write(combined + '\n');
      const diag = diagnoseParallelIssueBlocker(process.cwd(), combined, currentIssueId);
      if (diag.blockedByParallelIssue) process.stderr.write(`\n${diag.banner}\n`);
      process.exit(1);
    }
  }
}

function main() {
  const configPath = path.resolve(process.cwd(), 'harness.config.json');
  if (!fs.existsSync(configPath)) process.exit(1);
  const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
  const gates = Array.isArray(config.gates) ? config.gates : [];
  if (gates.length === 0) process.exit(1);

  const issueArgIdx = process.argv.indexOf('--issue');
  const currentIssueId = issueArgIdx >= 0 ? String(process.argv[issueArgIdx + 1] ?? '') : '';

  processGates(gates, currentIssueId);

  const budgetRes = checkRuleFilesBudget(process.cwd());
  if (!budgetRes.ok) process.exit(1);
  const skillsRes = checkSkillsFrontmatterBudget(process.cwd());
  if (skillsRes.warn === true) process.stderr.write('[WARN] Limite de skills excedido\n');
  recordGateStamp(process.cwd(), 'auditVerifyPassedAt');
}

main();
