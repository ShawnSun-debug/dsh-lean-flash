// Inspect the guide paragraph for specific snapshot pairs.
import { readFileSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(".agent-master/snap-out/snaps");
const load = (seq) => {
  const files = readFileSync(path.join(dir, "..", "index-dummy"), "utf8"); // unused
};
import { readdirSync } from "node:fs";
const map = new Map();
for (const f of readdirSync(dir)) {
  const seq = Number(f.match(/seq(\d+)/)[1]);
  map.set(seq, readFileSync(path.join(dir, f), "utf8"));
}
const guide = (raw) => {
  const i = raw.indexOf("Near-field guide");
  if (i < 0) return "";
  return raw.slice(i);
};
for (const [a, b] of [[2084, 2292], [2764, 2899], [144, 635], [659, 705]]) {
  const ga = guide(map.get(a)), gb = guide(map.get(b));
  let p = 0; const n = Math.min(ga.length, gb.length);
  while (p < n && ga[p] === gb[p]) p++;
  let s = 0;
  while (s < n - p && ga[ga.length - 1 - s] === gb[gb.length - 1 - s]) s++;
  console.log(`\n===== ${a} -> ${b} : guideLen ${ga.length} -> ${gb.length} (delta ${gb.length - ga.length})`);
  console.log(`  commonPrefix: …${ga.slice(Math.max(0, p - 30), p).replace(/\n/g, "⏎")}`);
  console.log(`  A-only[${ga.length - p - s}]: ${ga.slice(p, ga.length - s).replace(/\n/g, "⏎").slice(0, 200)}`);
  console.log(`  B-only[${gb.length - p - s}]: ${gb.slice(p, gb.length - s).replace(/\n/g, "⏎").slice(0, 200)}`);
}
