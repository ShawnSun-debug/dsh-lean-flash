import { readFileSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

const file = process.argv[2];
const text = zstdDecompressSync(readFileSync(file)).toString('utf8');

const events = [];
for (const line of text.split('\n')) {
  if (line.trim().length === 0) continue;
  let value;
  try { value = JSON.parse(line); } catch { continue; }
  events.push(value);
}

// 折叠 surface：所有消息事件默认在面上，被 surfaceOp:replace 的区间遮蔽
const shadowed = new Set();
for (const e of events) {
  const op = e.surfaceOp;
  if (op && op.op === 'replace') {
    for (let s = op.startSeq; s <= op.endSeq; s += 1) shadowed.add(s);
  }
}
const MESSAGE_TYPES = new Set(['user/message', 'assistant/message', 'tool/result', 'system/message']);
const alive = events
  .filter((e) => typeof e.seq === 'number' && !shadowed.has(e.seq) && MESSAGE_TYPES.has(e.type))
  .map((e) => e.seq)
  .sort((a, b) => a - b);
const bySeq = new Map(events.map((e) => [e.seq, e]));
const toolResults = alive.map((s) => bySeq.get(s)).filter((e) => e && e.type === 'tool/result');

const sizes = toolResults.map((e) => {
  const content = e.data?.message?.content ?? e.data?.content ?? [];
  let chars = 0;
  if (Array.isArray(content)) {
    for (const b of content) if (b?.type === 'text' && typeof b.text === 'string') chars += Array.from(b.text).length;
  }
  return chars;
}).sort((a, b) => a - b);

const total = sizes.reduce((s, v) => s + v, 0);
const pick = (p) => sizes[Math.floor(sizes.length * p)] ?? 0;
console.log('当前 surface 节点:', alive.length, '| 其中 tool/result:', toolResults.length);
console.log('工具结果字符合计:', total);
console.log('中位 / p90 / 最大:', pick(0.5), '/', pick(0.9), '/', sizes[sizes.length - 1] ?? 0);
console.log('小于 200 字符的条数:', sizes.filter((v) => v < 200).length, '/', sizes.length);
console.log('小于 500 字符的条数:', sizes.filter((v) => v < 500).length, '/', sizes.length);

// 按类型拆分字符
const perType = new Map();
for (const seq of alive) {
  const e = bySeq.get(seq);
  if (!e) continue;
  const content = e.data?.message?.content ?? e.data?.content ?? [];
  let chars = 0;
  if (Array.isArray(content)) {
    for (const b of content) if (b?.type === 'text' && typeof b.text === 'string') chars += Array.from(b.text).length;
  } else if (typeof content === 'string') {
    chars += Array.from(content).length;
  }
  const row = perType.get(e.type) ?? { count: 0, chars: 0 };
  row.count += 1;
  row.chars += chars;
  perType.set(e.type, row);
}
console.log('\n按类型（字符数从大到小）:');
const grand = [...perType.values()].reduce((s, r) => s + r.chars, 0);
for (const [type, row] of [...perType.entries()].sort((a, b) => b[1].chars - a[1].chars)) {
  console.log('  ' + String(row.chars).padStart(7), '(' + ((row.chars / grand) * 100).toFixed(1) + '%)', String(row.count).padStart(4), type);
}
console.log('  合计', grand, '字符');
