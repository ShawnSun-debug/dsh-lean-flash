import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['C:/Users/charl/.dsh/storages', 'C:/Users/charl/.dsh/profiles/desktop'];
const skipDirs = new Set(['node_modules', '.git']);
const bad = [];
let scanned = 0;

function walk(dir, depth) {
  if (depth > 6) return;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      walk(full, depth + 1);
      continue;
    }
    if (!entry.name.endsWith('.json')) continue;
    let size;
    try { size = statSync(full).size; } catch { continue; }
    if (size > 2 * 1024 * 1024) continue;
    scanned += 1;
    try {
      JSON.parse(readFileSync(full, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      let head = '';
      try { head = readFileSync(full, 'utf8').slice(0, 60).replace(/\s+/g, ' '); } catch {}
      bad.push({ file: full, size, head, message: String(error.message).slice(0, 90) });
    }
  }
}

for (const root of roots) walk(root, 0);
console.log('scanned json files:', scanned, '| broken:', bad.length);
for (const row of bad) console.log('\nFILE:', row.file, '(' + row.size + 'B)\n  head:', row.head, '\n  err:', row.message);
