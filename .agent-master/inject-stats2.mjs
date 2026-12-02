// 只读：回放会话 surface，统计注入块的次数与字符（调研用；v2 修正 user/message 结构）
// 用法: node inject-stats2.mjs <session.v4.jsonl.zstd> [--dump]
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const dump = process.argv.includes('--dump');
const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
const events = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

/** 事件可能把消息放在 data.message（system/assistant/tool）或 data（user）里。 */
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

const REPLACE_RE = /^The following replaces the earlier instructions from ([^.\n]+)\./;

// 回放 surface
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
  const m = eventMessage(ev);
  const t = messageText(m ?? {});
  return { seq: ev.seq, type: ev.type, len: t.length, text: t };
});
const totalSurfaceChars = rows.reduce((a, r) => a + r.len, 0);

// A) system/message: 按 section 名分组
const sections = new Map();
for (const r of rows) {
  if (r.type !== 'system/message') continue;
  const m = REPLACE_RE.exec(r.text);
  const key = m ? m[1].trim() : '(initial full system prompt)';
  const a = sections.get(key) ?? { n: 0, chars: 0, lens: [], seqs: [] };
  a.n++;
  a.chars += r.len;
  a.lens.push(r.len);
  a.seqs.push(r.seq);
  sections.set(key, a);
}

// 原始事件同样口径（含已被 replace 掉的）
const rawSections = new Map();
for (const ev of events) {
  const r = messageText(eventMessage(ev) ?? {});
  if (ev.type !== 'system/message' || !r) continue;
  const m = REPLACE_RE.exec(r);
  const key = m ? m[1].trim() : '(initial full system prompt)';
  rawSections.set(key, (rawSections.get(key) ?? 0) + 1);
}

console.log(`session=${file}`);
console.log(`events=${events.length} surfaceMessages=${rows.length} surfaceChars=${totalSurfaceChars}`);
console.log('');
console.log('=== A) system/message 注入段（按 section 名） ===');
let sysTotal = 0;
for (const [k, a] of [...sections].sort((x, y) => y[1].chars - x[1].chars)) {
  sysTotal += a.chars;
  const min = Math.min(...a.lens);
  const max = Math.max(...a.lens);
  console.log(`  ${k}`);
  console.log(`    表面=${a.n} 原始事件=${rawSections.get(k) ?? 0} 总字符=${a.chars} (${((a.chars / totalSurfaceChars) * 100).toFixed(1)}%) 单次 min/avg/max=${min}/${Math.round(a.chars / a.n)}/${max}`);
  if (dump) console.log('    seqs=' + a.seqs.join(','));
}
console.log(`  -- system/message 合计 ${sysTotal} 字符 (${((sysTotal / totalSurfaceChars) * 100).toFixed(1)}%)`);

// B) user/message: system-reminder 注入
const reminders = rows.filter((r) => r.type === 'user/message' && r.text.startsWith('<system-reminder>'));
const remMeta = ['describes your current session', 'available skill catalog changed', 'Instructions from:', 'Current working directory'];
const classTotals = new Map(remMeta.map((m) => [m, { n: 0, chars: 0 }]));
let remChars = 0;
for (const r of reminders) {
  remChars += r.len;
  for (const m of remMeta) {
    if (r.text.includes(m)) {
      const a = classTotals.get(m);
      a.n++;
      a.chars += r.len;
    }
  }
}
console.log('');
console.log('=== B) user/message system-reminder 注入 ===');
console.log(`  表面条数=${reminders.length} 总字符=${remChars} (${((remChars / totalSurfaceChars) * 100).toFixed(1)}%)`);
for (const [m, a] of classTotals) console.log(`  含"${m}": ${a.n} 条 / ${a.chars} 字符`);
if (dump) for (const r of reminders) console.log(`    seq=${r.seq} ${r.len}ch :: ${r.text.slice(0, 80).replace(/\n/g, '\\n')}`);

// C) 其它来源
const dev = rows.filter((r) => r.type === 'developer/message');
console.log('');
console.log(`=== C) developer/message ${dev.length} 条 ${dev.reduce((a, r) => a + r.len, 0)} 字符 ===`);
for (const r of dev) console.log(`    seq=${r.seq} ${r.len}ch :: ${r.text.slice(0, 100).replace(/\n/g, '\\n')}`);
