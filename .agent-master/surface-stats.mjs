// 只读：按“当前 surface”口径统计（调研用）
// surface 折叠 = append 节点 + replace 节点 - 被 replace 覆盖的区间
// 用法: node surface-stats.mjs <file...> [keep]
import fs from 'node:fs';
import z from 'node:zlib';

const args = process.argv.slice(2);
const keep = Number(args.find((a) => /^\d+$/.test(a)) ?? 4);
const placeholder = 100;
const files = args.filter((a) => a.endsWith('.zstd'));

const MARKER = '\n\n[... tool result middle pruned ...]\n\n';
const MARKER_CPS = Array.from(MARKER).length;
const cp = (s) => Array.from(s).length;
const textChars = (m) => {
  let n = 0;
  for (const b of m?.content ?? []) if (b?.type === 'text' && typeof b.text === 'string') n += cp(b.text);
  return n;
};

for (const file of files) {
  const events = [];
  for (const line of z.zstdDecompressSync(fs.readFileSync(file)).toString('utf8').split('\n')) {
    if (line.trim()) { try { events.push(JSON.parse(line)); } catch { /* tail */ } }
  }

  const shadowed = new Set();
  const isNode = new Map(); // seq -> true for surface nodes
  for (const e of events) {
    const op = e.surfaceOp;
    if (op === 'append') isNode.set(e.seq, true);
    else if (op && typeof op === 'object') {
      isNode.set(e.seq, true);
      for (let s = op.startSeq; s <= op.endSeq; s++) shadowed.add(s);
    }
  }
  const nodes = events.filter((e) => isNode.has(e.seq) && !shadowed.has(e.seq));

  const byType = {};
  let toolChars = 0;
  let allMsgChars = 0;
  const trs = [];
  for (const e of nodes) {
    const chars = textChars(e.data?.message);
    byType[e.type] = (byType[e.type] ?? 0) + chars;
    allMsgChars += chars;
    if (e.type === 'tool/result') {
      trs.push({ seq: e.seq, chars });
      toolChars += chars;
    }
  }
  trs.sort((a, b) => a.seq - b.seq);
  const sizes = trs.map((t) => t.chars).sort((a, b) => a - b);
  const pct = (p) => sizes[Math.min(sizes.length - 1, Math.floor(sizes.length * p))] ?? 0;

  const head = trs.slice(0, Math.max(0, trs.length - keep));
  const tail = trs.slice(-keep);
  const afterKeep = tail.reduce((a, t) => a + t.chars, 0) + head.length * placeholder;
  const afterExisting = trs.reduce((a, t) => a + (t.chars > 8192 ? 4096 + MARKER_CPS + 1024 : t.chars), 0);

  console.log(JSON.stringify({
    session: file.split('\\').slice(-2, -1)[0],
    turnsEvents: nodes.length,
    msgCharsOnSurface: allMsgChars,
    toolCharsOnSurface: toolChars,
    toolSharePct: allMsgChars ? +((toolChars / allMsgChars) * 100).toFixed(1) : 0,
    toolResults: trs.length,
    over8192: trs.filter((t) => t.chars > 8192).length,
    medianChars: pct(0.5),
    p90Chars: pct(0.9),
    maxChars: sizes.at(-1) ?? 0,
    keepN: keep,
    keptChars: tail.reduce((a, t) => a + t.chars, 0),
    placeholderCost: head.length * placeholder,
    afterKeepN: afterKeep,
    savedByKeepN: toolChars - afterKeep,
    savedByKeepNPct: toolChars ? +(((toolChars - afterKeep) / toolChars) * 100).toFixed(1) : 0,
    savedOfAllMsgsPct: allMsgChars ? +(((toolChars - afterKeep) / allMsgChars) * 100).toFixed(1) : 0,
    afterExisting8192: afterExisting,
    savedByExisting: toolChars - afterExisting,
    incrementalVsExisting: afterExisting - afterKeep,
    byType,
  }));
}
