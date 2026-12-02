// 只读：列出 asar 内某层目录（调研用）
// 用法: node asar-ls.mjs <asarPath> [prefix] [depth=1]
import fs from 'node:fs';

const [asarPath, prefixRaw, depthRaw] = process.argv.slice(2);
const prefix = prefixRaw ?? '';
const depth = Number(depthRaw ?? 1);

const fd = fs.openSync(asarPath, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const jsonLen = head.readUInt32LE(12);
const hb = Buffer.alloc(jsonLen);
fs.readSync(fd, hb, 0, jsonLen, 16);
const header = JSON.parse(hb.toString('utf8').replace(/\0+$/, ''));

function stat(node) {
  let files = 0;
  let bytes = 0;
  (function walk(n) {
    for (const c of Object.values(n.files ?? {})) {
      if (c.files) walk(c);
      else {
        files++;
        bytes += Number(c.size ?? 0);
      }
    }
  })(node);
  return { files, bytes };
}

let node = header;
for (const seg of prefix.split('/').filter(Boolean)) {
  if (!node.files?.[seg]) {
    console.log('MISSING ' + seg);
    process.exit(1);
  }
  node = node.files[seg];
}

const rows = [];
for (const [name, child] of Object.entries(node.files ?? {})) {
  if (child.files) {
    const s = stat(child);
    rows.push({ name: name + '/', ...s });
  } else {
    rows.push({ name, files: 1, bytes: Number(child.size ?? 0) });
  }
}
rows.sort((a, b) => b.bytes - a.bytes);
console.log(`prefix="${prefix}" entries=${rows.length}`);
for (const r of rows.slice(0, 60)) console.log(String(r.bytes).padStart(11), String(r.files).padStart(6), r.name);
fs.closeSync(fd);
