import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import { slimDefinitions } from '../lib/toolface/desc-slim.js';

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

const flatten = (list) => list.map((t) => t.function ?? t);
const before = flatten(tools);
const after = slimDefinitions(before);

const size = (list) => list.reduce((n, fn) => n + JSON.stringify({ ...fn }).length, 0);
console.log('工具数:', before.length);
console.log('总字符 前:', size(before), '后:', size(after), '削减:', size(before) - size(after));

console.log('\n--- 逐工具变化 ---');
for (let i = 0; i < before.length; i += 1) {
  const a = before[i];
  const b = after[i];
  const d = JSON.stringify(a).length - JSON.stringify(b).length;
  if (d !== 0) console.log(a.name.padEnd(20), '前', JSON.stringify(a).length, '后', JSON.stringify(b).length, '减', d);
}

console.log('\n--- 结构不变性校验 ---');
let bad = 0;
for (let i = 0; i < before.length; i += 1) {
  const a = before[i];
  const b = after[i];
  const pa = a.parameters ?? {};
  const pb = b.parameters ?? {};
  const issues = [];
  if (JSON.stringify(pa.required) !== JSON.stringify(pb.required)) issues.push('required 变了');
  const ka = Object.keys(pa.properties ?? {}).join(',');
  const kb = Object.keys(pb.properties ?? {}).join(',');
  if (ka !== kb) issues.push('属性集合变了');
  for (const [k, v] of Object.entries(pa.properties ?? {})) {
    const w = (pb.properties ?? {})[k] ?? {};
    if (JSON.stringify(v.enum) !== JSON.stringify(w.enum)) issues.push(k + ' 的 enum 变了');
    if (v.type !== w.type) issues.push(k + ' 的 type 变了');
  }
  if (issues.length) { bad += 1; console.log('✗', a.name, issues.join('; ')); }
}
console.log(bad === 0 ? '✓ 全部工具 required / 属性集合 / enum / type 未变' : ('✗ ' + bad + ' 个工具有结构差异'));
