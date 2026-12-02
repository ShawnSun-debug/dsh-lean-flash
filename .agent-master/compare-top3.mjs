// 只读：对比“现有 8192 裁剪器” vs “保留最近 N 条 + 100 字符占位符”
// 用法: node compare-top3.mjs <file1> <file2> <file3> [keep] [placeholder]
import fs from 'node:fs';
import z from 'node:zlib';

const args = process.argv.slice(2);
const files = args.filter((a) => a.endsWith('.zstd'));
const keep = Number(args.find((a) => /^\d+$/.test(a)) ?? 4);
const placeholder = 100;

const MARKER = '\n\n[... tool result middle pruned ...]\n\n';
const MARKER_CPS = Array.from(MARKER).length; // 39
const cfg = { threshold: 8192, head: 4096, tail: 1024 };

const cp = (s) => Array.from(s).length;
const textChars = (m) => {
  let n = 0;
  for (const b of m?.content ?? []) if (b?.type === 'text' && typeof b.text === 'string') n += cp(b.text);
  return n;
};
const prunedSize = (n) => (n > cfg.threshold ? cfg.head + MARKER_CPS + cfg.tail : n);

for (const file of files) {
  const text = z.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
  const events = [];
  for (const line of text.split('\n')) if (line.trim()) { try { events.push(JSON.parse(line)); } catch { /* tail */ } }

  const dead = new Set();
  for (const e of events) {
    if (e.surfaceOp && typeof e.surfaceOp === 'object') {
      for (let s = e.surfaceOp.startSeq; s <= e.surfaceOp.endSeq; s++) dead.add(s);
    }
  }
  const live = events
    .filter((e) => e.type === 'tool/result' && !dead.has(e.seq))
    .map((e) => ({ seq: e.seq, chars: textChars(e.data?.message) }))
    .sort((a, b) => a.seq - b.seq);

  const total = live.reduce((a, t) => a + t.chars, 0);
  const overThreshold = live.filter((t) => t.chars > cfg.threshold);
  const afterExisting = live.reduce((a, t) => a + prunedSize(t.chars), 0);
  const head = live.slice(0, Math.max(0, live.length - keep));
  const tail = live.slice(-keep);
  const afterKeep = tail.reduce((a, t) => a + t.chars, 0) + head.length * placeholder;
  const afterBoth = tail.reduce((a, t) => a + prunedSize(t.chars), 0) + head.length * placeholder;

  console.log(JSON.stringify({
    file: file.slice(-12),
    toolResults: live.length,
    totalToolChars: total,
    over8192: overThreshold.length,
    over8192Chars: overThreshold.reduce((a, t) => a + t.chars, 0),
    afterExistingPruner: afterExisting,
    existingSaved: total - afterExisting,
    existingSavedPct: +(((total - afterExisting) / total) * 100).toFixed(2),
    afterKeepN: afterKeep,
    keepNSaved: total - afterKeep,
    keepNSavedPct: +(((total - afterKeep) / total) * 100).toFixed(2),
    keepNOverPruner: afterExisting - afterKeep,
    afterBoth,
    markerCps: MARKER_CPS,
  }));
}
