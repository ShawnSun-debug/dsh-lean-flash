// Replay the message surface (append + replace) and count LIVE runtime-context snapshots.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const lines = readFileSync(path.join(OUT, "raw.jsonl"), "utf8").split(/\r?\n/).filter(Boolean);
const events = lines.map((l) => JSON.parse(l));

function messageText(ev) {
  const d = ev.data ?? {};
  const parts = [];
  const pushArr = (arr) => { if (Array.isArray(arr)) for (const p of arr) if (p && typeof p.text === "string") parts.push(p.text); };
  pushArr(d.content);
  pushArr(d.message?.content);
  return parts.join("\n");
}

const surface = [];
let appends = 0, replaces = 0;
for (const ev of events) {
  const op = ev.surfaceOp;
  if (op === undefined || op === null) continue;
  if (typeof op === "string") {
    if (op !== "append") continue;
    appends++;
    surface.push({ seq: ev.seq, type: ev.type, text: messageText(ev) });
    continue;
  }
  if (op.op === "replace") {
    replaces++;
    for (let i = surface.length - 1; i >= 0; i--) {
      if (surface[i].seq >= op.startSeq && surface[i].seq <= op.endSeq) surface.splice(i, 1);
    }
    surface.push({ seq: ev.seq, type: ev.type, text: messageText(ev) });
  }
}

const isSnap = (t) => t.startsWith("<system-reminder>") && /describes your current session/.test(t);
const live = surface.filter((m) => isSnap(m.text));
const lens = live.map((m) => m.text.length);
const total = lens.reduce((a, b) => a + b, 0);
console.log(`surface messages=${surface.length} appends=${appends} replaces=${replaces}`);
console.log(`LIVE runtime-context snapshots=${live.length} chars=${total} min=${Math.min(...lens)} max=${Math.max(...lens)}`);
console.log("seqs:", live.map((m) => m.seq).join(","));

// our contribution inside live snapshots
const oursRe = /Near-field guide \(([^)]+)\)|Skill gate \(band=([a-z]+)\)|Diligence self-check \(turn (\d+)\)/g;
for (const m of live) {
  const hits = [...m.text.matchAll(oursRe)].map((x) => x[0]);
  console.log(`  seq=${m.seq} len=${m.text.length} ours=[${hits.join(" | ")}]`);
}

writeFileSync(path.join(OUT, "live-surface.json"), JSON.stringify(live.map((m) => ({ seq: m.seq, len: m.text.length })), null, 2));
