import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const root = 'D:\\dsh-lean-flash';
const dryRun = process.argv.includes('--dry-run');
const SKIP_DIRS = new Set(['node_modules', '.git', '.agent-master', 'dist', 'coverage', '.scratch']);

// 只改「预设显示名」。内部 id（lean-flash）、npm 包名（dsh-lean-flash）、文件路径一律不动。
const RULES = [
  ['Lean flash (balance)', 'Lean-Flash (balance)'],
  ['Lean flash', 'Lean-Flash'],
  ['Lean-Flash (balance)', 'Lean-Flash (balance)'],
];

const changed = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name));
      continue;
    }
    const full = join(dir, e.name);
    const ext = extname(e.name).toLowerCase();
    if (!['.js', '.mjs', '.yml', '.yaml', '.md'].includes(ext)) continue;

    let text;
    try { text = readFileSync(full, 'utf8'); } catch { continue; }
    let next = text;
    for (const [from, to] of RULES) next = next.split(from).join(to);
    if (next !== text) {
      const hits = text.split('\n').map((l, i) => (/Lean flash/.test(l) ? `${i + 1}: ${l.trim()}` : null)).filter(Boolean);
      changed.push(full.replace(root + '\\', ''));
      for (const h of hits) console.log(`  ${full.replace(root + '\\', '')} ${h}`);
      if (!dryRun) writeFileSync(full, next, 'utf8');
    }
  }
};
walk(root);

console.log(`\n${dryRun ? '[dry-run] ' : ''}改动文件数: ${changed.length}`);
