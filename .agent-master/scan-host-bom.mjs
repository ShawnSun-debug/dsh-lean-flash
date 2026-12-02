import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = [
  'C:/Users/charl/AppData/Roaming/dsh-tauri',
  'D:/DSH Tauri/resources',
];
const skip = new Set(['logs', 'cache', 'EBWebView', 'Crashes', 'blob_storage', 'GPUCache', '.git']);
const bad = [];
const bom = [];
let scanned = 0;

function walk(dir, depth) {
  if (depth > 5) return;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (skip.has(e.name)) continue;
      walk(full, depth + 1);
      continue;
    }
    if (e.name !== 'package.json') continue;
    let size;
    try { size = statSync(full).size; } catch { continue; }
    if (size > 4 * 1024 * 1024) continue;
    scanned += 1;
    const buf = readFileSync(full);
    const hasBom = buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
    if (hasBom) bom.push(full);
    try {
      JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
      if (hasBom) bad.push({ file: full, why: 'BOM present (parsed only after stripping)' });
    } catch (err) {
      bad.push({ file: full, why: 'parse failed: ' + String(err.message).slice(0, 80) });
    }
  }
}

for (const r of roots) walk(r, 0);
console.log('scanned package.json:', scanned);
console.log('with BOM:', bom.length, '| broken:', bad.length);
for (const row of bad.slice(0, 12)) console.log(' -', row.file, '::', row.why);
