// dsh-lean-router - cordis 插件入口（包根）
//
// 2.0.0：技能子系统（31 技能、每轮门控打分、审计落盘、技能面板 UI 与客户端 bundle）已整体移除，
// 这里不再注册任何东西，只保留一个可被加载的合法插件形状：
//   - inject 必须是服务名数组（cordis 的 Inject 只有数组或「服务名 → 拦截配置」映射两种形状；
//     写成 { required, optional } 会被当成两个服务名，宿主行永远 PENDING）。
//   - apply 必须返回 undefined（返回普通对象会触发 cordis 的 Invalid effect）。
// 真正的功能挂在 lib/router.js（路由 + /band）、lib/lean/*（省 token）、lib/toolface/*（工具遮蔽）。
export const name = "lean-router";
export const inject = [];

export function apply() {}
