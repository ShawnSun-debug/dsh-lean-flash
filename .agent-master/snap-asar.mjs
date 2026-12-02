// Search host asar bundle for section markers + print a Task-progress-checkpoint sample.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const asar = process.env.APPDATA + "\\dsh-tauri\\dependencies\\dsh\\deepseek-harness-pkg-windows.asar";
const buf = readFileSync(asar);
for (const needle of ["Task progress checkpoint", "describes your current session", "短期上下文", "记忆库", "Near-field guide"]) {
  const b = Buffer.from(needle, "utf8");
  let i = buf.indexOf(b); const hits = [];
  while (i >= 0 && hits.length < 4) { hits.push(i); i = buf.indexOf(b, i + 1); }
  console.log(`${needle} => ${hits.length ? "FOUND at " + hits.join(",") : "not in asar"}`);
  if (hits.length) {
    const ctx = buf.subarray(Math.max(0, hits[0] - 120), hits[0] + 160).toString("utf8").replace(/[^\x20-\x7E\n]/g, ".");
    console.log("   ctx:", ctx.replace(/\s+/g, " ").slice(0, 260));
  }
}

// sample of the checkpoint paragraph in a snapshot
const dir = path.resolve(".agent-master/snap-out/snaps");
const files = readdirSync(dir).filter((f) => f.endsWith(".txt"));
for (const f of files) {
  const raw = readFileSync(path.join(dir, f), "utf8");
  const idx = raw.indexOf("Task progress checkpoint");
  if (idx >= 0) {
    console.log(`\n--- sample in ${f} ---`);
    console.log(raw.slice(idx, idx + 260).replace(/\n/g, " ⏎ "));
    break;
  }
}
