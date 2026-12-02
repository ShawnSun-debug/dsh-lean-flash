// 只读调研：探查会话 JSONL 里有没有冻结的工具定义（name/description/parameters）
// 用法: node surface-probe.mjs <session.v4.jsonl.zstd>
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
const lines = text.split('\n').filter((l) => l.trim().length > 0);

const types = new Map();
const hits = { inputSchema: 0, 'parameters': 0, 'tools': 0, 'description': 0 };
let sample = null;

for (const line of lines) {
  let ev;
  try { ev = JSON.parse(line); } catch { continue; }
  const t = ev.type ?? '(no type)';
  types.set(t, (types.get(t) ?? 0) + 1);
  for (const k of Object.keys(hits)) {
    if (line.includes('"' + k + '"')) {
      hits[k] += 1;
      if ((k === 'inputSchema' || k === 'tools') && !sample) sample = { k, line: line.slice(0, 1500) };
    }
  }
}

console.log('bytes=' + Buffer.byteLength(text, 'utf8') + ' lines=' + lines.length);
console.log('--- event types ---');
for (const [t, n] of [...types.entries()].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(5), t);
console.log('--- key hits ---');
console.log(JSON.stringify(hits));
if (sample) {
  console.log('--- sample (' + sample.k + ') ---');
  console.log(sample.line);
}
