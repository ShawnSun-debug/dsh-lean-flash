// 只读：打印指定类型事件原文（调研用）
// 用法: node peek-event.mjs <session.v4.jsonl.zstd> <type> [index=0] [maxChars=1200]
import fs from 'node:fs';
import zlib from 'node:zlib';

const [file, type, idxRaw, maxRaw] = process.argv.slice(2);
const idx = Number(idxRaw ?? 0);
const max = Number(maxRaw ?? 1200);
const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
const events = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
const hits = events.filter((e) => e.type === type);
console.log(`type=${type} hits=${hits.length} showing index=${idx}`);
const ev = hits[idx];
if (!ev) process.exit(0);
console.log(JSON.stringify(ev).slice(0, max));
