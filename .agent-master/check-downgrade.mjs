import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

const file = process.argv[2];
const since = Number(process.argv[3] ?? 0);
const text = zstdDecompressSync(readFileSync(file)).toString('utf8');

const counts = new Map();
const rows = [];
for (const line of text.split('\n')) {
  if (line.trim().length === 0) continue;
  let value;
  try { value = JSON.parse(line); } catch { continue; }
  if (typeof value.seq === 'number' && value.seq < since) continue;
  rows.push(value);
  counts.set(value.type, (counts.get(value.type) ?? 0) + 1);
}

console.log('seq >=', since, '的事件数:', rows.length);
console.log('类型分布:');
for (const [type, n] of [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
  console.log('  ' + String(n).padStart(4), type);
}

const prunes = rows.filter((r) => r.type === 'compaction/prune');
console.log('\ncompaction/prune 条数:', prunes.length);
for (const p of prunes.slice(0, 3)) {
  const d = p.data ?? {};
  console.log('  seq', p.seq, '遮蔽 seq 数', Array.isArray(d.shadowedSeqs) ? d.shadowedSeqs.length : '?', 'token', d.shadowedTokenCount);
}

// surfaceOp:replace 的 tool/result
const replaced = rows.filter((r) => r.type === 'tool/result' && r.surfaceOp?.op === 'replace');
console.log('surfaceOp:replace 的 tool/result:', replaced.length);
if (replaced.length > 0) {
  const first = replaced[0];
  const content = first.data?.message?.content ?? first.data?.content ?? [];
  const block = Array.isArray(content) ? content.find((b) => b?.type === 'text') : undefined;
  console.log('  样例 seq', first.seq, '内容前 120 字:', String(block?.text ?? '').slice(0, 120));
}
