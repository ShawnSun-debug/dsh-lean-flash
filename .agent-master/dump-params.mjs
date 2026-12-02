import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const root = 'C:\\Users\\charl\\.dsh\\sessions';
const all = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const full = join(d, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.name.endsWith('.zstd')) all.push({ f: full, m: statSync(full).mtimeMs });
  }
};
walk(root);
all.sort((a, b) => b.m - a.m);

const want = process.argv.slice(2);
let tools = [];
for (const { f } of all) {
  let text;
  try { text = zstdDecompressSync(readFileSync(f)).toString('utf8'); } catch { continue; }
  let last;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let v;
    try { v = JSON.parse(line); } catch { continue; }
    if (v.type === 'request/header' && v?.data?.header?.tools?.length) last = v;
  }
  if (last) { tools = last.data.header.tools; break; }
}

for (const t of tools) {
  const fn = t.function ?? t;
  if (!want.includes(fn.name)) continue;
  console.log('===== ' + fn.name + ' =====');
  console.log(JSON.stringify(fn.parameters, null, 1));
  console.log('');
}
