// dsh-lean-router 票 history_budget —— 会话历史体积预算纯函数单测（宿主纯 node --test 可跑）
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_MARKER_TEMPLATE,
  ELIDED_PLACEHOLDER,
  ERROR_LINE_LIMIT,
  HISTORY_BUDGET_CHARS,
  budgetContentBlocks,
  budgetToolOutput,
} from "../lib/lean/history-budget.js";

// ===== 公共样例 =====
// 2000 行 × 约 63 字符 ≈ 126k 字符：远超默认预算 4000，且每行都不同，
// 因此 output-slim 的「相邻重复行折叠」对它无效——这正是 budget 要处理的形状。

/** 一行普通输出（刻意不含任何错误 / 路径关键字）。 */
function plainLine(index) {
  return `row ${String(index).padStart(4, "0")} lorem ipsum dolor sit amet consectetur 0123456789`;
}

/** 2000 行普通输出（约 126k 字符）。 */
const BIG = Array.from({ length: 2000 }, (_, index) => plainLine(index)).join("\n");

/** 省略标记里的被省略字符数。 */
function elidedCount(text) {
  const match = /chars elided by lean history budget/.test(text)
    ? /\.\.\. (\d+) chars elided by lean history budget/.exec(text)
    : null;
  return match === null ? null : Number(match[1]);
}

// 4000 是硬性下界选择：必须低于宿主 tool-result-pruner 的 8192，否则永远不会先于宿主触发
// （实测 12000 阈值下一次都没触发过）。改这个数字前先回读真实会话确认触发次数。
test("预算与标记的默认值：4000 字符、marker 带 {elided} 占位符", () => {
  assert.equal(HISTORY_BUDGET_CHARS, 4000);
  assert.ok(DEFAULT_MARKER_TEMPLATE.includes(ELIDED_PLACEHOLDER), "默认模板留了占位符");
  assert.ok(/offset\/limit/.test(DEFAULT_MARKER_TEMPLATE), "marker 提示恢复方式");
});

test("预算内的短文本原样返回，且是同一引用", () => {
  const short = "short tool output";
  assert.equal(budgetToolOutput(short), short);
  assert.equal(budgetToolOutput(short, { budgetChars: 12 }), short, "恰好等于预算也不截断");
  // 恰好等于默认预算也原样返回。
  const exact = "x".repeat(HISTORY_BUDGET_CHARS);
  assert.equal(budgetToolOutput(exact), exact);
});

test("超预算被截断：结果更短、不超过预算、带 marker 与被省略字符数", () => {
  const budgeted = budgetToolOutput(BIG);
  assert.ok(BIG.length > HISTORY_BUDGET_CHARS, "样例确实超预算");
  assert.ok(budgeted.length < BIG.length, "结果严格短于原文");
  assert.ok(budgeted.length <= HISTORY_BUDGET_CHARS, "结果落进预算");

  const elided = elidedCount(budgeted);
  assert.ok(elided !== null, "marker 存在");
  assert.ok(elided > 0 && elided < BIG.length, "省略字符数是正数且小于总长");
  assert.ok(elided >= BIG.length - HISTORY_BUDGET_CHARS, "省略的字符数覆盖了超出预算的部分");
  assert.ok(budgeted.includes("re-read the omitted range (offset/limit)"), "marker 提示恢复方式");
});

test("头部与尾部内容原样保留，被省略的只有中段", () => {
  const budgeted = budgetToolOutput(BIG);
  assert.ok(budgeted.startsWith(plainLine(0)), "第一行保留");
  assert.ok(budgeted.startsWith(BIG.slice(0, 1000)), "头部前 1000 字符原样保留");
  assert.ok(budgeted.endsWith(BIG.slice(-400)), "尾部最后 400 字符原样保留");
  assert.ok(budgeted.endsWith(plainLine(1999)), "最后一行保留");
  // 中段确实被砍掉：样例里段中某一行不应出现。
  assert.ok(!budgeted.includes(plainLine(1000)), "中段行被省略");
});

