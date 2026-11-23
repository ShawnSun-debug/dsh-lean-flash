// 技能面板（命令输出形态）的单元测试：断言结构与关键事实，不锁死排版细节。
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  renderSkillsPanel,
  loadMatrix,
  parsePanelArgs,
  executeSkillsPanelCommand,
  displayWidth,
} from "../lib/skills-panel.js";

function tmpAudit(lines) {
  const dir = mkdtempSync(join(tmpdir(), "lean-router-panel-"));
  const p = join(dir, "audit.jsonl");
  writeFileSync(p, lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
  return p;
}

const MISSING = () => join(tmpdir(), "missing-" + Date.now() + "-" + Math.random() + ".jsonl");

function roundEntry(over) {
  return {
    seq: 1,
    v: 1,
    kind: "skillgate-round",
    turn: 1,
    band: "react",
    scores: [
      { name: "code-review", score: 3, signals: { category: { scene: "engineering", points: 2 }, keywords: [] } },
      { name: "tdd", score: 1, signals: { category: { scene: "engineering", points: 1 }, keywords: [] } },
    ],
    decision: { auto: ["code-review"], hint: [], degradations: [] },
    config: { tokenBudget: 8000, charsPerToken: 4 },
    ...over,
  };
}

test("loadMatrix 读到 31 个技能", () => {
  const m = loadMatrix();
  assert.ok(m && Array.isArray(m.skills));
  assert.equal(m.skills.length, 31);
});

test("总览包含四类信息", () => {
  const text = renderSkillsPanel({ auditPath: MISSING() });
  assert.match(text, /=== 技能面板/);
  assert.match(text, /技能 31/);
  assert.match(text, /--- 本轮 ---/);
  assert.match(text, /--- 工程（/);
  assert.match(text, /--- 从未命中/);
});

test("按场景分组：工程与流程两组都在", () => {
  const text = renderSkillsPanel({ auditPath: MISSING(), view: "skills" });
  assert.match(text, /--- 工程（/);
  assert.match(text, /--- 流程（/);
  assert.match(text, /--- 元交互（/);
});

test("技能名列不被最长名字撑破（表头与分隔线对齐）", () => {
  const text = renderSkillsPanel({ auditPath: MISSING(), view: "skills" });
  const lines = text.split("\n");
  const i = lines.findIndex((l) => l.includes("自动") && l.includes("提示") && l.startsWith("技能"));
  assert.ok(i >= 0, "应有表头行");
  const rule = lines[i + 1];
  assert.equal(displayWidth(lines[i]), displayWidth(rule), "表头与分隔线显示宽度应一致");
  const row = lines.find((l) => l.startsWith("improve-codebase-architecture"));
  assert.ok(row, "最长技能名应有行");
  assert.ok(
    displayWidth(row) <= displayWidth(rule),
    "最长技能名那一行不应超出分隔线（名字列宽度够用）"
  );
  assert.ok(displayWidth(row) >= displayWidth(rule) - 4, "该行也不应明显短于分隔线");
});

test("审计缺失时降级而不抛错", () => {
  const text = renderSkillsPanel({ auditPath: MISSING() });
  assert.match(text, /未生成/);
});

test("历史统计按技能聚合", () => {
  const text = renderSkillsPanel({ auditPath: tmpAudit([roundEntry({})]) });
  assert.match(text, /1 轮/);
  const row = text.split("\n").find((l) => l.startsWith("code-review"));
  assert.ok(row);
});

test("stats 视图含轮次/自动/提示列", () => {
  const text = renderSkillsPanel({ auditPath: tmpAudit([roundEntry({})]), view: "stats" });
  assert.match(text, /--- 历史统计（1 轮）---/);
  assert.match(text, /轮次/);
});

test("round 视图给得分构成", () => {
  const text = renderSkillsPanel({ auditPath: MISSING(), view: "round" });
  assert.match(text, /尚无门控记录/);
});

test("parsePanelArgs 解析视图与 all", () => {
  assert.deepEqual(parsePanelArgs(""), { view: "summary", all: false });
  assert.deepEqual(parsePanelArgs("skills"), { view: "skills", all: false });
  assert.deepEqual(parsePanelArgs("all"), { view: "summary", all: true });
  assert.deepEqual(parsePanelArgs("  stats  ALL "), { view: "stats", all: true });
  assert.deepEqual(parsePanelArgs("bogus"), { view: "summary", all: false });
});

test("命令入口返回 success", async () => {
  const out = await executeSkillsPanelCommand({ rawInput: "" }, { auditPath: MISSING() });
  assert.equal(out.kind, "success");
  assert.match(out.text, /技能面板/);
});