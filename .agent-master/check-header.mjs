import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

const file = process.argv[2];
const text = zstdDecompressSync(readFileSync(file)).toString('utf8');
const rows = [];
for (const line of text.split('\n')) {
  if (line.trim().length === 0) continue;
  let value;
  try { value = JSON.parse(line); } catch { continue; }
  rows.push(value);
}

const headers = rows.filter((r) => r.type === 'request/header');
console.log('request/header 事件数:', headers.length);
if (headers.length === 0) process.exit(0);

const last = headers[headers.length - 1];
console.log('最后一条 seq:', last.seq);
const data = last.data ?? {};
console.log('data 顶层键:', Object.keys(data).join(', '));

for (const [k, v] of Object.entries(data)) {
  let desc = typeof v;
  if (typeof v === 'string') desc = 'string(' + v.length + ')';
  else if (Array.isArray(v)) desc = 'array(' + v.length + ')';
  else if (v && typeof v === 'object') desc = 'object{' + Object.keys(v).join(',') + '}';
  console.log('  ' + k + ':', desc);
}

const tools = data.header?.tools;
if (Array.isArray(tools)) {
  const sizes = tools.map((t) => ({ name: t?.function?.name ?? t?.name ?? '?', chars: JSON.stringify(t).length }));
  sizes.sort((a, b) => b.chars - a.chars);
  const total = sizes.reduce((s, r) => s + r.chars, 0);
  console.log('\n工具数:', tools.length, '| 序列化合计:', total, '字符 ≈', Math.round(total / 4), 'token（4 字符/token 粗估）');
  console.log('最大的 12 个:');
  for (const r of sizes.slice(0, 12)) console.log('  ' + String(r.chars).padStart(6), r.name);
}
