// dsh-lean-router 1.0.8 —— 客户端插件（lib/client.js）的服务获取与时机回归。
// 两次真机事故：
//   1.0.6: 直接读 ctx.register 抛 cannot get property "register" without inject，apply 整体失败。
//   1.0.7: 改成 ctx.get("slots")，但 apply 比 slots 服务注册更早，拿到 undefined 后走 DOM 兜底，
//          而那时 document.body 还没建好 → 静默无按钮、控制台无报错。
// 现在的契约：用 ctx.inject(["slots"], cb) 等服务就绪再注册；2 秒仍未注册才插 DOM 兜底。
import test from "node:test";
import assert from "node:assert/strict";

let registration;
globalThis.window = { __ModuleLoader__: { load(reg) { registration = reg; } } };
await import("../lib/client.js");

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: "Fragment",
  useState: (value) => [value, () => {}],
  useCallback: (fn) => fn,
};

function makePlugin() {
  return registration.factory((id) => {
    if (id === "react") return React;
    throw new Error("unexpected require: " + id);
  });
}

function makeSlots(registered) {
  return {
    inject(name, cb) { cb(); return () => {}; },
    register(spec, component) { registered.push({ spec, component }); return () => {}; },
  };
}

/** 访问 slots / register 属性就会抛错的 ctx，复刻客户端 cordis 的服务保护。 */
function throwingGetters(extra) {
  return Object.assign({
    get register() { throw new Error('cannot get property "register" without inject'); },
    get slots() { throw new Error('cannot get property "slots" without inject'); },
  }, extra);
}

test("用 ctx.inject(['slots'], cb) 等服务就绪后注册到头栏 slot", () => {
  const registered = [];
  const slots = makeSlots(registered);
  let asked = null;
  const ctx = throwingGetters({
    inject(deps, cb) { asked = deps; cb(throwingGetters({ get: (name) => (name === "slots" ? slots : undefined) })); return () => {}; },
    get(name) { return name === "slots" ? undefined : undefined; },
  });
  const dispose = makePlugin().apply(ctx);
  assert.equal(typeof dispose, "function");
  assert.deepEqual(asked, ["slots"]);
  assert.equal(registered.length, 1);
  assert.equal(registered[0].spec.name, "conversation.session.header.actions");
  assert.equal(registered[0].spec.id, "lean-router.skills");
});

test("没有 ctx.inject 时退化为直接取 slots 注册", () => {
  const registered = [];
  const slots = makeSlots(registered);
  const ctx = throwingGetters({ get: (name) => (name === "slots" ? slots : undefined) });
  const dispose = makePlugin().apply(ctx);
  assert.equal(typeof dispose, "function");
  assert.equal(registered.length, 1);
});

test("slots 一直不出现时，2 秒后插入纯 DOM 兜底按钮（不再静默）", async () => {
  const appended = [];
  globalThis.document = {
    body: { appendChild(node) { appended.push(node); } },
    getElementById() { return undefined; },
    createElement(tag) { return { tag, style: {}, addEventListener() {}, remove() {} }; },
  };
  try {
    const ctx = throwingGetters({ inject() { return () => {}; }, get() { return undefined; } });
    const dispose = makePlugin().apply(ctx);
    assert.equal(typeof dispose, "function");
    assert.equal(appended.length, 0, "兜底要等 2 秒，不能立刻插");
    await new Promise((resolve) => setTimeout(resolve, 2200));
    assert.equal(appended.length, 1, "2 秒后必须插兜底按钮");
    assert.equal(appended[0].id, "lean-router-dom-fallback");
  } finally {
    delete globalThis.document;
  }
});