test("中段里的错误行被带回，非错误行被丢弃", () => {
  const head = Array.from({ length: 200 }, (_, index) => `head line ${index} plain without keywords`);
  const middle = [
    "ERROR: connection refused at hop 7 [boom-token-42]",
    "Traceback (most recent call last): KeyError boom-token-43",
    "filler middle line that must disappear [vanish-token-99]",
    ...Array.from({ length: 200 }, (_, index) => `middle filler line ${index} plain without keywords`),
  ];
  const tail = "TAILMARK last line must survive intact";
  const text = [...head, ...middle, tail].join("\n");

  assert.ok(text.length > HISTORY_BUDGET_CHARS, "样例确实超预算");
  const budgeted = budgetToolOutput(text);
  assert.ok(budgeted.length <= HISTORY_BUDGET_CHARS);
  assert.ok(budgeted.includes("boom-token-42"), "英文错误行被带回");
  assert.ok(budgeted.includes("boom-token-43"), "traceback 行被带回");
  assert.ok(!budgeted.includes("vanish-token-99"), "中间的非错误行被丢弃");
  assert.ok(budgeted.includes(tail), "尾部完整保留");
  // 错误行必须出现在 marker 之后（属于「附在标记后」的补充信息）。
  assert.ok(budgeted.indexOf("boom-token-42") > budgeted.indexOf("chars elided"), "带回的错误行在 marker 之后");
});

test("错误行带回有条数上限：最多 20 行", () => {
  // 样例要足够大：错误行必须全部落在被丢弃的中段，才能测到「带回」的条数上限。
  // 若文本只比预算略长，部分错误行会落在保留下来的尾部——那是「保留」不是「带回」。
  const head = Array.from({ length: 400 }, (_, index) => `head line ${index} plain without keywords`);
  const errors = Array.from({ length: 30 }, (_, index) => `ERROR: sampled failure number ${index}`);
  const text = [...head, ...errors, ...Array.from({ length: 400 }, (_, index) => `tail filler ${index} plain`)].join("\n");

  const budgeted = budgetToolOutput(text);
  const kept = budgeted.match(/ERROR: sampled failure number \d+/g) ?? [];
  assert.ok(kept.length > 0, "至少带回了错误行");
  assert.ok(kept.length <= ERROR_LINE_LIMIT, "带回错误行不超过上限，实际 " + kept.length);
});

test("超预算的合法 JSON 原样返回，不截断（GT-18 可解析）", () => {
  const payload = {
    rows: Array.from({ length: 600 }, (_, index) => ({ id: index, text: plainLine(index) })),
  };
  const json = JSON.stringify(payload);
  assert.ok(json.length > HISTORY_BUDGET_CHARS, "样例确实超预算");
  assert.equal(budgetToolOutput(json), json, "同一引用原样返回");
  assert.doesNotThrow(() => JSON.parse(budgetToolOutput(json)), "仍然可解析");

  const arrayJson = JSON.stringify(Array.from({ length: 600 }, (_, index) => plainLine(index)));
  assert.ok(arrayJson.length > HISTORY_BUDGET_CHARS);
  assert.equal(budgetToolOutput(arrayJson), arrayJson, "JSON 数组同样不截断");
});

test("幂等：对已截断结果再调用不再变化、也不再新增 marker", () => {
  const once = budgetToolOutput(BIG);
  const twice = budgetToolOutput(once);
  assert.equal(twice, once, "第二次调用返回同一引用");
  assert.equal(twice, budgetToolOutput(twice), "第三次同样稳定");
  assert.equal((once.match(/chars elided by lean history budget/g) ?? []).length, 1, "只有一个 marker");
});

test("非字符串与空串原样返回", () => {
  assert.equal(budgetToolOutput(undefined), undefined);
  assert.equal(budgetToolOutput(null), null);
  assert.equal(budgetToolOutput(42), 42);
  assert.equal(budgetToolOutput(""), "");
});

