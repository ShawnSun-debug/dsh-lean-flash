// dsh-lean-router 1.0.7 —— 客户端插件（lib/client.js）的服务获取回归。
// 背景（0.2.3 真机，控制台原文）：
//   dsh-lean-router: failed: Error: cannot get property "register" without inject
// 客户端 cordis 里 slots / register 都是服务，直接读 ctx.register 会抛错；正确姿势是
// ctx.get("slots")，再 slots.inject(slot, () => slots.register(spec, Component))。
// 旧代码把 typeof ctx.register 写在 try 之外，一抛就整个 apply 失败，连 DOM 兜底都跑不到。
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

/** 一个访问 slots / register 属性就会抛错的 ctx，复刻客户端 cordis 的行为。 */
function makeCtx(slots) {
  return {
    get(name) { return name === "slots" ? slots : undefined; },
    get register() { throw new Error('cannot get property "register" without inject'); },
    get slots() { throw new Error('cannot get property "slots" without inject'); },
  };
}

test("apply 只通过 ctx.get('slots') 取服务，注册到头栏 slot 并返回 disposer", () => {
  const registered = [];
  const slots = {
    inject(name, cb) { cb(); return () => {}; },
    register(spec, component) { registered.push({ spec, component }); return () => {}; },
  };
  const dispose = makePlugin().apply(makeCtx(slots));
  assert.equal(typeof dispose, "function");
  assert.equal(registered.length, 1);
  assert.equal(registered[0].spec.name, "conversation.session.header.actions");
  assert.equal(registered[0].spec.id, "lean-router.skills");
  assert.equal(typeof registered[0].component, "function");
});

test("slots 服务缺失时退回纯 DOM 兜底，而不是抛错", () => {
  const appended = [];
  const fakeDocument = {
    body: { appendChild(node) { appended.push(node); } },
    getElementById() { return undefined; },
    createElement(tag) {
      return { tag, style: {}, addEventListener() {}, remove() {} };
    },
  };
  globalThis.document = fakeDocument;
  try {
    const dispose = makePlugin().apply(makeCtx(undefined));
    assert.equal(typeof dispose, "function");
    assert.equal(appended.length, 1, "兜底按钮必须被插进 body");
    assert.equal(appended[0].tag, "button");
    assert.equal(appended[0].id, "lean-router-dom-fallback");
  } finally {
    delete globalThis.document;
  }
});
