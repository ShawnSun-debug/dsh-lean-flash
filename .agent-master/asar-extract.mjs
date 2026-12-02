// 只读 asar 抽取工具（调研用，非仓库源码）
// 用法: node asar-extract.mjs <asarPath> <entryPath...>
// 无 entryPath 时列出顶层目录。
import fs from 'node:fs';

const asarPath = process.argv[2];
const wanted = process.argv.slice(3);

const fd = fs.openSync(asarPath, 'r');
const sizeBuf = Buffer.alloc(16);
fs.readSync(fd, sizeBuf, 0, 16, 0);
// 布局: [0]=pickle大小(4) [4]=头部块总长 [8]=冗余 [12]=JSON 字节数, JSON 从 16 开始
const headerSize = sizeBuf.readUInt32LE(4);
const jsonLen = sizeBuf.readUInt32LE(12);
const headerBuf = Buffer.alloc(jsonLen);
fs.readSync(fd, headerBuf, 0, jsonLen, 16);
const headerJson = JSON.parse(headerBuf.toString('utf8').replace(/\0+$/, ''));
const dataStart = 8 + headerSize;

function walk(node, prefix, out) {
  for (const [name, child] of Object.entries(node.files ?? {})) {
    const p = prefix ? prefix + '/' + name : name;
    if (child.files) walk(child, p, out);
    else out.set(p, child);
  }
}

const index = new Map();
walk(headerJson, '', index);

if (wanted[0] === '--find') {
  const pats = wanted.slice(1).map((s) => s.toLowerCase());
  const hits = [...index.keys()].filter((p) => {
    const l = p.toLowerCase();
    return pats.some((q) => l.includes(q));
  });
  console.log('matches: ' + hits.length);
  for (const h of hits.slice(0, 80)) console.log(h);
  process.exit(0);
}


for (const w of wanted) {
  if (!index.has(w)) {
    console.log('MISSING ' + w);
    continue;
  }
  const e = index.get(w);
  const buf = Buffer.alloc(e.size);
  if (e.size > 0) fs.readSync(fd, buf, 0, e.size, dataStart + Number(e.offset));
  console.log('===== ' + w + ' (' + e.size + ' bytes) =====');
  process.stdout.write(buf.toString('utf8'));
  console.log('\n===== end ' + w + ' =====');
}
fs.closeSync(fd);
