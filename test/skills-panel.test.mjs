// 技能面板（命令输出形态）的单元测试：只断言结构与关键事实，不锁死排版细节。
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderSkillsPanel, loadMatrix, executeSkillsPanelCommand } from "../lib/skills-panel.js";

function tmpAudit(lines) {
  const dir = mkdtempSync(join(tmpdir(), "lean-router-panel-"));
  const p = join(dir, "audit.jsonl");
  writeFileSync(p, lines.map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
  return p;
}

test("loadMatrix 读到 31 个技能", () => {
  const m = loadMatrix();
  assert.ok(m && Array.isArray(m.skills));
  assert.equal(m.skills.length, 31);
});

test("面板包含四类信息：开关统计 / 技能表 / 本轮 / 从未命中", () => {
  const text = renderSkillsPanel({ auditPath: join(tmpdir(), "does-not-exist.jsonl") });
  assert.match(text, /=== 技能面板/);
  assert.match(text, /技能 31/);
  assert.match(text, /--- 31 技能 ---/);
  assert.match(text, /--- 本轮 ---/);
  assert.match(text, /--- 从未命中/);
});

test("审计缺失时降级而不抛错", () => {
  const text = renderSkillsPanel({ auditPath: join(tmpdir(), "nope-" + Date.now() + ".jsonl") });
  assert.match(text, /未生成/);
});

test("历史统计按技能聚合到表格里", () => {
  const auditPath = tmpAudit([
    {
      seq: 1,
      v: 1,
      kind: "skillgate-round",
      turn: 1,
      band: "react",
      scores: [
        { name: "code-review", score: 3, signals: { category: { scene: "engineering" }, keywords: [] } },
        { name: "tdd", score: 1, signals: { category: { scene: "engineering" }, keywords: [] } },
      ],
      decision: { auto: ["code-review"], hint: [], degradations: [] },
      config: { tokenBudget: 8000, charsPerToken: 4 },
    },
  ]);
  const text = renderSkillsPanel({ auditPath });
  assert.match(text, /1 轮/);
  const row = text.split("\n").find((l) => l.startsWith("code-review"));
  assert.ok(row, "code-review 行应存在");
  assert.match(row, /1/);
});

test("命令入口返回 success", async () => {
  const out = await executeSkillsPanelCommand({ rawInput: "" }, { auditPath: join(tmpdir(), "x-" + Date.now() + ".jsonl") });
  assert.equal(out.kind, "success");
  assert.match(out.text, /技能面板/);
});
