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

const per = new Map();
function add(key, chars) {
  const row = per.get(key) ?? 0;
  per.set(key, row + chars);
}

for (const e of alive) {
  const content = e.data?.message?.content ?? e.data?.content ?? [];
  if (!Array.isArray(content)) {
    if (typeof content === 'string') add(e.type + ':text', content.length);
    continue;
  }
  for (const b of content) {
    if (b?.type === 'text' && typeof b.text === 'string') add(e.type + ':text', b.text.length);
    else if (b?.type === 'tool-call') {
      const name = b.name ?? b.toolName ?? '?';
      add('assistant:tool-call-args', JSON.stringify(b.input ?? b.arguments ?? {}).length);
      add('argtool:' + name, JSON.stringify(b.input ?? b.arguments ?? {}).length);
    }
    else if (b?.type === 'tool-result') add('tool-result:inline', JSON.stringify(b.content ?? '').length);
    else if (b?.type === 'image' || b?.type === 'file') add(e.type + ':' + b.type, JSON.stringify(b).length);
  }
}

const rows = [...per.entries()].sort((a, b) => b[1] - a[1]);
const total = rows.reduce((s, r) => s + r[1], 0);
console.log('表面消息字符合计:', total);
for (const [k, v] of rows) console.log('  ' + String(v).padStart(8), '(' + ((v / total) * 100).toFixed(1) + '%)', k);
