// dsh-lean-router 2.0.0 —— 包入口（lib/index.js）的 cordis 契约回归。
// 2.0.0 起技能子系统下线，入口只剩一个合法插件形状；保留本测试是因为历史上两次真机事故都出在这里：
//   1.0.6: inject 写成 { required: [], optional: [...] } → 被当成两个服务名，宿主行永远 PENDING。
//   1.0.2: apply 返回普通对象 → cordis 抛 Invalid effect，整条 preset 不注册。
import test from "node:test";
import assert from "node:assert/strict";

import * as entry from "../lib/index.js";

test("包可被导入，且有 name / inject / apply", () => {
  assert.equal(typeof entry.name, "string");
  assert.ok(Array.isArray(entry.inject), "inject 必须是服务名数组或服务名映射，不能是 { required, optional }");
  assert.equal(typeof entry.apply, "function");
});

test("inject 里不出现 required / optional 这类伪服务名", () => {
  const keys = Array.isArray(entry.inject) ? entry.inject : Object.keys(entry.inject);
  assert.ok(!keys.includes("required") && !keys.includes("optional"), "inject 键：" + keys.join(","));
});

test("apply 返回 undefined，且不读任何服务属性（cordis 会因未 inject 直接抛）", () => {
  const ctx = new Proxy({}, {
    get(_t, key) { throw new Error("apply 不该读 ctx." + String(key)); },
  });
  assert.equal(entry.apply(ctx, {}), undefined);
});
