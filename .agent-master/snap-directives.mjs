// Find band changes and the directives that explain them.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const lines = readFileSync(path.join(OUT, "raw.jsonl"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const textOf = (ev) => {
  const d = ev.data ?? {}; const out = [];
  const push = (a) => { if (Array.isArray(a)) for (const p of a) if (p && typeof p.text === "string") out.push(p.text); };
  push(d.content); push(d.message?.content); return out.join("\n");
};

// any message mentioning router directives / slash commands
console.log("=== messages containing [router] or /band ===");
for (const ev of lines) {
  if (ev.type !== "user/message") continue;
  const t = textOf(ev);
  if (!t || t.startsWith("<system-reminder>")) continue;
  const m = t.match(/\[router\][^\n]{0,90}|\/band[^\n]{0,60}/g);
  if (m) {
    const kind = ev.data?.source?.kind ?? ev.data?.message?.source?.kind ?? "?";
    console.log(`seq=${ev.seq} kind=${kind} :: ${[...new Set(m)].join(" || ")}`);
  }
}

// snapshot band transitions with preceding user message
const dir = path.join(OUT, "snaps");
const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();
const snaps = files.map((f) => {
  const raw = readFileSync(path.join(dir, f), "utf8");
  const seq = Number(f.match(/seq(\d+)/)[1]);
  const bm = raw.match(/Near-field guide \(([^)]+)\)/);
  return { seq, label: bm ? bm[1] : "(none)", len: raw.length };
});
console.log("\n=== band transitions between consecutive snapshots ===");
for (let i = 1; i < snaps.length; i++) {
  if (snaps[i].label === snaps[i - 1].label) continue;
  const a = snaps[i - 1], b = snaps[i];
  const priorUsers = lines.filter((e) => e.type === "user/message" && e.seq >= a.seq && e.seq < b.seq)
    .filter((e) => !textOf(e).startsWith("<system-reminder>"))
    .map((e) => ({ seq: e.seq, kind: e.data?.source?.kind ?? "?", t: textOf(e).replace(/\s+/g, " ").slice(0, 70) }));
  console.log(`\n#seq ${a.seq}(${a.label}) -> ${b.seq}(${b.label})`);
  for (const u of priorUsers) console.log(`   in-between user msg seq=${u.seq} kind=${u.kind} :: ${u.t}`);
}
