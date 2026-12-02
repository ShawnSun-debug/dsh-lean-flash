// Decode session.v4.jsonl.zstd and dump all <system-reminder> runtime-context snapshots.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { zstdDecompressSync } from "node:zlib";
import path from "node:path";

const SRC = "C:\\Users\\charl\\.dsh\\sessions\\--D-Agent~0020Workspace-dsh-lean-router--\\session-7d0efcce-4173-4a9f-860a-997fe7d15d54\\session.v4.jsonl.zstd";
const OUT = path.resolve(".agent-master/snap-out");
mkdirSync(OUT, { recursive: true });

const raw = readFileSync(SRC);
const text = zstdDecompressSync(raw).toString("utf8");
const lines = text.split(/\r?\n/).filter(Boolean);
console.log("jsonl lines:", lines.length);

const records = [];
for (const [i, line] of lines.entries()) {
  try { records.push({ lineNo: i + 1, rec: JSON.parse(line) }); }
  catch (e) { console.log("parse fail line", i + 1, e.message); }
}

// Survey record shapes first
const shape = new Map();
for (const { rec } of records) {
  const k = Object.keys(rec).sort().join(",") + " | type=" + (rec.type ?? rec.kind ?? rec.role ?? "?");
  shape.set(k, (shape.get(k) ?? 0) + 1);
}
console.log("record shapes:");
for (const [k, v] of [...shape.entries()].sort((a, b) => b[1] - a[1])) console.log("  ", v, k);

// Find candidate messages containing system-reminder-ish content anywhere
const hits = [];
function walk(node, where) {
  if (typeof node === "string") {
    if (node.includes("<system-reminder>")) hits.push({ where, len: node.length });
    return;
  }
  if (Array.isArray(node)) { node.forEach((v, i) => walk(v, `${where}[${i}]`)); return; }
  if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) walk(v, `${where}.${k}`);
}
for (const { lineNo, rec } of records) walk(rec, `L${lineNo}`);
console.log("string nodes containing <system-reminder>:", hits.length);
const byWherePrefix = new Map();
for (const h of hits) {
  const key = h.where.replace(/\[\d+\]/g, "[]").replace(/^(L\d+)\./, (m) => m);
  const k2 = key.replace(/^L\d+/, "L*");
  byWherePrefix.set(k2, (byWherePrefix.get(k2) ?? 0) + 1);
}
console.log("paths (normalized):");
for (const [k, v] of [...byWherePrefix.entries()].sort((a, b) => b[1] - a[1])) console.log("  ", v, k);

writeFileSync(path.join(OUT, "raw.jsonl"), text, "utf8");
console.log("wrote raw.jsonl", text.length, "chars");
