// 只读：在回放的 surface 文本里检索，报告位置（调研用）
// 用法: node grep-surface.mjs <session.v4.jsonl.zstd> <needle> [maxHits=10]
import fs from 'node:fs';
import zlib from 'node:zlib';

const [file, needle, maxRaw] = process.argv.slice(2);
const maxHits = Number(maxRaw ?? 10);
const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
const events = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

function eventMessage(ev) {
  if (ev.data?.message) return ev.data.message;
  if (Array.isArray(ev.data?.content)) return { role: 'user', content: ev.data.content };
  return null;
}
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

let hits = 0;
let totalChars = 0;
for (const ev of surface) {
  const t = messageText(eventMessage(ev) ?? {});
  totalChars += t.length;
  let idx = -1;
  while ((idx = t.indexOf(needle, idx + 1)) !== -1) {
    const line = t.slice(0, idx).split('\n').length;
    const ctx = t.slice(Math.max(0, idx - 60), idx + 100).replace(/\n/g, '\\n');
    console.log(`seq=${ev.seq} ${ev.type} len=${t.length} line=${line} :: ...${ctx}...`);
    if (++hits >= maxHits) break;
  }
  if (hits >= maxHits) break;
}
console.log(`-- hits=${hits} surfaceChars=${totalChars}`);
