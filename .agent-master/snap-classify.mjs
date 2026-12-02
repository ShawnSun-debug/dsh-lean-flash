// Split every candidate message into <system-reminder> blocks, classify by header line.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const OUT = path.resolve(".agent-master/snap-out");
const text = readFileSync(path.join(OUT, "raw.jsonl"), "utf8");
const lines = text.split(/\r?\n/).filter(Boolean);

const BLOCK = /<system-reminder>([\s\S]*?)<\/system-reminder>/g;
const blocks = [];
for (const [i, line] of lines.entries()) {
  const rec = JSON.parse(line);
  const push = (part, where) => {
    if (!part || typeof part.text !== "string") return;
    for (const m of part.text.matchAll(BLOCK)) {
      const body = m[1];
      const head = body.trim().split(/\r?\n/)[0] ?? "";
      blocks.push({
        lineNo: i + 1, type: rec.type, seq: rec.seq, where,
        head: head.slice(0, 100), len: body.length,
        sha: createHash("sha1").update(body).digest("hex").slice(0, 12),
        body,
      });
    }
  };
  if (rec.data && typeof rec.data === "object") {
    (rec.data.content ?? []).forEach((p, j) => push(p, `content[${j}]`));
    (rec.data.inserted ?? []).forEach((x) => (x.content ?? []).forEach((p, j) => push(p, `inserted[${j}]`)));
  }
}

console.log("total reminder blocks:", blocks.length);
const byHead = new Map();
for (const b of blocks) byHead.set(b.head, (byHead.get(b.head) ?? 0) + 1);
console.log("\ndistinct header lines:");
for (const [k, v] of [...byHead.entries()].sort((a, b) => b[1] - a[1])) console.log("  ", v, "|", k);

// pick runtime-context snapshots
const SNAP = blocks.filter((b) => b.type === "user/message" && /describes your current session|Current working directory/i.test(b.body));
console.log("\nsnapshot-ish (user/message + session header):", SNAP.length);
SNAP.sort((a, b) => a.seq - b.seq);
console.log("seq | len | sha | where");
for (const s of SNAP) console.log([s.seq, s.len, s.sha, s.where].join(" | "));
console.log("total chars:", SNAP.reduce((n, s) => n + s.len, 0));

const dir = path.join(OUT, "snaps");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
SNAP.forEach((s, i) => writeFileSync(path.join(dir, `snap-${String(i + 1).padStart(2, "0")}-seq${s.seq}.txt`), s.body, "utf8"));
writeFileSync(path.join(OUT, "snaps.json"), JSON.stringify(SNAP.map(({ body, ...rest }) => rest), null, 2));
console.log("wrote", SNAP.length, "files to", dir);
