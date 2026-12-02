// 只读：asar 内全类型文本检索（调研用）
// 用法: node asar-grep.mjs <asarPath> <substr> [pathFilter=node_modules/@deepseek-ai] [maxHits=30] [maxBytes=20000000]
import fs from 'node:fs';

const [asarPath, substr, pathFilterRaw, maxHitsRaw, maxBytesRaw] = process.argv.slice(2);
const pathFilter = (pathFilterRaw ?? 'node_modules/@deepseek-ai').toLowerCase();
const maxHits = Number(maxHitsRaw ?? 30);
const maxBytes = Number(maxBytesRaw ?? 20 * 1024 * 1024);

const fd = fs.openSync(asarPath, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const headerSize = head.readUInt32LE(4);
const jsonLen = head.readUInt32LE(12);
const hb = Buffer.alloc(jsonLen);
fs.readSync(fd, hb, 0, jsonLen, 16);
const header = JSON.parse(hb.toString('utf8').replace(/\0+$/, ''));
const dataStart = 8 + headerSize;

const files = [];
(function walk(node, prefix) {
  for (const [name, child] of Object.entries(node.files ?? {})) {
    const p = prefix ? prefix + '/' + name : name;
    if (child.files) walk(child, p);
    else files.push([p, child]);
  }
})(header, '');

let hits = 0;
let scanned = 0;
for (const [p, e] of files) {
  if (!p.toLowerCase().includes(pathFilter)) continue;
  if (!/\.(js|mjs|cjs|ts|json|yml|yaml|md|txt)$/.test(p)) continue;
  if (Number(e.size) > maxBytes) continue;
  scanned++;
  const buf = Buffer.alloc(Number(e.size));
  if (e.size > 0) fs.readSync(fd, buf, 0, Number(e.size), dataStart + Number(e.offset));
  const text = buf.toString('utf8');
  let idx = -1;
  while ((idx = text.indexOf(substr, idx + 1)) !== -1) {
    const line = text.slice(0, idx).split('\n').length;
    const lines = text.split('\n');
    const lineText = lines[line - 1] ?? '';
    console.log(p + ':' + line + ': ' + lineText.trim().slice(0, 200));
    if (++hits >= maxHits) {
      console.log('... hit limit reached');
      fs.closeSync(fd);
      process.exit(0);
    }
  }
}
fs.closeSync(fd);
console.log(`-- scanned ${scanned} files, ${hits} hits`);
