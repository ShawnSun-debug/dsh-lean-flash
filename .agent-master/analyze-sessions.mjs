// 只读：会话历史体积统计（调研用，不改任何仓库源码）
// 用法:
//   node analyze-sessions.mjs --sample <file>
//   node analyze-sessions.mjs --stats <file> [keep=4] [placeholder=100]
import fs from 'node:fs';
import z from 'node:zlib';

function readEvents(file) {
  const text = z.zstdDecompressSync(fs.readFileSync(file)).toString('utf8');
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* 尾行可能被截断，忽略 */
    }
  }
  return out;
}

const cp = (s) => Array.from(s).length;

function textChars(message) {
  let n = 0;
  for (const b of message?.content ?? []) {
    if (b?.type === 'text' && typeof b.text === 'string') n += cp(b.text);
  }
  return n;
}

const mode = process.argv[2];
const file = process.argv[3];
const keep = Number(process.argv[4] ?? 4);
const placeholder = Number(process.argv[5] ?? 100);

if (mode === '--sample') {
  const events = readEvents(file);
  const hist = new Map();
  for (const e of events) hist.set(e.type, (hist.get(e.type) ?? 0) + 1);
  console.log('events=' + events.length);
  console.log([...hist.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => t + '=' + n).join('\n'));
  const sample = events.find((e) => e.type === 'tool/result');
  console.log('--- tool/result sample ---');
  console.log(JSON.stringify(sample).slice(0, 1400));
  process.exit(0);
}

if (mode === '--stats') {
  const events = readEvents(file);
  const surfaceOps = { append: 0, replace: 0 };
  const pruneEvents = [];
  const toolResults = []; // {seq, chars}
  let userTurns = 0;
  let assistantMsgs = 0;
  let allMsgChars = 0;

  for (const e of events) {
    if (e.surfaceOp === 'append') surfaceOps.append++;
    else if (e.surfaceOp && typeof e.surfaceOp === 'object') surfaceOps.replace++;
    if (e.type === 'compaction/prune') pruneEvents.push(e.seq);
    if (e.type === 'tool/result') {
      const chars = textChars(e.data?.message);
      toolResults.push({ seq: e.seq, chars });
      allMsgChars += chars;
    }
    if (e.type === 'user/message') {
      userTurns++;
      allMsgChars += textChars(e.data?.message);
    }
    if (e.type === 'assistant/message') {
      assistantMsgs++;
      allMsgChars += textChars(e.data?.message);
    }
  }

  // 只统计“当前仍在 surface 上”的工具结果（去掉被 replace 覆盖掉的旧节点）
  const replacedSeqs = new Set();
  for (const e of events) {
    if (e.type === 'tool/result' && e.surfaceOp && typeof e.surfaceOp === 'object') {
      for (let s = e.surfaceOp.startSeq; s <= e.surfaceOp.endSeq; s++) replacedSeqs.add(s);
    }
  }
  const live = toolResults.filter((t) => !replacedSeqs.has(t.seq));

  const total = live.reduce((a, t) => a + t.chars, 0);
  const sorted = [...live].sort((a, b) => a.seq - b.seq);
  const tail = sorted.slice(-keep);
  const head = sorted.slice(0, Math.max(0, sorted.length - keep));
  const keptChars = tail.reduce((a, t) => a + t.chars, 0);
  const replacedCount = head.length;
  const afterChars = keptChars + replacedCount * placeholder;
  const saved = total - afterChars;

  console.log(JSON.stringify({
    file,
    events: events.length,
    userMessages: userTurns,
    assistantMessages: assistantMsgs,
    surfaceOps,
    pruneEvents: pruneEvents.length,
    toolResultsAll: toolResults.length,
    toolResultsLive: live.length,
    toolResultChars: total,
    msgCharsAll: allMsgChars,
    toolSharePct: allMsgChars > 0 ? +((total / allMsgChars) * 100).toFixed(1) : 0,
    keep,
    placeholder,
    replacedCount,
    afterChars,
    savedChars: saved,
    savedPct: total > 0 ? +((saved / total) * 100).toFixed(1) : 0,
    savedOfAllPct: allMsgChars > 0 ? +((saved / allMsgChars) * 100).toFixed(1) : 0,
    biggestToolResult: Math.max(0, ...live.map((t) => t.chars)),
  }));
  process.exit(0);
}

console.error('usage: --sample|--stats <file> [keep] [placeholder]');
process.exit(1);
