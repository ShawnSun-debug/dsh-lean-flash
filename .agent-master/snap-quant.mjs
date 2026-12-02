// Quantify: which transitions are triggered solely by our sections; char share by source.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const dir = path.join(OUT, "snaps");
const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();
const snaps = files.map((f) => {
  const raw = readFileSync(path.join(dir, f), "utf8");
  const seq = Number(f.match(/seq(\d+)/)[1]);
  const paras = raw.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
  const sections = paras.map((p) => {
    const firstLine = p.split(/\r?\n/)[0];
    const m = firstLine.match(/^([A-Z\[][^:.]{3,80}):/);
    const key = m ? m[1] : firstLine.slice(0, 60).replace(/\s+/g, " ");
    return { key, body: p };
  });
  return { seq, raw, sections, charLen: raw.length };
});

const srcOf = (k) => {
  if (k.startsWith("Near-field guide") || k.startsWith("Skill gate") || k.startsWith("Diligence self-check")) return "OURS";
  if (k.startsWith("[短期上下文]") || k.startsWith("Q: ") || k.startsWith("A: ")) return "SHORTCTX(其他插件)";
  if (k.startsWith("[记忆库]") || k.startsWith("（已否决") || k.startsWith("[用户设置]")) return "MNEME(其他插件)";
  if (k.startsWith("Task progress checkpoint")) return "TIMELINE(?)";
  if (k.startsWith("The following information")) return "HOST-HEAD";
  return "OTHER";
};

// char share per source across all snapshots
const share = new Map();
for (const s of snaps) for (const sec of s.sections) {
  const k = srcOf(sec.key);
  share.set(k, (share.get(k) ?? 0) + sec.body.length);
}
const totalChars = snaps.reduce((n, s) => n + s.charLen, 0);
console.log("total section chars:", [...share.values()].reduce((a, b) => a + b, 0), "vs raw total", totalChars);
console.log("\nchar share by source (summed over", snaps.length, "snapshots):");
for (const [k, v] of [...share.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${v} (${((v / totalChars) * 100).toFixed(1)}%)`);

// per-snapshot OURS char length distribution
const oursLens = snaps.map((s) => s.sections.filter((x) => srcOf(x.key) === "OURS").reduce((n, x) => n + x.body.length, 0));
console.log("\nOURS chars per snapshot: min", Math.min(...oursLens), "max", Math.max(...oursLens), "avg", Math.round(oursLens.reduce((a, b) => a + b, 0) / oursLens.length));

// transitions trigger classification
const rows = [];
for (let i = 1; i < snaps.length; i++) {
  const a = snaps[i - 1], b = snaps[i];
  const aMap = new Map(a.sections.map((s) => [s.key, s.body]));
  const bMap = new Map(b.sections.map((s) => [s.key, s.body]));
  const srcs = new Set();
  for (const k of new Set([...aMap.keys(), ...bMap.keys()])) {
    if ((aMap.get(k) ?? null) !== (bMap.get(k) ?? null)) srcs.add(srcOf(k));
  }
  rows.push({ i, fromSeq: a.seq, toSeq: b.seq, lenA: a.charLen, lenB: b.charLen, srcs: [...srcs].sort() });
}

const counts = new Map();
for (const r of rows) counts.set(r.srcs.join("+"), (counts.get(r.srcs.join("+")) ?? 0) + 1);
console.log("\ntransitions grouped by triggering sources:");
for (const [k, v] of [...counts.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${v}  x  ${k}`);

const oursOnly = rows.filter((r) => r.srcs.length === 1 && r.srcs[0] === "OURS");
console.log("\n=== transitions triggered ONLY by OURS: " + oursOnly.length);
for (const r of oursOnly) console.log(`  #${r.i} seq ${r.fromSeq}→${r.toSeq} (${r.lenA}→${r.lenB})`);

const mixed = rows.filter((r) => r.srcs.includes("OURS") && r.srcs.length > 1);
console.log("\nmixed transitions including OURS:", mixed.length, "->", mixed.map((r) => `#${r.i}`).join(" "));

// projected: if OURS were byte-stable, drop ours-only transitions
const remaining = snaps.filter((s, idx) => !oursOnly.some((r) => r.i === idx));
console.log("\nprojection: snapshots", snaps.length, "->", remaining.length);
console.log("projection: total chars", totalChars, "->", remaining.reduce((n, s) => n + s.charLen, 0));

writeFileSync(path.join(OUT, "quant.json"), JSON.stringify({ share: [...share.entries()], rows, oursOnly, totalChars }, null, 2), "utf8");
