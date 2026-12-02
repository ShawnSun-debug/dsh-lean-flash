import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const root = process.argv[2] ?? 'C:\\Users\\charl\\.dsh\\sessions';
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

let tools = [];
let used = '';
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
  if (last) { tools = last.data.header.tools; used = f; break; }
}

console.log('数据源:', used);
console.log('工具数:', tools.length);

const rows = tools.map((t) => {
  const fn = t.function ?? t;
  const name = fn.name ?? '?';
  const desc = (fn.description ?? '').length;
  const params = JSON.stringify(fn.parameters ?? {}).length;
  return { name, desc, params, total: name.length + desc + params };
});
rows.sort((a, b) => b.total - a.total);

const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
console.log('\n合计字符: total', sum('total'), '| description', sum('desc'), '| parameters', sum('params'));

console.log('\n--- 按总字符降序（前 14）---');
console.log('name'.padEnd(22), 'total'.padStart(6), 'desc'.padStart(6), 'params'.padStart(7));
for (const r of rows.slice(0, 14)) {
  console.log(r.name.padEnd(22), String(r.total).padStart(6), String(r.desc).padStart(6), String(r.params).padStart(7));
}

console.log('\n--- 参数 schema 前 6 ---');
for (const r of [...rows].sort((a, b) => b.params - a.params).slice(0, 6)) {
  console.log(r.name.padEnd(22), 'params', String(r.params).padStart(7));
}
