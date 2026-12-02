// Structured diff between consecutive runtime-context snapshots.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const dir = path.join(OUT, "snaps");
const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();
const snaps = files.map((f) => {
  const raw = readFileSync(path.join(dir, f), "utf8");
  const seq = Number(f.match(/seq(\d+)/)[1]);
  // paragraphs separated by blank lines
  const paras = raw.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
  // key: first 60 chars normalized as a "section key"
  const sections = paras.map((p) => {
    const firstLine = p.split(/\r?\n/)[0];
    const m = firstLine.match(/^([A-Z][^:.]{3,80}):/);
    const key = m ? m[1] : firstLine.slice(0, 60).replace(/\s+/g, " ");
    return { key, body: p };
  });
  return { file: f, seq, raw, sections, charLen: raw.length };
});

console.log("snapshots:", snaps.length, "totalChars:", snaps.reduce((n, s) => n + s.charLen, 0));
console.log("len range:", Math.min(...snaps.map((s) => s.charLen)), "-", Math.max(...snaps.map((s) => s.charLen)));

const rows = [];
for (let i = 1; i < snaps.length; i++) {
  const a = snaps[i - 1], b = snaps[i];
  const aMap = new Map(a.sections.map((s) => [s.key, s.body]));
  const bMap = new Map(b.sections.map((s) => [s.key, s.body]));
  const keys = new Set([...aMap.keys(), ...bMap.keys()]);
  const changed = [];
  for (const k of keys) {
    const av = aMap.get(k) ?? null, bv = bMap.get(k) ?? null;
    if (av === bv) continue;
    if (av === null) changed.push({ key: k, kind: "ADDED", from: "(absent)", to: bv.slice(0, 80) });
    else if (bv === null) changed.push({ key: k, kind: "REMOVED", from: av.slice(0, 80), to: "(absent)" });
    else changed.push({ key: k, kind: "CHANGED", from: av.slice(0, 80), to: bv.slice(0, 80) });
  }
  rows.push({ i: i - 1, from: { seq: a.seq, file: a.file, len: a.charLen }, to: { seq: b.seq, file: b.file, len: b.charLen }, same: a.raw === b.raw, changed });
}

// print table
for (const r of rows) {
  console.log(`\n=== #${r.from.seq} (${r.from.len}) -> #${r.to.seq} (${r.to.len})  ${r.same ? "IDENTICAL" : ""}`);
  if (!r.changed.length) { console.log("  (no structural change)"); continue; }
  for (const c of r.changed) console.log(`  [${c.kind}] ${c.key}\n      old: ${c.from.replace(/\n/g, " ⏎ ")}\n      new: ${c.to.replace(/\n/g, " ⏎ ")}`);
}

// aggregate stats: key -> count of snapshots containing distinct values
const keyVals = new Map();
for (const s of snaps) for (const sec of s.sections) {
  if (!keyVals.has(sec.key)) keyVals.set(sec.key, new Set());
  keyVals.get(sec.key).add(sec.body);
}
console.log("\n=== per-key variability (distinct values across snapshots) ===");
for (const [k, v] of [...keyVals.entries()].sort((x, y) => y[1].size - x[1].size)) console.log(String(v.size).padStart(2), "|", k);

writeFileSync(path.join(OUT, "diff.json"), JSON.stringify(rows, null, 2));
console.log("\nwrote diff.json");
