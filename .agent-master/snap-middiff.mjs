// Pinpoint the actual differing region inside changed sections (trim common prefix/suffix).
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
  return { file: f, seq, raw, sections, charLen: raw.length };
});

function midDiff(a, b) {
  let p = 0;
  const n = Math.min(a.length, b.length);
  while (p < n && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return {
    prefixCtx: a.slice(Math.max(0, p - 40), p),
    aMid: a.slice(p, a.length - s),
    bMid: b.slice(p, b.length - s),
    suffixCtx: s ? a.slice(a.length - s) : "",
  };
}

const out = [];
const hist = new Map(); // sectionKey -> list of {seq, len, body}
for (const s of snaps) for (const sec of s.sections) {
  if (!hist.has(sec.key)) hist.set(sec.key, []);
  hist.get(sec.key).push({ seq: s.seq, len: sec.body.length, body: sec.body });
}

let trans = 0;
for (let i = 1; i < snaps.length; i++) {
  const a = snaps[i - 1], b = snaps[i];
  const aMap = new Map(a.sections.map((s) => [s.key, s.body]));
  const bMap = new Map(b.sections.map((s) => [s.key, s.body]));
  const lines = [];
  for (const k of new Set([...aMap.keys(), ...bMap.keys()])) {
    const av = aMap.get(k) ?? null, bv = bMap.get(k) ?? null;
    if (av === bv) continue;
    if (av === null) lines.push(`  +ADDED  ${k}  ::  ${bv.slice(0, 160).replace(/\n/g, " ⏎ ")}`);
    else if (bv === null) lines.push(`  -REMOVED ${k}  ::  was ${av.slice(0, 160).replace(/\n/g, " ⏎ ")}`);
    else {
      const d = midDiff(av, bv);
      lines.push(`  ~CHANGED ${k}`);
      lines.push(`     ctx: …${d.prefixCtx.replace(/\n/g, "⏎")}`);
      lines.push(`     old: [${d.aMid.length}] ${d.aMid.slice(0, 150).replace(/\n/g, "⏎")}`);
      lines.push(`     new: [${d.bMid.length}] ${d.bMid.slice(0, 150).replace(/\n/g, "⏎")}`);
      if (d.aMid.length > 150 || d.bMid.length > 150) lines.push(`     (truncated; full lens old=${d.aMid.length} new=${d.bMid.length})`);
    }
    trans++;
  }
  out.push(`#${i - 1}: seq ${a.seq} (${a.charLen}) -> seq ${b.seq} (${b.charLen})  ${lines.length ? "" : "IDENTICAL"}`);
  out.push(...(lines.length ? lines : ["  (no change)"]));
}

// section presence + variability summary
out.push("\n===== SECTION SUMMARY =====");
for (const [k, arr] of [...hist.entries()].sort((x, y) => y[1].length - x[1].length)) {
  const distinct = new Set(arr.map((x) => x.body)).size;
  out.push(`${String(arr.length).padStart(2)} snapshots | ${String(distinct).padStart(2)} distinct | avgLen ${Math.round(arr.reduce((n, x) => n + x.len, 0) / arr.length)} | first@${arr[0].seq} | ${k}`);
}

const reportPath = path.join(OUT, "diff-report.txt");
writeFileSync(reportPath, out.join("\n"), "utf8");
console.log("transitions:", snaps.length - 1, "changedSectionEvents:", trans);
console.log("report:", reportPath, out.join("\n").length, "chars");
