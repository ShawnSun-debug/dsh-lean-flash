// 只读：回放会话 surface，统计注入类文本的出现次数与字符数（调研用）
// 用法: node inject-stats.mjs <session.v4.jsonl.zstd> [--dump]
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const dump = process.argv.includes('--dump');

const text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
const events = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

/** 提取一条消息的可见文本长度（text 分片 + 其他分片 JSON）。 */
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

const CLASSES = [
  { id: 'narration-reminder', label: '叙述提醒', markers: ['过程叙述提醒', 'narration:interim-reminder'] },
  { id: 'narration-contract', label: '叙述契约(长)', markers: ['过程叙述（边做边说）', '## 过程纪律'] },
  { id: 'runtime-context', label: '运行时上下文', markers: ['The following information describes your current session'] },
  { id: 'code-mode', label: 'Code Mode 说明', markers: ['## Code Mode', 'tools:sdk'] },
  { id: 'skill-catalog', label: '技能目录通知', markers: ['The available skill catalog changed'] },
  { id: 'persona', label: 'persona-suffix', markers: ['deployment:persona-suffix', '<persona_suffix'] },
  { id: 'agents-md', label: '工作区指令', markers: ['Instructions from:', '# AGENTS.md'] },
];

function classify(s) {
  const out = [];
  for (const c of CLASSES) if (c.markers.some((m) => s.includes(m))) out.push(c.id);
  return out;
}

// 回放 surface: append 追加; replace 用新消息覆盖 [startSeq,endSeq]
const surface = [];
const appendedByClass = new Map();
let appendCount = 0;
let replaceCount = 0;

for (const ev of events) {
  const op = ev.surfaceOp;
  if (!op) continue;
  if (op === 'append') {
    appendCount++;
    const t = messageText(ev.data?.message);
    surface.push({ seq: ev.seq, type: ev.type, len: t.length, text: t });
    for (const c of classify(t)) appendedByClass.set(c, (appendedByClass.get(c) ?? 0) + 1);
  } else if (op && op.op === 'replace') {
    replaceCount++;
    const t = messageText(ev.data?.message);
    for (let i = surface.length - 1; i >= 0; i--) {
      if (surface[i].seq >= op.startSeq && surface[i].seq <= op.endSeq) surface.splice(i, 1);
    }
    surface.push({ seq: ev.seq, type: ev.type, len: t.length, text: t });
  }
}

const totalSurfaceChars = surface.reduce((a, m) => a + m.len, 0);

const stats = new Map(CLASSES.map((c) => [c.id, { occurrences: [], rawEvents: 0 }]));
for (const ev of events) {
  const t = messageText(ev.data?.message);
  if (!t) continue;
  for (const c of classify(t)) stats.get(c).rawEvents++;
}
for (const m of surface) {
  for (const c of classify(m.text)) stats.get(c).occurrences.push(m);
}

console.log(`session=${file}`);
console.log(`events=${events.length} appendOps=${appendCount} replaceOps=${replaceCount} surfaceMessages=${surface.length}`);
console.log(`surfaceChars=${totalSurfaceChars}`);
console.log('');
for (const c of CLASSES) {
  const s = stats.get(c.id);
  const occ = s.occurrences;
  const chars = occ.reduce((a, m) => a + m.len, 0);
  const lens = occ.map((m) => m.len);
  const min = lens.length ? Math.min(...lens) : 0;
  const max = lens.length ? Math.max(...lens) : 0;
  console.log(`### ${c.id} (${c.label})`);
  console.log(`  表面出现=${occ.length}  原始事件=${s.rawEvents}  总字符=${chars}  占比=${totalSurfaceChars ? ((chars / totalSurfaceChars) * 100).toFixed(1) : '0'}%  单次字符 min/avg/max=${min}/${occ.length ? Math.round(chars / occ.length) : 0}/${max}`);
  if (dump) {
    for (const m of occ) console.log(`    seq=${String(m.seq).padStart(5)} ${m.type.padEnd(16)} ${String(m.len).padStart(6)}ch  ${m.text.slice(0, 50).replace(/\n/g, '\\n')}`);
  }
  console.log('');
}
