// Compact per-snapshot state + complete transition table + projections on two baselines.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const dir = path.join(OUT, "snaps");
const files = readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();

const parse = (raw) => {
  const paras = raw.split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
  const secs = paras.map((p) => {
    const l = p.split(/\r?\n/)[0];
    const m = l.match(/^([A-Z\[][^:.]{3,80}):/);
    return { key: m ? m[1] : l.slice(0, 60).replace(/\s+/g, " "), body: p };
  });
  return { secs, paras };
};
const snaps = files.map((f) => {
  const raw = readFileSync(path.join(dir, f), "utf8");
  const seq = Number(f.match(/seq(\d+)/)[1]);
  const { secs } = parse(raw);
  const bandM = raw.match(/Near-field guide \(([^)]+)\)/);
  const dil = raw.match(/Diligence self-check \(turn (\d+)\)/);
  const gate = raw.match(/Skill gate \(band=([a-z]+)\)/);
  const rounds = raw.match(/最近对话（共 (\d+) 轮）/);
  const memItems = raw.match(/\[记忆库\][\s\S]*?(?=\n\[|\nCurrent working|\nNear-field|$)/);
  const ckpt = raw.match(/Task progress checkpoint[\s\S]{0,60}/);
  return {
    seq, file: f, len: raw.length, raw,
    band: bandM ? bandM[1] : "(none)",
    diligence: dil ? dil[1] : null,
    gate: gate ? gate[1] : null,
    rounds: rounds ? Number(rounds[1]) : null,
    memLen: memItems ? memItems[0].length : 0,
    ckpt: ckpt ? ckpt[0].split(/\r?\n/)[0].slice(0, 60) : null,
    secs,
  };
});

const ours = (k) => k.startsWith("Near-field guide") || k.startsWith("Skill gate") || k.startsWith("Diligence self-check");
const srcOf = (k) => {
  if (ours(k)) return "OURS";
  if (k.startsWith("[短期上下文]") || k.startsWith("Q:") || k.startsWith("A:")) return "MNEME-shortctx";
  if (k.startsWith("[记忆库]") || k.startsWith("（已否决")) return "MNEME-memory";
  if (k.startsWith("[用户设置]")) return "MNEME-settings";
  if (/Task progress checkpoint/.test(k)) return "CKPT?";
  return "HOST-static";
};

console.log("=== per snapshot ===");
console.log("seq | len | band | gate | diligence | shortctxRounds | ckpt");
for (const s of snaps) console.log([s.seq, s.len, s.band, s.gate ?? "-", s.diligence ?? "-", s.rounds ?? "-", s.ckpt ? "yes" : "-"].join(" | "));

console.log("\n=== transitions (compact) ===");
const rows = [];
for (let i = 1; i < snaps.length; i++) {
  const a = snaps[i - 1], b = snaps[i];
  const am = new Map(a.secs.map((x) => [x.key, x.body])), bm = new Map(b.secs.map((x) => [x.key, x.body]));
  const srcs = new Set();
  for (const k of new Set([...am.keys(), ...bm.keys()])) if ((am.get(k) ?? null) !== (bm.get(k) ?? null)) srcs.add(srcOf(k));
  rows.push({ i, a, b, srcs: [...srcs] });
  console.log(`#${String(i).padStart(2)} ${a.seq}->${b.seq} dLen=${b.len - a.len} band=${a.band}->${b.band} srcs=[${[...srcs].join(",")}]`);
}

const oursOnly = rows.filter((r) => r.srcs.length === 1 && r.srcs[0] === "OURS");
console.log("\nOURS-only transitions:", oursOnly.length, oursOnly.map((r) => `#${r.i}`).join(" "));
const mixed = rows.filter((r) => r.srcs.includes("OURS") && r.srcs.length > 1);
console.log("mixed with OURS:", mixed.length, mixed.map((r) => `#${r.i}`).join(" "));

const totalChars = snaps.reduce((n, s) => n + s.len, 0);
const survived = snaps.filter((s, idx) => !oursOnly.some((r) => r.i === idx));
console.log(`\n[A] full history baseline: ${snaps.length} snapshots / ${totalChars} chars`);
console.log(`    if OURS stable: ${snaps.length - oursOnly.length} snapshots / ${totalChars - oursOnly.reduce((n, r) => n + r.b.len, 0)} chars`);

// [B] live-surface baseline
const liveSeq = [1296, 1306, 1429, 1457, 1469, 4863, 4938, 5031, 5085];
const live = snaps.filter((s) => liveSeq.includes(s.seq)).sort((x, y) => x.seq - y.seq);
const liveChars = live.reduce((n, s) => n + s.len, 0);
let liveOursOnly = 0, saved = 0;
for (let i = 1; i < live.length; i++) {
  const a = live[i - 1], b = live[i];
  const am = new Map(a.secs.map((x) => [x.key, x.body])), bm = new Map(b.secs.map((x) => [x.key, x.body]));
  const srcs = new Set();
  for (const k of new Set([...am.keys(), ...bm.keys()])) if ((am.get(k) ?? null) !== (bm.get(k) ?? null)) srcs.add(srcOf(k));
  const only = srcs.size === 1 && [...srcs][0] === "OURS";
  if (only) { liveOursOnly++; saved += b.len; }
  console.log(`live #${i} ${a.seq}->${b.seq} dLen=${b.len - a.len} srcs=[${[...srcs].join(",")}]${only ? "  <== OURS-only" : ""}`);
}
console.log(`\n[B] live surface baseline: ${live.length} snapshots / ${liveChars} chars`);
console.log(`    OURS-only transitions among live: ${liveOursOnly} => ${live.length - liveOursOnly} snapshots / ${liveChars - saved} chars`);

// scaling projection to the lead's 21-message basis
const ratio = liveOursOnly / Math.max(1, live.length - 1);
console.log(`\n[C] scaled to a 21-snapshot basis: OURS-only share ${(ratio * 100).toFixed(0)}% -> ${Math.round(21 * (1 - ratio))} snapshots`);
console.log(`    chars scale factor 37339/${liveChars} = ${(37339 / liveChars).toFixed(2)}; projected chars ~ ${Math.round((liveChars - saved) * (37339 / liveChars))}`);

writeFileSync(path.join(OUT, "compact.json"), JSON.stringify({ snaps: snaps.map(({ raw, secs, ...r }) => r), rows: rows.map((r) => ({ i: r.i, from: r.a.seq, to: r.b.seq, dLen: r.b.len - r.a.len, band: `${r.a.band}->${r.b.band}`, srcs: r.srcs })), oursOnly: oursOnly.map((r) => r.i), liveOursOnly }, null, 2));
