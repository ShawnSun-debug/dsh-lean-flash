// dsh-lean-router - 技能面板（宿主侧命令输出形态）
//
// 背景：客户端插件（真面板）在真机上始终加载不了，见 issue #2 的排除链。本模块先把面板的
// 信息价值用命令输出交付：31 技能与开关、本轮命中分与依据、历史命中统计、从未命中清单。
// 客户端一旦修好，这里的数据组装逻辑可直接复用到 UI。
//
// 数据源：
//   - 31 技能与开关 = assets/skills.matrix.json（包内矩阵，唯一事实源）
//   - 本轮命中     = getAuditChannel().entries()（skillgate 内存环形缓冲）
//   - 历史统计     = readAuditEntries(auditPath)（审计 JSONL 回放）
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultAuditPath, readAuditEntries } from "./audit-sink.js";
import { aggregateStats } from "./audit-commands.js";
import { getAuditChannel } from "./skillgate.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const REPLAY_MAX = 2000;

/** 读包内技能矩阵；读不到返回 null（面板降级而不是报错）。 */
export function loadMatrix(root) {
  try {
    return JSON.parse(readFileSync(join(root ?? ROOT, "assets", "skills.matrix.json"), "utf8"));
  } catch {
    return null;
  }
}

function pad(text, width) {
  const s = String(text ?? "");
  // 中文按两列估算，避免表格错位
  let w = 0;
  for (const ch of s) w += /[\u4e00-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
  return s + " ".repeat(Math.max(0, width - w));
}

function countSwitches(skills) {
  let model = 0;
  let user = 0;
  let off = 0;
  for (const s of skills) {
    if (s.model) model += 1;
    if (s.user) user += 1;
    if (!s.model && !s.user) off += 1;
  }
  return { model, user, off, total: skills.length };
}

/** 本轮摘要：最后一条 skillgate-round。 */
function renderCurrentRound(entries) {
  const last = [...entries].reverse().find((e) => e && e.kind === "skillgate-round");
  if (!last) return ["--- 本轮 ---", "（尚无门控记录：gate 未启用，或本轮还没走到门控）"];

  const d = last.decision ?? {};
  const auto = Array.isArray(d.auto) ? d.auto : [];
  const hint = Array.isArray(d.hint) ? d.hint : [];
  const deg = Array.isArray(d.degradations) ? d.degradations : [];
  const budget = last.config?.tokenBudget;
  const est = last.estTokens ?? d.estTokens;

  const lines = [
    "--- 本轮 ---",
    "turn " + String(last.turn ?? "?") +
      " · band " + String(last.band ?? "?") +
      (last.complex ? " · 复杂任务" : "") +
      (budget !== undefined ? " · token " + String(est ?? "?") + "/" + String(budget) : ""),
    "自动入选：" + (auto.length ? auto.join(", ") : "（无）"),
    "近场提示：" + (hint.length ? hint.join(", ") : "（无）"),
  ];
  if (deg.length) {
    lines.push("软降级：" + deg.map((x) => (typeof x === "string" ? x : x?.name ?? "?")).join(", "));
  }

  const top = (Array.isArray(last.scores) ? last.scores : [])
    .filter((s) => typeof s?.score === "number" && s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (top.length) {
    lines.push("得分：" + top.map((s) => s.name + "(" + s.score + ")").join("  "));
  }
  return lines;
}

/** 全量表格：31 技能 × 开关 × 历史命中。 */
function renderSkillTable(skills, statsByName) {
  // 关键词列单独列出：矩阵的 keywords 策略是「先空着，实测后再填」，所以它长期为 0；
  // 真正反映使用情况的是「自动入选 / 近场提示」两列。
  const head =
    pad("技能", 26) + pad("场景", 16) + pad("model", 7) + pad("user", 6) + pad("词", 5) + pad("自动", 6) + "提示";
  const lines = ["--- 31 技能 ---", head, "-".repeat(78)];
  for (const s of skills) {
    const st = statsByName.get(s.name);
    lines.push(
      pad(s.name, 26) +
        pad(s.scenarioZh ?? s.scenario ?? "-", 16) +
        pad(s.model ? "开" : "关", 7) +
        pad(s.user ? "开" : "关", 6) +
        pad(String(st ? st.hits : 0), 5) +
        pad(String(st ? st.auto : 0), 6) +
        String(st ? st.hint : 0)
    );
  }
  return lines;
}

/** 从未命中的技能（历史里一次关键词命中都没有）。 */
function renderNeverHit(skills, statsByName) {
  const never = skills.filter((s) => {
    const st = statsByName.get(s.name);
    return !st || st.hits + st.auto + st.hint === 0;
  });
  if (!never.length) return ["--- 从未命中 ---", "（无：每个技能都至少命中过一次）"];
  return [
    "--- 从未命中（" + never.length + " 个）---",
    never.map((s) => s.name).join(", "),
  ];
}

/**
 * 渲染完整面板文本。
 * options: { root?, auditPath? }
 */
export function renderSkillsPanel(options) {
  const matrix = loadMatrix(options?.root);
  const auditPath = options?.auditPath ?? defaultAuditPathSafe();

  if (!matrix || !Array.isArray(matrix.skills)) {
    return "技能面板：读不到 assets/skills.matrix.json，无法渲染。";
  }
  const skills = matrix.skills;
  const c = countSwitches(skills);

  const replay = readAuditEntries(auditPath, { limit: REPLAY_MAX });
  const history = replay.entries.filter((e) => e && e.kind === "skillgate-round");
  const stats = aggregateStats(history);
  const statsByName = new Map(stats.map((r) => [r.name, r]));

  let live = [];
  try {
    live = getAuditChannel().entries() ?? [];
  } catch {
    live = [];
  }

  const auditState = replay.missing
    ? "未生成（gate 未启用或还没跑过一轮）"
    : history.length + " 轮";

  const lines = [
    "=== 技能面板（lean-router）===",
    "技能 " + c.total + " · model 开 " + c.model + " · user 开 " + c.user + " · 全关 " + c.off,
    "门控：已启用 · 历史审计 " + auditState,
    "审计文件：" + auditPath,
    "",
    ...renderCurrentRound(live),
    "",
    ...renderSkillTable(skills, statsByName),
    "",
    ...renderNeverHit(skills, statsByName),
  ];
  return lines.join("\n");
}

function defaultAuditPathSafe() {
  try {
    return defaultAuditPath();
  } catch {
    return "(未知路径)";
  }
}

/** 命令入口：/panel */
export async function executeSkillsPanelCommand(invocation, context) {
  try {
    return {
      kind: "success",
      text: renderSkillsPanel({
        root: context?.root,
        auditPath: context?.auditPath ?? defaultAuditPathSafe(),
      }),
    };
  } catch (error) {
    return {
      kind: "error",
      text: "技能面板渲染失败：" + (error instanceof Error ? error.message : String(error)),
    };
  }
}
