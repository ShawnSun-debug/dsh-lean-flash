// dsh-lean-router 1.0.6 —— 包入口（lib/index.js）的 cordis 契约回归。
// 背景（0.2.3 真机）：inject 写成 { required: [], optional: ["skills"] } 会被 cordis 当成
// 两个叫 required / optional 的服务，宿主层那行永远 PENDING，apply 不跑，客户端 bundle
// 不被扫描，顶栏按钮不出现。cordis 的 inject 只有两种形状：
//   Inject<M> = (keyof M)[] | { [K in keyof M]?: M[K] }   （registry.ts L19）
import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as entry from "../lib/index.js";

/** 把 homedir() 指向临时目录，避免自检日志写进真实用户目录。 */
function withTempHome(fn) {
  const saved = process.env.USERPROFILE;
  process.env.USERPROFILE = join(tmpdir(), "dsh-lean-router-test-home");
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = saved;
  }
}

test("inject 是 cordis 认的形状，不能出现 required/optional 键", () => {
  if (Array.isArray(entry.inject)) return;
  assert.equal(typeof entry.inject, "object", "inject 必须是数组或服务名映射");
  const keys = Object.keys(entry.inject);
  assert.ok(
    !keys.includes("required") && !keys.includes("optional"),
    "inject 被当成服务名映射后出现了 required/optional 键：" + keys.join(","),
  );
});

test("宿主作用域：provider:false 时不碰 skills，apply 返回 undefined", () => {
  withTempHome(() => {
    const ctx = { inject() { throw new Error("provider:false 不该调用 ctx.inject"); } };
    assert.equal(entry.apply(ctx, { provider: false }), undefined);
  });
});

test("预设作用域：用 ctx.inject 等 skills 就绪，而不是把它写进必需依赖", () => {
  withTempHome(() => {
    const calls = [];
    const ctx = { inject(deps, cb) { calls.push({ deps, cb }); } };
    assert.equal(entry.apply(ctx, {}), undefined, "apply 不能把 ctx.inject 的 fiber 当 effect 交回去");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].deps, ["skills"]);
    let registered = null;
    calls[0].cb({ skills: { registerProvider(factory) { registered = factory; } } });
    assert.equal(typeof registered, "function", "skills 就绪后必须注册 provider");
  });
});

test("没有 ctx.inject 时退化为直接注册（老宿主兼容）", () => {
  withTempHome(() => {
    let registered = null;
    entry.apply({ skills: { registerProvider(factory) { registered = factory; } } }, {});
    assert.equal(typeof registered, "function");
  });
});
