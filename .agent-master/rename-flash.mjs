import { readFileSync, writeFileSync, readdirSync, statSync, renameSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const root = 'D:\\Agent Workspace\\dsh-lean-router';
const SKIP_DIRS = new Set(['node_modules', '.git', '.arch', '.agent-master', 'dist', 'coverage']);
const SKIP_FILES = new Set(['changelog.md', 'changelog.en.md']);

// 顺序重要：长串先替换，避免 "dsh-lean-router" 被拆成 "dsh-lean-flash" 之外的残片
const RULES = [
  ['dsh-lean-router', 'dsh-lean-flash'],
  ['DSH_LEAN_ROUTER_', 'DSH_LEAN_FLASH_'],
  ['lean-router', 'lean-flash'],
  ['Lean router', 'Lean flash'],
  ['思考链路由', '精简上下文注入'],
];

const changed = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name));
      continue;
    }
    const name = e.name;
    if (SKIP_FILES.has(name)) continue;
    const full = join(dir, name);
    const ext = extname(name).toLowerCase();
    if (!['.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.ts', '.txt', ''].includes(ext)) continue;

    let text;
    try { text = readFileSync(full, 'utf8'); } catch { continue; }
    let next = text;
    for (const [from, to] of RULES) next = next.split(from).join(to);
    if (next !== text) {
      writeFileSync(full, next, 'utf8');
      changed.push(full.replace(root + '\\', ''));
    }
  }
};
walk(root);

// 重命名 preset 文件
const oldPreset = join(root, 'presets', 'base', 'lean-router.patch.yml');
const newPreset = join(root, 'presets', 'base', 'lean-flash.patch.yml');
let renamed = false;
if (existsSync(oldPreset)) {
  renameSync(oldPreset, newPreset);
  renamed = true;
}

console.log('改动文件数:', changed.length);
for (const c of changed) console.log('  ', c);
console.log('preset 文件重命名:', renamed ? 'lean-router.patch.yml → lean-flash.patch.yml' : '无需');
