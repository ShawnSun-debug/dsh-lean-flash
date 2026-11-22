// dsh-lean-router - cordis 插件入口（骨架，票 02）
// 票 04/05/06 将在此追加：executor 遮蔽、路由钩子（inbox/pre-step）、技能评分门控、审计。
import { makeProvider } from "./skill-provider.js";
import { getAuditChannel } from "./skillgate.js";

export const name = "skill-lean-router";
export const inject = ["skills"];

export function apply(ctx, options) {
  const cfg = options ?? {};
  // 1.0.5 修：宿主层需要以裸包名 dsh-lean-router 挂一行，否则 dsh-client-modules
  // 扫不到本包的 dsh.client 声明，客户端 bundle 不会加载（顶栏按钮因此不出现）。
  // 该行用 config.provider=false 只做“被扫描到”，真正的 provider 由预设层的
  // skill-lean-router 行注册一次，避免重复注册。
  if (cfg.provider === false) return;
  const rank = typeof cfg.rank === "number" ? cfg.rank : 350;
  // master 集成（票 07 §9.2）：provider 挂共享审计通道（skillgate 决策流单例）。
  ctx.skills.registerProvider(() => makeProvider({ rank, audit: getAuditChannel() }));
}
