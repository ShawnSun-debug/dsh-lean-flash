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

const shadowed = new Set();
for (const e of events) {
  const op = e.surfaceOp;
  if (op && op.op === 'replace') for (let s = op.startSeq; s <= op.endSeq; s += 1) shadowed.add(s);
}
const MESSAGE_TYPES = new Set(['user/message', 'assistant/message', 'tool/result', 'system/message']);
const alive = events.filter((e) => typeof e.seq === 'number' && !shadowed.has(e.seq) && MESSAGE_TYPES.has(e.type));

function textOf(e) {
  const content = e.data?.message?.content ?? e.data?.content ?? [];
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
}

const rows = alive.map((e) => ({ seq: e.seq, type: e.type, chars: Array.from(textOf(e)).length, head: textOf(e).slice(0, 70).replace(/\s+/g, ' ') }));
rows.sort((a, b) => b.chars - a.chars);

console.log('最大的 12 条消息:');
for (const r of rows.slice(0, 12)) {
  console.log(String(r.chars).padStart(7), String(r.type).padEnd(17), 'seq', String(r.seq).padStart(5), '|', r.head);
}

// user 消息的头部归类
const users = rows.filter((r) => r.type === 'user/message');
const buckets = new Map();
for (const u of users) {
  let key = '普通用户输入';
  if (u.head.startsWith('The following replaces')) key = '注入的提醒/规则块';
  else if (u.head.startsWith('继续') || u.head.length < 40) key = '短对话输入';
  else if (u.head.includes('compaction') || u.head.includes('摘要')) key = '压缩摘要';
  const row = buckets.get(key) ?? { count: 0, chars: 0 };
  row.count += 1;
  row.chars += u.chars;
  buckets.set(key, row);
}
console.log('\nuser/message 归类:');
for (const [k, v] of [...buckets.entries()].sort((a, b) => b[1].chars - a[1].chars)) {
  console.log('  ' + String(v.chars).padStart(7), String(v.count).padStart(3) + ' 条', k);
}
