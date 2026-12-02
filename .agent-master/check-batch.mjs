import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

const file = process.argv[2];
const since = Number(process.argv[3] ?? 0);
const text = zstdDecompressSync(readFileSync(file)).toString('utf8');

const rows = [];
for (const line of text.split('\n')) {
  if (line.trim().length === 0) continue;
  let value;
  try { value = JSON.parse(line); } catch { continue; }
  if (typeof value.seq === 'number' && value.seq >= since) rows.push(value);
}

const assistant = rows.filter((r) => r.type === 'assistant/message');
let withCalls = 0;
let multi = 0;
const histogram = new Map();

for (const row of assistant) {
  const content = row.data?.message?.content ?? row.data?.content ?? [];
  const calls = Array.isArray(content) ? content.filter((b) => b?.type === 'tool-call').length : 0;
  if (calls > 0) withCalls += 1;
  if (calls >= 2) multi += 1;
  histogram.set(calls, (histogram.get(calls) ?? 0) + 1);
}

console.log('重启后事件数:', rows.length);
console.log('assistant 消息:', assistant.length, '| 含调用:', withCalls, '| 含 >=2 个:', multi);
console.log('每批调用数分布:', [...histogram.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => k + '→' + v).join('  '));

// tool/call 事件总数（另一种口径）
const toolCalls = rows.filter((r) => r.type === 'tool/call').length;
console.log('tool/call 事件:', toolCalls);
