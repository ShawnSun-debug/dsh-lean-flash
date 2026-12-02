// 只读：在 asar 内按路径过滤 + 内容子串检索（调研用）
// 用法: node asar-scan.mjs <asarPath> <pathFilter> <substr> [maxHits=40]
import fs from 'node:fs';

const [asarPath, pathFilter, substr, maxHitsRaw] = process.argv.slice(2);
const maxHits = Number(maxHitsRaw ?? 40);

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

const filt = pathFilter.toLowerCase();
let hits = 0;
let scanned = 0;
for (const [p, e] of files) {
  if (!p.toLowerCase().includes(filt)) continue;
  if (!/\.(js|mjs|cjs|ts)$/.test(p)) continue;
  if (e.size > 8 * 1024 * 1024) continue;
  scanned++;
  const buf = Buffer.alloc(e.size);
  fs.readSync(fd, buf, 0, e.size, dataStart + Number(e.offset));
  const text = buf.toString('utf8');
  let idx = -1;
  while ((idx = text.indexOf(substr, idx + 1)) !== -1) {
    const line = text.slice(0, idx).split('\n').length;
    const lineText = text.split('\n')[line - 1] ?? '';
    console.log(p + ':' + line + ': ' + lineText.trim().slice(0, 220));
    if (++hits >= maxHits) {
      console.log('... hit limit reached');
      fs.closeSync(fd);
      process.exit(0);
    }
  }
}
fs.closeSync(fd);
console.log(`-- scanned ${scanned} files, ${hits} hits`);
