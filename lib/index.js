// dsh-lean-router - cordis 插件入口
//
// 1.0.5 修：宿主层需要以裸包名 dsh-lean-router 挂一行，否则 dsh-client-modules 扫不到本包
// 的 dsh.client 声明，客户端 bundle 不会加载（顶栏按钮因此不出现）。
//
// 但原来的 inject = ["skills"] 会让宿主层那一行永远停在“等待依赖”——skills 服务由预设里的
// @deepseek-ai/dsh-skill-filesystem 提供，宿主作用域没有它。插件不 apply，扫描就看不到活跃
// 条目。改为可选依赖：宿主层照常 apply（只写自检），预设层照常注册 provider。
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { makeProvider } from "./skill-provider.js";
import { getAuditChannel } from "./skillgate.js";

export const name = "skill-lean-router";
export const inject = { required: [], optional: ["skills"] };

/** 启动自检：把宿主层是否 apply、ctx 上有哪些能力，写进 ~/.dsh/lean-router/boot.log。 */
function probe(line) {
  try {
    const dir = join(homedir(), ".dsh", "lean-router");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "boot.log"), new Date().toISOString() + "  " + line + "\n", "utf8");
  } catch {
    // 自检失败绝不影响插件本身
  }
}

export function apply(ctx, options) {
  const cfg = options ?? {};
  try {
    probe(
      "apply: options=" + JSON.stringify(cfg) +
        " hasSkills=" + Boolean(ctx.skills) +
        " slots=" + typeof ctx.slots +
        " register=" + typeof ctx.register +
        " inject=" + typeof ctx.inject
    );
  } catch {}

  if (cfg.provider === false) return;
  if (!ctx.skills || typeof ctx.skills.registerProvider !== "function") {
    probe("skip provider: ctx.skills 不可用（宿主作用域属正常）");
    return;
  }
  const rank = typeof cfg.rank === "number" ? cfg.rank : 350;
  ctx.skills.registerProvider(() => makeProvider({ rank, audit: getAuditChannel() }));
}
