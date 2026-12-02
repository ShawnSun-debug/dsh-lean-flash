// Compact transition table (UTF-8 file) + per-key change counts.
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
  return { seq, raw, sections, charLen: raw.length, paraCount: paras.length };
});

// section labels: stable short ids
const labelOf = (key) => {
  if (key.startsWith("[短期上下文]")) return "SHORTCTX";
  if (key.startsWith("[记忆库]")) return "MEMORY";
  if (key.startsWith("Near-field guide")) return "NEARGUIDE";
  if (key.startsWith("The following information describes")) return "SESSION-HEAD";
  if (key.startsWith("Q: ")) return "SHORTCTX-TURN";
  if (key.startsWith("A: ")) return "SHORTCTX-TURN";
  if (key.startsWith("（已否决")) return "MEMORY-TAIL";
  return "OTHER:" + key.slice(0, 40);
};

function midDiff(a, b) {
  let p = 0;
  const n = Math.min(a.length, b.length);
  while (p < n && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { aMid: a.slice(p, a.length - s), bMid: b.slice(p, b.length - s), prefixCtx: a.slice(Math.max(0, p - 30), p) };
}

const rows = [];
const keyStat = new Map();
for (let i = 1; i < snaps.length; i++) {
  const a = snaps[i - 1], b = snaps[i];
  const aMap = new Map(a.sections.map((s) => [s.key, s.body]));
  const bMap = new Map(b.sections.map((s) => [s.key, s.body]));
  const items = [];
  for (const k of new Set([...aMap.keys(), ...bMap.keys()])) {
    const av = aMap.get(k) ?? null, bv = bMap.get(k) ?? null;
    if (av === bv) continue;
    const lab = labelOf(k);
    let kind, from, to;
    if (av === null) { kind = "ADDED"; from = "(absent)"; to = bv.slice(0, 70); }
    else if (bv === null) { kind = "REMOVED"; from = av.slice(0, 70); to = "(absent)"; }
    else {
      kind = "CHANGED";
      const d = midDiff(av, bv);
      from = d.aMid.slice(0, 70); to = d.bMid.slice(0, 70);
      if (!d.aMid && !d.bMid) { kind = "SHIFTED"; }
    }
    items.push({ lab, key: k.slice(0, 30), kind, from: from.replace(/\n/g, "⏎"), to: to.replace(/\n/g, "⏎") });
    keyStat.set(lab, (keyStat.get(lab) ?? 0) + 1);
  }
  rows.push({ i, fromSeq: a.seq, toSeq: b.seq, lenA: a.charLen, lenB: b.charLen, identical: a.raw === b.raw, items });
}

const out = [];
out.push("# snapshot transitions");
out.push(`snapshots=${snaps.length} totalChars=${snaps.reduce((n, s) => n + s.charLen, 0)} identicalTransitions=${rows.filter((r) => r.identical).length}`);
out.push("");
out.push("| # | seq | len | changed item | kind | old → new |");
out.push("|---|---|---|---|---|---|");
rows.forEach((r, idx) => {
  if (!r.items.length) { out.push(`| ${idx} | ${r.fromSeq}→${r.toSeq} | ${r.lenA}→${r.lenB} | (identical) | - | - |`); return; }
  r.items.forEach((it, j) => {
    const first = j === 0;
    out.push(`| ${first ? idx : ""} | ${first ? `${r.fromSeq}→${r.toSeq}` : ""} | ${first ? `${r.lenA}→${r.lenB}` : ""} | ${it.lab} | ${it.kind} | ${it.from.slice(0, 70)} → ${it.to.slice(0, 70)} |`);
  });
});
out.push("");
out.push("## change events by item");
for (const [k, v] of [...keyStat.entries()].sort((x, y) => y[1] - x[1])) out.push(`- ${k}: ${v}`);

writeFileSync(path.join(OUT, "diff-table.md"), out.join("\n"), "utf8");
console.log("rows:", rows.length, "events:", [...keyStat.entries()], "-> diff-table.md");
