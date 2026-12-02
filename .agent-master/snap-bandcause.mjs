// Correlate observed band with the last real user message's keyword classification.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const lines = readFileSync(path.join(OUT, "raw.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));

const REACT_HINT_RE = /(开发|创建|写一个|写个|生成|做一个|做个|搭建|实现|新增|上线|落地|游戏|网页|网站|构建|脚本|工具|应用|从零|新项目|build|create|develop|generate|implement|new project|scaffold|bootstrap)/gi;
const SPEC_HINT_RE = /(修复|修一下|调试|排查|报错|出错|崩溃|异常|故障|审查|复核|重构|维护|优化|兼容|迁移|升级|为什么|bug|fix|debug|refactor|maintain|broken|error|investigate|regression|regress)/gi;

const textOf = (ev) => {
  const d = ev.data ?? {};
  const out = [];
  const push = (arr) => { if (Array.isArray(arr)) for (const p of arr) if (p && typeof p.text === "string") out.push(p.text); };
  push(d.content); push(d.message?.content);
  return out.join("\n");
};

// real user messages (source.kind === 'user')
const users = [];
for (const ev of lines) {
  if (ev.type !== "user/message") continue;
  const src = ev.data?.source ?? ev.data?.message?.source ?? null;
  const kind = src?.kind ?? null;
  if (kind !== "user") continue;
  const t = textOf(ev);
  if (t.startsWith("<system-reminder>")) continue;
  users.push({ seq: ev.seq, kind, dom: src?.domain ?? src?.type ?? null, text: t.replace(/\s+/g, " ").slice(0, 90) });
}
console.log("real user messages:", users.length);

const classify = (t) => {
  const r = [...t.matchAll(REACT_HINT_RE)].length;
  const s = [...t.matchAll(SPEC_HINT_RE)].length;
  return { r, s, band: r > s ? "react" : s > r ? "spec" : "weak" };
};

// snapshots
const dir = path.join(OUT, "snaps");
const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();
const rows = [];
for (const f of files) {
  const raw = readFileSync(path.join(dir, f), "utf8");
  const seq = Number(f.match(/seq(\d+)/)[1]);
  const bandM = raw.match(/Near-field guide \(([^)]+)\)/);
  const lab = bandM ? bandM[1] : "(none)";
  const band = lab === "hands-on production" ? "react" : lab === "inspect-and-plan" ? "spec" : lab === "self-routed" ? "weak" : null;
  const prev = [...users].filter((u) => u.seq < seq).pop() ?? null;
  const cls = prev ? classify(prev.text) : null;
  rows.push({ seq, band, prevSeq: prev?.seq ?? null, prev: prev?.text ?? null, reactHits: cls?.r, specHits: cls?.s, pred: cls?.band });
}
console.log("\nseq | guideBand | prevUserSeq | react/spec hits | predicted | match?");
for (const r of rows) {
  const match = r.band === null ? "n/a(none)" : r.pred === r.band ? "MATCH" : "MISMATCH";
  console.log(`${r.seq} | ${r.band ?? "-"} | ${r.prevSeq} | ${r.reactHits ?? "-"}/${r.specHits ?? "-"} | ${r.pred ?? "-"} | ${match}`);
  if (r.prev) console.log(`      user: ${r.prev}`);
}
const judged = rows.filter((r) => r.band !== null);
const match = judged.filter((r) => r.pred === r.band).length;
console.log(`\nmatch rate per-turn-classification hypothesis: ${match}/${judged.length} = ${((match / judged.length) * 100).toFixed(0)}%`);
// how many distinct band values and how often changed
let flips = 0;
for (let i = 1; i < rows.length; i++) if (rows[i].band !== rows[i - 1].band) flips++;
console.log("band value changes across snapshots:", flips);
