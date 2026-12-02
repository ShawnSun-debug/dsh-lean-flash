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

console.log('总事件:', rows.length);

// 按 seq 排序后找跳号
const seqs = rows.map((r) => r.seq).filter((s) => typeof s === 'number');
seqs.sort((a, b) => a - b);
const gaps = [];
for (let i = 1; i < seqs.length; i += 1) {
  if (seqs[i] !== seqs[i - 1] + 1) gaps.push(seqs[i - 1] + '->' + seqs[i]);
}
console.log('seq 范围:', seqs[0], '..', seqs[seqs.length - 1], '| 跳号处:', gaps.length ? gaps.slice(0, 5).join(', ') : '无');

// 最近 12 条事件的类型与时间
console.log('\n最近 12 条:');
for (const row of rows.slice(-12)) {
  const time = row.time ?? row.timestamp ?? '';
  const usage = row.data?.usage ? ' usage(input=' + (row.data.usage.inputTokens ?? 0) + ' cache=' + (row.data.usage.cacheReadTokens ?? 0) + ')' : '';
  console.log(String(row.seq).padStart(6), String(row.type).padEnd(22), String(time).slice(11, 19), usage);
}

// usage 记录统计
const usageRows = rows.filter((r) => r.data?.usage !== undefined);
console.log('\n带 usage 的记录:', usageRows.length);
if (usageRows.length > 0) {
  const last = usageRows[usageRows.length - 1];
  console.log('最后一条 usage seq:', last.seq, '时间:', String(last.time ?? '').slice(0, 19));
}
