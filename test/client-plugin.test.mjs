// dsh-lean-router —— 客户端插件（lib/client.js）契约回归。
// 形态演进：浮层 → 右栏标签页（用户 2026-11-25 拍板）。
// 契约来源：真机范例 @modusensus/dsh-mneme + dsh-cost-meter。
//   类型/引导： ctx.get("sidebarRightTabs").register({ id, kind, title, guide })
//   正文/标题： sidebar.right.pane.tab / .title，spec 用 { name, key, inject }
//   打开：     ctx.get("sidebarRight").openTab(kind)
// 踩过的坑：直接读 ctx.register 会抛；apply 早于 slots 就绪时 ctx.get("slots") 为 undefined。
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

/** 访问 register / slots 属性就会抛错的 ctx，复刻客户端 cordis 的服务保护。 */
function throwingGetters(extra) {
  return Object.assign({
    get register() { throw new Error('cannot get property "register" without inject'); },
    get slots() { throw new Error('cannot get property "slots" without inject'); },
  }, extra);
}

/** 组一套假服务：slots / sidebarRightTabs / sidebarRight。 */
function makeServices(options = {}) {
  const registered = [];
  const tabTypes = [];
  const opened = [];
  const slots = {
    inject(name, cb) { cb(); return () => {}; },
    register(spec, component) { registered.push({ spec, component }); return () => {}; },
  };
  const tabs = {
    register(def) { tabTypes.push(def); },
    get() { return options.existingTabType === true ? { id: "lean-router.skills" } : null; },
  };
  const sidebar = { openTab(kind) { opened.push(kind); } };
  const map = { slots, sidebarRightTabs: tabs, sidebarRight: sidebar };
  return { registered, tabTypes, opened, map };
}

function applyWith(services) {
  const ctx = throwingGetters({
    inject(deps, cb) { cb(throwingGetters({ get: (name) => services.map[name] })); return () => {}; },
    get() { return undefined; },
  });
  const dispose = makePlugin().apply(ctx);
  assert.equal(typeof dispose, "function", "apply 必须返回 disposer");
  return services;
}

test("注册右栏 tab 类型，含 id / kind / title / guide", () => {
  const s = applyWith(makeServices());
  assert.equal(s.tabTypes.length, 1);
  assert.equal(s.tabTypes[0].id, "lean-router.skills");
  assert.equal(s.tabTypes[0].kind, "lean-router-skills");
  assert.equal(s.tabTypes[0].title(), "技能");
  assert.ok(Array.isArray(s.tabTypes[0].guide) && s.tabTypes[0].guide.length === 1);
});

test("tab 类型已存在时不重复注册（宿主对重复 id 会抛）", () => {
  const s = applyWith(makeServices({ existingTabType: true }));
  assert.equal(s.tabTypes.length, 0);
});

test("注册三个座位：顶栏入口 / 右栏正文 / 右栏标题，正文用 key 关联类型", () => {
  const s = applyWith(makeServices());
  const names = s.registered.map((r) => r.spec.name);
  assert.deepEqual(names, [
    "conversation.session.header.actions",
    "sidebar.right.pane.tab",
    "sidebar.right.pane.tab.title",
  ]);
  const pane = s.registered.find((r) => r.spec.name === "sidebar.right.pane.tab");
  assert.equal(pane.spec.key, "lean-router.skills");
  const title = s.registered.find((r) => r.spec.name === "sidebar.right.pane.tab.title");
  assert.equal(title.spec.key, "lean-router.skills");
});

test("点顶栏按钮走 sidebarRight.openTab(kind)", () => {
  const s = applyWith(makeServices());
  const header = s.registered.find((r) => r.spec.name === "conversation.session.header.actions");
  const element = header.component(header.spec.inject());
  assert.equal(element.type, "button");
  element.props.onClick();
  assert.deepEqual(s.opened, ["lean-router-skills"]);
});

test("没有 ctx.inject 时退化为直接注册（老宿主兼容）", () => {
  const services = makeServices();
  const ctx = throwingGetters({ get: (name) => services.map[name] });
  const dispose = makePlugin().apply(ctx);
  assert.equal(typeof dispose, "function");
  assert.equal(services.registered.length, 3);
});

test("不再往 document.body 追加任何东西（浮层形态已废弃）", () => {
  const children = [];
  globalThis.document = { body: { appendChild(node) { children.push(node); } }, getElementById() { return undefined; }, createElement() { return { style: {}, addEventListener() {} }; } };
  try {
    applyWith(makeServices());
    assert.equal(children.length, 0);
  } finally {
    delete globalThis.document;
  }
});
