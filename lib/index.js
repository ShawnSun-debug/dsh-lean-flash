// dsh-lean-router - cordis 插件入口
//
// 1.0.5 修：宿主层需要以裸包名 dsh-lean-router 挂一行，否则 dsh-client-modules 扫不到本包
// 的 dsh.client 声明，客户端 bundle 不会加载（顶栏按钮因此不出现）。
//
// 但 inject = ["skills"] 会让宿主层那一行永远停在“等待依赖”——skills 服务由预设里的
// @deepseek-ai/dsh-skill-filesystem 提供，宿主作用域没有它。插件不 apply，扫描就看不到活跃
// 条目。
//
// 1.0.6 修：cordis 的 inject 只有两种形状——服务名数组，或「服务名 → 拦截配置」映射
// （registry.ts: Inject<M> = (keyof M)[] | { [K in keyof M]?: M[K] }）。写成
// { required: [], optional: ["skills"] } 会被当成两个叫 required / optional 的服务，
// 宿主层那行永远 PENDING（0.2.3 实机诊断：pending (waiting for services: required, optional)）。
// 改为「无必需依赖」+ apply 内 ctx.inject(["skills"], …)：宿主层立刻激活（客户端 bundle 才会
// 被 dsh-client-modules 扫到），预设层等 skills 就绪后再注册 provider。
import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { makeProvider } from "./skill-provider.js";
import { getAuditChannel } from "./skillgate.js";

export const name = "skill-lean-router";
export const inject = [];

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
  const register = (scope) => {
    if (!scope.skills || typeof scope.skills.registerProvider !== "function") {
      probe("skip provider: ctx.skills 不可用（宿主作用域属正常）");
      return;
    }
    const rank = typeof cfg.rank === "number" ? cfg.rank : 350;
    scope.skills.registerProvider(() => makeProvider({ rank, audit: getAuditChannel() }));
  };
  // ctx.inject(deps, cb)：服务可用后运行 cb，服务变化时自动重跑（cordis 官方语义）。
  // 返回值是子 fiber，apply 必须继续返回 undefined，别把 fiber 当 effect 交回去。
  if (typeof ctx.inject === "function") {
    ctx.inject(["skills"], register);
  } else {
    register(ctx);
  }
}
