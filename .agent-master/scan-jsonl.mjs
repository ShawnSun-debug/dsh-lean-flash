import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['C:/Users/charl/.dsh/storages', 'C:/Users/charl/.dsh/sessions', 'C:/Users/charl/.dsh'];
const skipDirs = new Set(['node_modules', '.git', 'cua-helper', 'logs']);
const bad = [];
let files = 0;
let lines = 0;

function walk(dir, depth) {
  if (depth > 5) return;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      walk(full, depth + 1);
      continue;
    }
    if (!entry.name.endsWith('.jsonl')) continue;
    let size;
    try { size = statSync(full).size; } catch { continue; }
    if (size > 50 * 1024 * 1024) continue;
    files += 1;
    let content;
    try { content = readFileSync(full, 'utf8'); } catch { continue; }
    const rows = content.split('\n');
    rows.forEach((row, index) => {
      if (row.trim().length === 0) return;
      lines += 1;
      try {
        JSON.parse(row);
      } catch (error) {
        bad.push({ file: full, line: index + 1, head: row.slice(0, 80), message: String(error.message).slice(0, 100) });
      }
    });
  }
}

for (const root of roots) walk(root, 0);
console.log('jsonl files:', files, '| lines:', lines, '| broken lines:', bad.length);
for (const row of bad.slice(0, 10)) {
  console.log('\nFILE:', row.file, 'line', row.line);
  console.log('  head:', JSON.stringify(row.head));
  console.log('  err :', row.message);
}
