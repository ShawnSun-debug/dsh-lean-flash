import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const REGISTRY = 'https://registry.npmjs.org';
const name = 'dsh-lean-router';
const version = '2.2.0';

function npm(args, options = {}) {
  return execFileSync(NPM, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    ...options,
  }).trim();
}

const dir = mkdtempSync(join(tmpdir(), 'lr-tail-'));
writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'release-check', private: true, type: 'module' }, null, 2), 'utf8');
console.log('dir:', dir);

try {
  npm(['install', name + '@' + version, '--registry', REGISTRY, '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: dir });
  console.log('install ok');
} catch (error) {
  console.log('install threw:', error.status, String(error.message).slice(0, 160));
}

const target = join(dir, 'node_modules', name, 'package.json');
console.log('target exists:', existsSync(target));
if (existsSync(target)) {
  const installed = JSON.parse(readFileSync(target, 'utf8'));
  console.log('installed version:', installed.version, '| match:', installed.version === version);
}
