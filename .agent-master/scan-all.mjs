// 只读：全量扫描 sessions 目录，逐会话输出一行 JSON 统计（调研用）
// 用法: node scan-all.mjs <sessionsRoot> <outJsonl> [keep] [placeholder]
import fs from 'node:fs';
import path from 'node:path';
import z from 'node:zlib';

const [root, outPath, keepRaw, phRaw] = process.argv.slice(2);
const keep = Number(keepRaw ?? 4);
const placeholder = Number(phRaw ?? 100);

function walk(dir, acc) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, acc);
    else if (ent.name === 'session.v4.jsonl.zstd') acc.push(p);
  }
  return acc;
}

const cp = (s) => Array.from(s).length;
const textChars = (m) => {
  let n = 0;
  for (const b of m?.content ?? []) if (b?.type === 'text' && typeof b.text === 'string') n += cp(b.text);
  return n;
};

const files = walk(root, []);
const out = fs.createWriteStream(outPath, { encoding: 'utf8' });
let done = 0;

for (const file of files) {
  try {
    const text = z.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
    const events = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        /* ignore truncated tail */
      }
    }
    let turns = 0;
    let userMsgs = 0;
    let assistantMsgs = 0;
    let pruneCount = 0;
    let replaceCount = 0;
    let allChars = 0;
    const trs = [];
    for (const e of events) {
      if (e.type === 'turn/start') turns++;
      if (e.type === 'user/message') {
        userMsgs++;
        allChars += textChars(e.data?.message);
      }
      if (e.type === 'assistant/message') {
        assistantMsgs++;
        allChars += textChars(e.data?.message);
      }
      if (e.type === 'compaction/prune') pruneCount++;
      if (e.type === 'tool/result') {
        const chars = textChars(e.data?.message);
        trs.push({ seq: e.seq, chars });
        allChars += chars;
      }
      if (e.surfaceOp && typeof e.surfaceOp === 'object') {
        replaceCount++;
        if (e.type === 'tool/result') {
          for (let s = e.surfaceOp.startSeq; s <= e.surfaceOp.endSeq; s++) {
            const hit = trs.find((t) => t.seq === s);
            if (hit) hit.dead = true;
          }
        }
      }
    }
    const live = trs.filter((t) => !t.dead);
    const total = live.reduce((a, t) => a + t.chars, 0);
    const sorted = [...live].sort((a, b) => a.seq - b.seq);
    const tail = sorted.slice(-keep);
    const head = sorted.slice(0, Math.max(0, sorted.length - keep));
    const after = tail.reduce((a, t) => a + t.chars, 0) + head.length * placeholder;
    out.write(JSON.stringify({
      file,
      bytes: fs.statSync(file).size,
      events: events.length,
      turns,
      userMsgs,
      assistantMsgs,
      toolResults: live.length,
      toolResultChars: total,
      msgChars: allChars,
      pruneCount,
      replaceCount,
      keptChars: tail.reduce((a, t) => a + t.chars, 0),
      afterChars: after,
      saved: total - after,
      biggest: Math.max(0, ...live.map((t) => t.chars)),
    }) + '\n');
  } catch (err) {
    out.write(JSON.stringify({ file, error: String(err) }) + '\n');
  }
  done++;
  if (done % 25 === 0) console.log('scanned ' + done + '/' + files.length);
}
out.end();
console.log('DONE ' + done + ' files');
