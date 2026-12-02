// Extract candidate system-reminder messages with metadata, dedupe, dump each snapshot body.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
mkdirSync(OUT, { recursive: true });
const text = readFileSync(path.join(OUT, "raw.jsonl"), "utf8");
const lines = text.split(/\r?\n/).filter(Boolean);

const cands = [];
for (const [i, line] of lines.entries()) {
  const rec = JSON.parse(line);
  const t = rec.type ?? "";
  // message-shaped records
  const collect = (arr, where) => {
    if (!Array.isArray(arr)) return;
    for (const [j, part] of arr.entries()) {
      if (part && typeof part.text === "string" && part.text.includes("<system-reminder>")) {
        cands.push({
          lineNo: i + 1, type: t, seq: rec.seq, time: rec.time,
          surfaceOp: rec.surfaceOp ?? null, where: `${where}[${j}]`,
          kind: part.type ?? null, len: part.text.length,
          sha: createHash("sha1").update(part.text).digest("hex").slice(0, 12),
          text: part.text,
        });
      }
    }
  };
  if (rec.data && typeof rec.data === "object") {
    collect(rec.data.content, "data.content");
    collect(rec.data.inserted?.flatMap?.((x) => x.content ?? []) ?? null, "data.inserted.content");
    collect(rec.data.message?.content, "data.message.content");
  }
}

console.log("candidates:", cands.length);
const byType = new Map();
for (const c of cands) byType.set(c.type, (byType.get(c.type) ?? 0) + 1);
console.log("by type:", [...byType.entries()]);

// order by seq then lineNo
cands.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.lineNo - b.lineNo);
console.log("\nseq / type / surfaceOp / where / len / sha");
for (const c of cands) console.log([c.seq, c.type, c.surfaceOp ?? "-", c.where, c.len, c.sha].join(" | "));

// unique by sha
const uniq = new Map();
for (const c of cands) if (!uniq.has(c.sha)) uniq.set(c.sha, c);
console.log("\nunique bodies:", uniq.size);

// how many unique are user/message typed
const uniqUser = [...uniq.values()].filter((c) => c.type === "user/message");
console.log("unique in user/message:", uniqUser.length);

mkdirSync(path.join(OUT, "snaps"), { recursive: true });
uniqUser.forEach((c, idx) => {
  writeFileSync(path.join(OUT, "snaps", `snap-${String(idx + 1).padStart(3, "0")}-seq${c.seq}-${c.sha}.txt`), c.text, "utf8");
});
writeFileSync(path.join(OUT, "index.json"), JSON.stringify(uniqUser.map((c) => ({ seq: c.seq, lineNo: c.lineNo, len: c.len, sha: c.sha, surfaceOp: c.surfaceOp })), null, 2));
console.log("wrote", uniqUser.length, "snapshot files");
