// dsh-lean-router 票 05 —— 三带配置表与解析纯函数单测（宿主纯 node --test 可跑）
import test from "node:test";
import assert from "node:assert/strict";

import {
  BANDS,
  BAND_IDS,
  DIRECTIVE_BAND_IDS,
  TASK_ECHO_PREFIX,
  classifyTask,
  diligenceReminder,
  isComplexTask,
  parseRouterDirective,
} from "../lib/bands.js";

test("BANDS 三带形状：id/label/personaText/guideText 齐备且工具面宽窄标记符合实测", () => {
  assert.deepEqual([...Object.keys(BANDS)].sort(), [...BAND_IDS].sort());
  for (const id of BAND_IDS) {
    const band = BANDS[id];
    assert.equal(band.id, id);
    assert.equal(typeof band.label, "string");
    assert.ok(band.label.length > 0, id + " label");
    assert.equal(typeof band.personaText, "string");
    assert.ok(band.personaText.length > 20, id + " personaText 非空");
    assert.equal(typeof band.guideText, "string");
    assert.ok(band.guideText.startsWith("Near-field guide"), id + " guideText 固定前缀");
    assert.ok(/Recall/.test(band.personaText), id + " persona 含回顾锚");
    assert.ok(/Converge/.test(band.personaText), id + " persona 含收敛锚");
    assert.ok(/drift/.test(band.personaText), id + " persona 含反跑题锚");
  }
  assert.equal(BANDS.react.toolsWide, true);
  assert.equal(BANDS.spec.toolsWide, false);
  assert.equal(BANDS.weak.toolsWide, false);
});

test("思考句式：spec/react 引导带固定开头句式，weak 不强制，persona 保持原样", () => {
  // spec：先陈述缺口（We need …）再行动。
  assert.ok(BANDS.spec.guideText.includes("We need"), "spec 引导含 We need 句式");
  assert.ok(BANDS.spec.guideText.includes("reasoning"), "spec 引导覆盖内部推理");
  assert.ok(BANDS.spec.guideText.includes("first reply"), "spec 引导覆盖回复第一句");
  assert.ok(!BANDS.spec.guideText.includes("I'm doing"), "spec 不混入 react 句式");
  // react：直接说明正在做的动作（I'm doing …）。
  assert.ok(BANDS.react.guideText.includes("I'm doing"), "react 引导含 I'm doing 句式");
  assert.ok(BANDS.react.guideText.includes("reasoning"), "react 引导覆盖内部推理");
  assert.ok(BANDS.react.guideText.includes("first reply"), "react 引导覆盖回复第一句");
  assert.ok(!BANDS.react.guideText.includes("We need"), "react 不混入 spec 句式");
  // weak：交给模型自判，不加任何强制句式。
  assert.ok(!BANDS.weak.guideText.includes("We need"), "weak 不强制 spec 句式");
  assert.ok(!BANDS.weak.guideText.includes("I'm doing"), "weak 不强制 react 句式");
  // 固定前缀与固定基调不变（GUIDE_TAIL 仍保留）。
  for (const id of BAND_IDS) {
    assert.ok(BANDS[id].guideText.startsWith("Near-field guide"), id + " 引导固定前缀");
    assert.ok(BANDS[id].guideText.includes("Recall what you have already done"), id + " 保留 GUIDE_TAIL");
  }
  // personaText 当前无运行时消费者：保持原样，不新增句式。
  for (const id of BAND_IDS) {
    assert.ok(!BANDS[id].personaText.includes("We need"), id + " persona 不含新句式");
    assert.ok(!BANDS[id].personaText.includes("I'm doing"), id + " persona 不含新句式");
  }
});

test("classifyTask：build -> react，fix -> spec，平票/无匹配/空 -> weak", () => {
  assert.equal(classifyTask("帮我开发一个新的贪吃蛇网页游戏"), "react");
  assert.equal(classifyTask("Create a new CLI tool from scratch"), "react");
  assert.equal(classifyTask("修复登录页 500 报错"), "spec");
  assert.equal(classifyTask("排查登录页为什么崩溃"), "spec");
  assert.equal(classifyTask("看看这个"), "weak");
  assert.equal(classifyTask(""), "weak");
});

test("classifyTask 混合证据：计数占优者赢，平票 weak", () => {
  assert.equal(classifyTask("开发一个新工具并实现脚本生成网页"), "react");
  assert.equal(classifyTask("修一下再开发"), "weak");
});

test("parseRouterDirective：解析 [router] band/task 指令，auto/大小写/无指令均正确", () => {
  assert.deepEqual(parseRouterDirective("[router] band=spec task=修复登录超时"), { band: "spec", task: "修复登录超时" });
  assert.deepEqual(parseRouterDirective("[router] band=REACT"), { band: "react" });
  assert.deepEqual(parseRouterDirective("[router] band=auto"), { band: "auto" });
  assert.deepEqual(parseRouterDirective("[router]band=weak"), { band: "weak" });
  assert.equal(parseRouterDirective("普通消息没有指令"), null);
  assert.equal(parseRouterDirective(null), null);
  assert.equal(parseRouterDirective("[router] band=mixed"), null);
});

test("isComplexTask：长文本或架构词为复杂任务", () => {
  assert.equal(isComplexTask("hello"), false);
  assert.equal(isComplexTask("x".repeat(121)), true);
  assert.equal(isComplexTask("重构整个模块"), true);
  assert.equal(isComplexTask("system architecture"), true);
});

test("diligenceReminder：固定句式含轮次号", () => {
  const r = diligenceReminder(30);
  assert.ok(r.includes("Diligence self-check (turn 30)"));
  assert.ok(r.includes("deliverable"));
  assert.notEqual(diligenceReminder(10), diligenceReminder(20));
});

test("DIRECTIVE_BAND_IDS = 三带 + auto", () => {
  assert.deepEqual([...DIRECTIVE_BAND_IDS].sort(), ["auto", "react", "spec", "weak"]);
  assert.equal(TASK_ECHO_PREFIX, "Task: ");
});
