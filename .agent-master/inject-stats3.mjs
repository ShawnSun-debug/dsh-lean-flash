// 只读：按"段块"归属统计注入（调研用；v3 一条 system/message 可含多个段块）
// 用法: node inject-stats3.mjs <session.v4.jsonl.zstd> [--dump]
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const dump = process.argv.includes('--dump');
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

const PREAMBLE = 'The following replaces the earlier instructions from ';

/** 把一条消息切成 [{section, text}] 的段块；开头不属于任何段块的部分归入 head。 */
function splitBlocks(t) {
  const idxs = [];
  let i = -1;
  while ((i = t.indexOf(PREAMBLE, i + 1)) !== -1) idxs.push(i);
  if (idxs.length === 0) return { head: t, blocks: [] };
  const head = t.slice(0, idxs[0]);
  const blocks = [];
  for (let k = 0; k < idxs.length; k++) {
    const start = idxs[k];
    const end = k + 1 < idxs.length ? idxs[k + 1] : t.length;
    const body = t.slice(start, end);
    const rest = body.slice(PREAMBLE.length);
    const dot = rest.indexOf('.');
    const section = (dot === -1 ? rest.slice(0, 60) : rest.slice(0, dot)).trim();
    blocks.push({ section, len: body.length });
  }
  return { head, blocks };
}

const surface = [];
for (const ev of events) {
  const op = ev.surfaceOp;
  if (!op) continue;
  if (op === 'append') surface.push(ev);
  else if (op.op === 'replace') {
    for (let j = surface.length - 1; j >= 0; j--) {
      if (surface[j].seq >= op.startSeq && surface[j].seq <= op.endSeq) surface.splice(j, 1);
    }
    surface.push(ev);
  }
}

const rows = surface.map((ev) => {
  const t = messageText(eventMessage(ev) ?? {});
  // 只有 system/message 才是段块容器；助手消息里可能引用这些段块原文，不能切分
  const split = ev.type === 'system/message' ? splitBlocks(t) : { head: t, blocks: [] };
  return { seq: ev.seq, type: ev.type, len: t.length, text: t, ...split };
});
const totalSurfaceChars = rows.reduce((a, r) => a + r.len, 0);

// 组合画像（谁占了 surface）
const composition = new Map();
for (const r of rows) {
  let key;
  if (r.blocks.length) key = 'injected: system-prompt section updates';
  else if (r.type === 'assistant/message') key = 'assistant/message';
  else if (r.type === 'tool/result') key = 'tool/result';
  else if (r.type === 'system/message') key = 'system/message (initial full prompt)';
  else if (r.type === 'user/message') key = 'user/message';
  else key = r.type;
  const a = composition.get(key) ?? { n: 0, chars: 0 };
  a.n++;
  a.chars += r.len;
  composition.set(key, a);
}
console.log(`session=${file}`);
console.log(`events=${events.length} surfaceMessages=${rows.length} surfaceChars=${totalSurfaceChars}\n`);
console.log('=== surface 构成 ===');
for (const [k, a] of [...composition].sort((x, y) => y[1].chars - x[1].chars)) {
  console.log(`  ${String(a.n).padStart(4)}x ${String(a.chars).padStart(8)}ch ${((a.chars / totalSurfaceChars) * 100).toFixed(1)}%  ${k}`);
}

// 段块归属
const sec = new Map();
for (const r of rows) for (const b of r.blocks) {
  const a = sec.get(b.section) ?? { n: 0, chars: 0, lens: [] };
  a.n++;
  a.chars += b.len;
  a.lens.push(b.len);
  sec.set(b.section, a);
}
let blockTotal = 0;
console.log('\n=== system-prompt 段块（surface 上） ===');
for (const [k, a] of [...sec].sort((x, y) => y[1].chars - x[1].chars)) {
  blockTotal += a.chars;
  console.log(`  ${String(a.n).padStart(3)}x ${String(a.chars).padStart(7)}ch (${((a.chars / totalSurfaceChars) * 100).toFixed(1)}%) min/avg/max=${Math.min(...a.lens)}/${Math.round(a.chars / a.n)}/${Math.max(...a.lens)}  ${k}`);
}
console.log(`  段块合计=${blockTotal}ch (${((blockTotal / totalSurfaceChars) * 100).toFixed(1)}%)`);

// 原始事件里（含被压缩遮蔽的）段块次数
const rawSec = new Map();
for (const ev of events) {
  const t = messageText(eventMessage(ev) ?? {});
  if (ev.type !== 'system/message') continue;
  for (const b of splitBlocks(t).blocks) rawSec.set(b.section, (rawSec.get(b.section) ?? 0) + 1);
}
console.log('\n=== 原始事件段块次数（含被 replace 遮蔽） ===');
for (const [k, v] of [...rawSec].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(3)}x ${k}`);

if (dump) {
  console.log('\n=== 每条注入消息 ===');
  for (const r of rows) {
    if (!r.blocks.length) continue;
    const desc = r.blocks.map((b) => `${b.section}:${b.len}`).join(' | ');
    console.log(`  seq=${r.seq} len=${r.len} head=${r.head.length}ch blocks=[${desc}]`);
  }
}