test("预算与标记模板可被 options 覆盖", () => {
  const short = "y".repeat(300) + "TAIL-MARKER";
  const custom = "z".repeat(300) + "TAIL-MARKER";
  const budgeted = budgetToolOutput(custom, { budgetChars: 100, markerTemplate: "<< {elided} chars elided >>" });
  assert.ok(budgeted.length < custom.length);
  assert.ok(budgeted.includes("chars elided >>"), "自定义模板生效");
  assert.ok(!budgeted.includes("lean history budget"), "默认文案不再出现");
  assert.ok(budgeted.endsWith("TAIL-MARKER"), "尾部仍保留");
  // 没留占位符的模板：自动补一段计数，保证 marker 永远带得出字数。
  const noPlaceholder = budgetToolOutput(custom, { budgetChars: 100, markerTemplate: "<elided>" });
  assert.ok(/<elided> \(\d+ chars elided\)/.test(noPlaceholder), "缺占位符时补计数");
  // 未超预算的短文本在自定义预算下同样原样返回。
  assert.equal(budgetToolOutput(short, { budgetChars: 10_000 }), short);
});

// ===== budgetContentBlocks =====

test("budgetContentBlocks 对非数组原样返回", () => {
  assert.equal(budgetContentBlocks(undefined), undefined);
  assert.equal(budgetContentBlocks(null), null);
  assert.equal(budgetContentBlocks("text"), "text");
});

test("budgetContentBlocks 只改 text 块；非 text 块与无变化时返回原引用", () => {
  const untouched = [{ type: "image", source: { data: "x" } }, { type: "text", text: "short" }];
  assert.equal(budgetContentBlocks(untouched), untouched, "无变化返回原数组引用");

  const blocks = [
    { type: "text", text: BIG, name: "pwsh" },
    { type: "text", text: "tail" },
    { type: "image", source: { data: "zzz" } },
  ];
  const budgeted = budgetContentBlocks(blocks);
  assert.notEqual(budgeted, blocks, "有变化时返回新数组");
  assert.ok(budgeted[0].text.length < blocks[0].text.length);
  assert.equal(budgeted[0].name, "pwsh", "同一 block 的其他字段保留");
  assert.equal(budgeted[1], blocks[1], "未变化的块保持原引用");
  assert.equal(budgeted[2], blocks[2], "非 text 块保持原引用");
});

// ===== 与 executor 的串联（先 slim 再 budget，只改 content 不改 value）=====

test("executor 串联：slim 之后仍超长的结果继续走 budget，value 保持原引用", async () => {
  const { SLIM_FINALIZER_MARK, wrapFinalizeContent } = await import("../lib/toolface/executor.js");

  // 每行都不同的超长文本：slim 折不动，只能靠 budget 压。
  const value = { settled: true };
  const definition = {
    finalizeContent() {
      return [{ type: "text", text: BIG }];
    },
  };
  const wrapped = wrapFinalizeContent(definition);
  assert.equal(wrapped, definition, "就地包装，返回同一定义");
  const first = definition.finalizeContent({ callId: "c1" }, { value, content: [] });
  assert.ok(first[0].text.includes("chars elided by lean history budget"), "budget 那一步接上了");
  assert.ok(first[0].text.length < BIG.length, "结果确实变短");
  assert.equal(definition[SLIM_FINALIZER_MARK], true, "保留既有的幂等标记");

  // 重复包装不叠加（否则标记会嵌套、内容被压两遍）。
  const fnOnce = definition.finalizeContent;
  wrapFinalizeContent(definition);
  assert.equal(definition.finalizeContent, fnOnce, "第二次包装是 no-op");

  // 没有自身 finalizeContent 且 result.content 未变化时，仍原样返回 undefined。
  const plain = { finalizeContent: undefined };
  wrapFinalizeContent(plain);
  assert.equal(plain.finalizeContent({ callId: "c2" }, { value }), undefined, "无变化时透传 undefined");

  // frozen 定义：包装失败也不能让定义坏掉。
  const frozen = Object.freeze({ name: "frozen" });
  assert.equal(wrapFinalizeContent(frozen), frozen, "frozen 定义原样返回");
});
