// 只读：asar 内一次性多关键词检索（调研用）
// 用法: node asar-multi.mjs <asarPath> <needle1> <needle2> ... [--filter=<substr>] [--hits=N]
import fs from 'node:fs';

const args = process.argv.slice(2);
const asarPath = args[0];
const needles = [];
let filter = 'node_modules/@deepseek-ai';
let maxHits = 6;
for (const a of args.slice(1)) {
  if (a.startsWith('--filter=')) filter = a.slice('--filter='.length);
  else if (a.startsWith('--hits=')) maxHits = Number(a.slice('--hits='.length));
  else needles.push(a);
}
const filterLc = filter.toLowerCase();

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

const counts = new Map(needles.map((n) => [n, 0]));
for (const [p, e] of files) {
  if (!p.toLowerCase().includes(filterLc)) continue;
  if (!/\.(js|mjs|cjs|ts|json|yml|yaml|md)$/.test(p)) continue;
  const size = Number(e.size);
  if (size > 24 * 1024 * 1024) continue;
  const buf = Buffer.alloc(size);
  if (size > 0) fs.readSync(fd, buf, 0, size, dataStart + Number(e.offset));
  const text = buf.toString('utf8');
  const lines = null;
  for (const needle of needles) {
    if (counts.get(needle) >= maxHits) continue;
    let idx = -1;
    while ((idx = text.indexOf(needle, idx + 1)) !== -1) {
      const before = text.slice(0, idx);
      const line = before.split('\n').length;
      const lineText = before.slice(before.lastIndexOf('\n') + 1, idx + 160).trim();
      console.log(`[${needle}] ${p}:${line}: ${lineText.slice(0, 200)}`);
      counts.set(needle, counts.get(needle) + 1);
      if (counts.get(needle) >= maxHits) break;
    }
  }
}
fs.closeSync(fd);
console.log('---');
for (const [n, c] of counts) console.log(`${n} => ${c}`);
