// dsh-lean-router —— 客户端插件（lib/client.js）的服务获取、时机与渲染回归。
// 真机事故链：
//   1.0.6: 直接读 ctx.register 抛 cannot get property "register" without inject，apply 整体失败。
//   1.0.7: 改成 ctx.get("slots")，但 apply 早于 slots 服务注册，拿到 undefined 后兜底又因
//          document.body 未建立而静默返回 → 无按钮、无报错。
//   1.0.8: 用 ctx.inject(["slots"], cb) 等服务就绪，按钮出现。
//   1.0.9: 面板原先渲染在顶栏 slot 内，position:fixed 被祖先 transform/overflow 裁成一条黑条，
//          改为挂到 document.body 的纯 DOM 浮层。
import test from "node:test";
import assert from "node:assert/strict";

let registration;
globalThis.window = { __ModuleLoader__: { load(reg) { registration = reg; } } };
await import("../lib/client.js");

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: "Fragment",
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

/** 够用的假 DOM：支持 createElement / appendChild / remove / addEventListener。 */
function makeFakeDocument() {
  const body = { tag: "body", children: [], appendChild(node) { this.children.push(node); node.parent = this; } };
  const doc = {
    body,
    getElementById() { return undefined; },
    createElement(tag) {
      return {
        tag, style: {}, children: [], parent: null,
        addEventListener(type, fn) { this[type] = fn; },
        appendChild(node) { this.children.push(node); node.parent = this; },
        remove() { if (this.parent) { this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; } },
      };
    },
  };
  return doc;
}

test("用 ctx.inject(['slots'], cb) 等服务就绪后注册到头栏 slot", () => {
  const registered = [];
  const slots = makeSlots(registered);
  let asked = null;
  const ctx = throwingGetters({
    inject(deps, cb) { asked = deps; cb(throwingGetters({ get: (name) => (name === "slots" ? slots : undefined) })); return () => {}; },
    get() { return undefined; },
  });
  const dispose = makePlugin().apply(ctx);
  assert.equal(typeof dispose, "function");
  assert.deepEqual(asked, ["slots"]);
  assert.equal(registered.length, 1);
  assert.equal(registered[0].spec.name, "conversation.session.header.actions");
  assert.equal(registered[0].spec.id, "lean-router.skills");
  assert.equal(typeof registered[0].spec.inject, "function", "spec 需要 inject props 工厂");
});

test("没有 ctx.inject 时退化为直接取 slots 注册", () => {
  const registered = [];
  const slots = makeSlots(registered);
  const ctx = throwingGetters({ get: (name) => (name === "slots" ? slots : undefined) });
  const dispose = makePlugin().apply(ctx);
  assert.equal(typeof dispose, "function");
  assert.equal(registered.length, 1);
});

test("点按钮把面板挂到 body（不在 slot 内渲染），再点一次移除", () => {
  const registered = [];
  const slots = makeSlots(registered);
  const ctx = throwingGetters({
    inject(deps, cb) { cb(throwingGetters({ get: (name) => (name === "slots" ? slots : undefined) })); return () => {}; },
    get() { return undefined; },
  });
  makePlugin().apply(ctx);
  globalThis.document = makeFakeDocument();
  try {
    const Button = registered[0].component;
    const element = Button({});
    assert.equal(element.type, "button");
    element.props.onClick();
    assert.equal(document.body.children.length, 1, "面板必须挂到 body");
    assert.equal(document.body.children[0].id, "lean-router-panel");
    element.props.onClick();
    assert.equal(document.body.children.length, 0, "再点一次必须移除");
  } finally {
    delete globalThis.document;
  }
});

test("slots 一直不出现时，2 秒后插入纯 DOM 兜底按钮（不再静默）", async () => {
  globalThis.document = makeFakeDocument();
  try {
    const ctx = throwingGetters({ inject() { return () => {}; }, get() { return undefined; } });
    const dispose = makePlugin().apply(ctx);
    assert.equal(typeof dispose, "function");
    assert.equal(document.body.children.length, 0, "兜底要等 2 秒，不能立刻插");
    await new Promise((resolve) => setTimeout(resolve, 2200));
    assert.equal(document.body.children.length, 1, "2 秒后必须插兜底按钮");
    assert.equal(document.body.children[0].id, "lean-router-dom-fallback");
  } finally {
    delete globalThis.document;
  }
});
