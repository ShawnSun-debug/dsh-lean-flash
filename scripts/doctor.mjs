// dsh-lean-router - 体检（2.0.0：技能子系统下线后只剩结构自检）
import { readFile, access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

export async function doctor() {
  const lines = []; let fail = 0;
  const ok = (name, cond, extra) => { lines.push((cond ? "[PASS] " : "[FAIL] ") + name + (extra ? " | " + extra : "")); if (!cond) fail++; };
  const exists = async (rel) => { try { await access(join(ROOT, rel)); return true; } catch { return false; } };

  const pkg = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8"));
  ok("package.name", pkg.name === "dsh-lean-router", pkg.name);
  ok("package.engines.dsh", typeof (pkg.engines ?? {}).dsh === "string" && pkg.engines.dsh.includes("0.2.1-rc.5"), pkg.engines?.dsh);

  const patch = await readFile(join(ROOT, "cordis.patch.yml"), "utf8").catch(() => null);
  ok("cordis.patch.yml 存在", !!patch);
  ok("patch 含预设行", !!patch && patch.includes("preset-lean-router"));
  ok("patch 含路由行", !!patch && patch.includes("lean-router-router"));
  // 2.0.0 移除的子系统不得回流：技能 provider 行与客户端宿主行都已下线。
  ok("patch 无技能 provider 行", !!patch && !patch.includes("skill-lean-router"));
  ok("patch 无客户端宿主行", !!patch && !patch.includes("lean-router-client-host"));

  ok("lib/router.js 存在", await exists("lib/router.js"));
  ok("lib/lean/index.js 存在", await exists("lib/lean/index.js"));
  ok("lib/toolface/index.js 存在", await exists("lib/toolface/index.js"));
  ok("客户端 bundle 已移除", !(await exists("lib/client.js")));

  console.log(lines.join("\n"));
  return fail === 0;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) process.exit((await doctor()) ? 0 : 1);
