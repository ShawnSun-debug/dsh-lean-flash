// 只读：探查会话事件的 surfaceOp 表示（调研用）
// 用法: node probe-events.mjs <session.v4.jsonl.zstd>
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const raw = fs.readFileSync(file);
let text;
try {
  text = zlib.zstdDecompressSync(raw).toString('utf8');
} catch (e) {
  console.log('zstd decompress failed: ' + e.message);
  process.exit(1);
}
const lines = text.split('\n').filter(Boolean);
console.log('lines=' + lines.length + ' bytes=' + text.length);

const opShape = new Map();
const typeKeys = new Map();
for (const line of lines) {
  const ev = JSON.parse(line);
  const op = ev.surfaceOp ?? ev.data?.surfaceOp;
  const opKey = op === undefined ? 'none' : typeof op + ':' + JSON.stringify(op).slice(0, 60);
  const k = ev.type + ' | ' + opKey;
  opShape.set(k, (opShape.get(k) ?? 0) + 1);
  if (typeKeys.size < 900) {
    const keys = Object.keys(ev).join(',') + ' || data:' + Object.keys(ev.data ?? {}).join(',');
    if (!typeKeys.has(ev.type)) typeKeys.set(ev.type, keys);
  }
}
console.log('--- type | surfaceOp ---');
for (const [k, c] of [...opShape].sort((a, b) => b[1] - a[1])) console.log(String(c).padStart(6), k);
console.log('--- keys by type ---');
for (const [t, k] of typeKeys) console.log(t + ': ' + k);
