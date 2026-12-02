// 只读：surface 消息身份画像（调研用）
// 用法: node surface-shape.mjs <session.v4.jsonl.zstd> [topN=15]
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const topN = Number(process.argv[3] ?? 15);
const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
const events = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

function messageText(message) {
  const parts = [];
  const content = message?.content;
  if (typeof content === 'string') parts.push(content);
  else if (Array.isArray(content)) {
    for (const part of content) {
      if (part && typeof part.text === 'string') parts.push(part.text);
      else if (part) parts.push(JSON.stringify(part));
    }
  }
  if (typeof message?.text === 'string') parts.push(message.text);
  return parts.join('\n');
}

const surface = [];
for (const ev of events) {
  const op = ev.surfaceOp;
  if (!op) continue;
  if (op === 'append') surface.push(ev);
  else if (op.op === 'replace') {
    for (let i = surface.length - 1; i >= 0; i--) {
      if (surface[i].seq >= op.startSeq && surface[i].seq <= op.endSeq) surface.splice(i, 1);
    }
    surface.push(ev);
  }
}

const rows = surface.map((ev) => {
  const m = ev.data?.message ?? {};
  return {
    seq: ev.seq,
    type: ev.type,
    role: m.role ?? '-',
    kind: m.source?.kind ?? m.source?.type ?? '-',
    len: messageText(m).length,
    head: messageText(m).slice(0, 90).replace(/\n/g, '\\n'),
  };
});

console.log('surfaceMessages=' + rows.length);
console.log('--- 按 (type, role, kind) 汇总 ---');
const agg = new Map();
for (const r of rows) {
  const k = r.type + ' | ' + r.role + ' | ' + r.kind;
  const a = agg.get(k) ?? { n: 0, chars: 0 };
  a.n++;
  a.chars += r.len;
  agg.set(k, a);
}
for (const [k, a] of [...agg].sort((x, y) => y[1].chars - x[1].chars)) {
  console.log(String(a.n).padStart(4) + 'x ' + String(a.chars).padStart(8) + 'ch  ' + k);
}

console.log('--- 最大的 ' + topN + ' 条 ---');
for (const r of [...rows].sort((a, b) => b.len - a.len).slice(0, topN)) {
  console.log(`seq=${String(r.seq).padStart(5)} ${String(r.len).padStart(6)}ch ${r.type} ${r.role}/${r.kind} :: ${r.head}`);
}

console.log('--- 所有 system/message 与 developer/message ---');
for (const r of rows.filter((x) => x.type.startsWith('system/') || x.type.startsWith('developer/'))) {
  console.log(`seq=${String(r.seq).padStart(5)} ${String(r.len).padStart(6)}ch ${r.role}/${r.kind} :: ${r.head}`);
}
