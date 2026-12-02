// 只读：把 asar 内某个文本条目净化 + 行号后写入 .md（调研用）
// 用法: node asar-text.mjs <asarPath> <entryPath> <outPath>
import fs from 'node:fs';

const [asarPath, entryPath, outPath] = process.argv.slice(2);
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
for (const seg of entryPath.split('/')) {
  node = node.files?.[seg];
  if (!node) {
    console.log('MISSING ' + entryPath);
    process.exit(1);
  }
}
const buf = Buffer.alloc(node.size);
fs.readSync(fd, buf, 0, node.size, dataStart + Number(node.offset));
fs.closeSync(fd);

// 去掉控制字符（保留 \n \t），非 ASCII 保持原样
const text = buf
  .toString('utf8')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

const numbered = text
  .split('\n')
  .map((line, i) => String(i + 1).padStart(5, ' ') + ' | ' + line)
  .join('\n');
fs.writeFileSync(outPath, numbered, 'utf8');
console.log('wrote ' + outPath + ' lines=' + text.split('\n').length);
