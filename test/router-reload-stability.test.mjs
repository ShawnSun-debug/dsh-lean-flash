// dsh-lean-router —— 逐轮稳定性（消除重复注入）专项回归
// 断言面：
//   1. 插件重载（模块级状态清空）后，同一会话同一轮渲染出的 guide 文本与重载前逐字相同；
//   2. 只剩会话历史时，band 由"首条真实用户消息"确定性重建，与正常捕获结果逐字相同；
//   3. born（缺少任何状态）返回固定非空兜底文本，绝不空串；
//   4. /band 的 manual 覆盖跨重载不丢；
//   5. 勤勉段与轮次号无关（第 10 轮与第 20 轮带文本一致）。
import test from "node:test";
import assert from "node:assert/strict";

import { BANDS, DILIGENCE_REMINDER_TEXT, FALLBACK_GUIDE_TEXT, GUIDE_CONTEXT_NAME, apply } from "../lib/router.js";

const userMessage = (text) => ({ source: { kind: "user" }, content: [{ type: "text", text }] });

/** 历史条目取宿主 durable event 形状：{ data: { message }, turn }。 */
const userEvent = (text, turn) => ({ data: { message: userMessage(text) }, turn });

/** 会话形状：历史走宿主 durable surface `deriveMessages()`（见 docs/路由-设计说明.md §3）。 */
function sessionWith(events) {
  const session = { messages: events };
  session.deriveMessages = () => session.messages;
  return session;
}

/** 最小假 ctx（与 router.test.mjs 同形）。 */
function makeCtx() {
  const handlers = new Map();
  const contexts = new Map();
  const commands = new Map();
  const ctx = {
    on(type, handler) {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(handler);
      return () => {};
    },
    systemPrompt: {
      context(def) {
        contexts.set(def.name, def);
        return () => {};
      },
    },
    commands: {
      register(def) {
        commands.set(def.name, def);
        return () => {};
      },
    },
  };
  return { ctx, handlers, contexts, commands };
}

/**
 * 启动一个"插件实例"。每次调用都执行一次全新的 apply —— apply 内部的 states WeakMap
 * 也是全新的，这就是插件重载的真实形状（模块闭包丢弃、宿主对象保留）。
 */
async function boot(options = {}) {
  const { ctx, handlers, contexts, commands } = makeCtx();
  assert.equal(apply(ctx, options), undefined, 'apply must not return a plain object (cordis "Invalid effect")');
  const guide = contexts.get(GUIDE_CONTEXT_NAME);
  assert.ok(guide, "必须注册近场引导 context");
  return {
    text: guide.text,
    async claim(agent, message, turn) {
      for (const handler of handlers.get("agent/inbox/claimed") ?? []) await handler({ agent, message, turn });
    },
    command(name) {
      return commands.get(name);
    },
  };
}

test("插件重载：同一会话同一轮 guide 文本逐字相同（不对当前消息重新分类）", async () => {
  const agent = { session: sessionWith([userEvent("开发新工具", 10)]) };
  const before = await boot({});
  await before.claim(agent, userMessage("开发新工具"), 10);
  const textBefore = before.text({ agent });
  assert.ok(textBefore.startsWith(BANDS.react.guideText), "首轮 build 证据 -> react");
  assert.ok(textBefore.includes(DILIGENCE_REMINDER_TEXT), "第 10 轮应有勤勉段");

  // 重载：全新 apply => 全新模块级状态；agent / session 原样保留。
  const after = await boot({});
  assert.equal(after.text({ agent }), textBefore, "重载后必须逐字相同（旧实现此处翻成空串）");
  assert.equal(after.text({ agent }), textBefore, "重复渲染仍相同（缓存友好、零写入）");
});

test("只剩会话历史：band 由首条真实用户消息确定性重建，与捕获结果逐字相同", async () => {
  const events = [userEvent("修复报错", 7)];
  const cold = { session: sessionWith(events) }; // 无进程内状态、无持久卷，只有历史
  const warm = { session: sessionWith(events) }; // 正常捕获过

  const coldInstance = await boot({});
  const coldText = coldInstance.text({ agent: cold });
  assert.equal(coldText, BANDS.spec.guideText, "反过来证明不是靠兜底文本蒙对");

  const warmInstance = await boot({});
  await warmInstance.claim(warm, userMessage("修复报错"), 7);
  assert.equal(coldText, warmInstance.text({ agent: warm }), "历史推导必须与捕获结果一致");
});

test("历史里的 [router] 指令决定 manual 带（最后一条生效，不依赖进程内状态）", async () => {
  const events = [userEvent("开发新工具", 1), userEvent("[router] band=spec", 2)];
  const text = (await boot({})).text({ agent: { session: sessionWith(events) } });
  assert.equal(text, BANDS.spec.guideText, "指令覆盖自动分类，且不残留 Task 回显");
});

test("manual 覆盖跨重载不丢：/band 改档后重载仍是同一带、同一文本", async () => {
  const agent = { session: sessionWith([userEvent("开发新工具", 2)]) };
  const before = await boot({});
  await before.claim(agent, userMessage("开发新工具"), 2);
  assert.ok(before.text({ agent }).startsWith(BANDS.react.guideText), "自动分类先判 react");

  const band = before.command("band");
  assert.equal(band.handler({ agent, rawInput: "spec task=修接口" }).kind, "success");
  const textBefore = before.text({ agent });
  assert.ok(textBefore.startsWith(BANDS.spec.guideText), "manual 覆盖生效");
  assert.ok(textBefore.includes("Task: 修接口"));

  const after = await boot({});
  assert.equal(after.text({ agent }), textBefore, "重载后退回自动分类即失败");
});

test("勤勉段与轮次号无关：第 10 轮与第 20 轮的同带文本逐字相同", async () => {
  const t10 = (await boot({})).text({ agent: { session: sessionWith([userEvent("开发新工具", 10)]) } });
  const t20 = (await boot({})).text({ agent: { session: sessionWith([userEvent("开发新工具", 20)]) } });
  assert.ok(t10.includes(DILIGENCE_REMINDER_TEXT));
  assert.ok(t20.includes(DILIGENCE_REMINDER_TEXT));
  assert.equal(t10, t20, "轮次号不入文，勤勉轮文本必须一致");
});

test("born 在缺少状态时返回非空固定文本，且重载前后逐字相同", async () => {
  const cases = [
    {}, // 无 agent
    { agent: {} }, // 有 agent 但无 session
    { agent: { session: {} } }, // 空 session、空历史
    // 历史里只有非用户消息：仍取不到 band
    { agent: { session: sessionWith([{ data: { message: { source: { kind: "tool" }, content: [{ type: "text", text: "x" }] } }, turn: 3 }]) } },
  ];
  for (const assembly of cases) {
    const first = (await boot({})).text(assembly);
    assert.equal(first, FALLBACK_GUIDE_TEXT, "缺状态 -> 固定兜底文本");
    assert.ok(first.length > 0, "绝不返回空串");
    const reloaded = (await boot({})).text(assembly);
    assert.equal(reloaded, first, "兜底文本也必须跨重载逐字相同");
  }
});
