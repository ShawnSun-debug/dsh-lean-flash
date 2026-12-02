// 只读：asar 内按行号窥视文件（调研用）
// 用法: node asar-peek.mjs <asarPath> <entryPath> [startLine=1] [endLine=40]
import fs from 'node:fs';

const [asarPath, entry, startRaw, endRaw] = process.argv.slice(2);
const start = Math.max(1, Number(startRaw ?? 1));
const end = Number(endRaw ?? start + 39);

const fd = fs.openSync(asarPath, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const headerSize = head.readUInt32LE(4);
const jsonLen = head.readUInt32LE(12);
const hb = Buffer.alloc(jsonLen);
fs.readSync(fd, hb, 0, jsonLen, 16);
const header = JSON.parse(hb.toString('utf8').replace(/\0+$/, ''));
const dataStart = 8 + headerSize;

let node = header;
const segs = entry.split('/').filter(Boolean);
for (const seg of segs.slice(0, -1)) {
  node = node.files?.[seg];
  if (!node) {
    console.log('MISSING path segment ' + seg);
    process.exit(1);
  }
}
const fileEntry = node.files?.[segs.at(-1)];
if (!fileEntry || fileEntry.files) {
  console.log('MISSING ' + entry);
  process.exit(1);
}
const size = Number(fileEntry.size);
const buf = Buffer.alloc(size);
if (size > 0) fs.readSync(fd, buf, 0, size, dataStart + Number(fileEntry.offset));
fs.closeSync(fd);

const lines = buf.toString('utf8').split('\n');
const from = Math.min(start, lines.length);
const to = Math.min(end, lines.length);
console.log(`===== ${entry} (${size} bytes, ${lines.length} lines) ${from}-${to} =====`);
for (let i = from; i <= to; i++) console.log(String(i).padStart(5) + '| ' + lines[i - 1]);
