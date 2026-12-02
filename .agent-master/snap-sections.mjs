// Print section inventory of chosen snapshots: header + first 120 chars of each paragraph.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const dir = path.join(OUT, "snaps");
const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();
const pick = [files[0], files[files.length - 1]];
for (const f of pick) {
  const raw = readFileSync(path.join(dir, f), "utf8");
  const paras = raw.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
  console.log(`\n########## ${f}  (${raw.length} chars, ${paras.length} paragraphs)`);
  paras.forEach((p, i) => {
    const head = p.split(/\r?\n/).slice(0, 2).join(" ⏎ ");
    console.log(`--- [${i}] len=${p.length}\n    ${head.slice(0, 200)}`);
  });
}
