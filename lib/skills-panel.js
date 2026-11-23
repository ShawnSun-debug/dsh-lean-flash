// dsh-lean-router - 技能面板（宿主侧命令输出形态）
//
// 背景：客户端插件（真面板）在真机上始终加载不了，见 issue #2 的排除链。本模块先把面板的
// 信息价值用命令输出交付；客户端修好后，这里的数据组装逻辑可直接复用到 UI。
//
// 用法：
//   /panel              总览（本轮 + 分组技能表 + 从未命中摘要）
//   /panel skills       完整技能表（含全关）
//   /panel round        本轮门控明细
//   /panel stats        历史命中统计（按活跃度排序）
//   /panel never        从未命中的完整清单
//   /panel all          总览，但不隐藏全关技能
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
const NEVER_PREVIEW = 10;

/** 场景顺序与中文名：分组表的展示顺序。 */
const SCENES = [
  ["engineering", "工程"],
  ["process", "流程"],
  ["research", "研究"],
  ["meta", "元交互"],
];

export const VIEWS = ["summary", "skills", "round", "stats", "never"];

/** 读包内技能矩阵；读不到返回 null（面板降级而不是报错）。 */
export function loadMatrix(root) {
  try {
    return JSON.parse(readFileSync(join(root ?? ROOT, "assets", "skills.matrix.json"), "utf8"));
  } catch {
    return null;
  }
}

/** 显示宽度：中日韩与全角字符算两列。 */
export function displayWidth(text) {
  const s = String(text ?? "");
  let w = 0;
  for (const ch of s) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
  return w;
}

/** 按显示宽度补齐，保证表格在等宽字体下不错位。 */
function pad(text, width) {
  const s = String(text ?? "");
  return s + " ".repeat(Math.max(0, width - displayWidth(s)));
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
function renderCurrentRound(entries, detailed) {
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

  const scored = (Array.isArray(last.scores) ? last.scores : [])
    .filter((s) => typeof s?.score === "number" && s.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length) {
    if (detailed) {
      lines.push("得分构成：");
      for (const s of scored.slice(0, 10)) {
        const sig = s.signals ?? {};
        const cat = sig.category ?? {};
        const kws = Array.isArray(sig.keywords) ? sig.keywords : [];
        lines.push(
          "  " + pad(s.name, 24) +
            "总分 " + String(s.score) +
            " · 类别 " + String(cat.points ?? 0) +
            (cat.scene ? "(" + String(cat.scene) + ")" : "") +
            " · 关键词 " + (kws.length ? kws.join("/") : "无") +
            (cat.complex ? " · 复杂加成" : "")
        );
      }
    } else {
      lines.push("得分：" + scored.slice(0, 5).map((s) => s.name + "(" + s.score + ")").join("  "));
    }
  }
  return lines;
}

/** 单行技能。 */
function skillRow(s, st) {
  return (
    pad(s.name, 30) +
    pad(s.model ? "开" : "关", 7) +
    pad(s.user ? "开" : "关", 6) +
    pad(String(st ? st.hits : 0), 5) +
    pad(String(st ? st.auto : 0), 6) +
    String(st ? st.hint : 0)
  );
}

const TABLE_HEAD =
  pad("技能", 30) + pad("model", 7) + pad("user", 6) + pad("词", 5) + pad("自动", 6) + "提示";
const TABLE_RULE = "-".repeat(displayWidth(TABLE_HEAD));

/** 按场景分组的技能表；hideOff=true 时隐藏 model 与 user 全关的技能。 */
function renderGroupedSkills(skills, statsByName, hideOff) {
  const lines = [];
  let hidden = 0;
  const known = new Set(SCENES.map((s) => s[0]));
  const groups = [...SCENES];
  const extras = [...new Set(skills.map((s) => s.scenario).filter((x) => x && !known.has(x)))];
  for (const e of extras) groups.push([e, e]);

  for (const [scene, label] of groups) {
    const inGroup = skills.filter((s) => (s.scenario ?? "other") === scene);
    if (!inGroup.length) continue;
    const shown = [];
    for (const s of inGroup) {
      if (hideOff && !s.model && !s.user) {
        hidden += 1;
        continue;
      }
      shown.push(s);
    }
    if (!shown.length) continue;
    lines.push("--- " + label + "（" + shown.length + " 个）---");
    lines.push(TABLE_HEAD);
    lines.push(TABLE_RULE);
    for (const s of shown) lines.push(skillRow(s, statsByName.get(s.name)));
    lines.push("");
  }
  if (hidden > 0) {
    lines.push("（另有 " + hidden + " 个 model 与 user 全关的技能已隐藏：/panel skills 查看全部）");
  }
  return lines;
}

/** 历史统计：按活跃度（自动+提示+关键词）排序。 */
function renderStats(stats, rounds) {
  if (!stats.length) return ["--- 历史统计 ---", "（还没有门控记录）"];
  const sorted = [...stats].sort(
    (a, b) => b.hits + b.auto + b.hint - (a.hits + a.auto + a.hint) || a.name.localeCompare(b.name)
  );
  const lines = [
    "--- 历史统计（" + rounds + " 轮）---",
    pad("技能", 30) + pad("轮次", 7) + pad("词", 5) + pad("自动", 6) + pad("提示", 6) + "降级",
    "-".repeat(30 + 7 + 5 + 6 + 6 + 4),
  ];
  for (const r of sorted) {
    lines.push(
      pad(r.name, 30) +
        pad(String(r.rounds), 7) +
        pad(String(r.hits), 5) +
        pad(String(r.auto), 6) +
        pad(String(r.hint), 6) +
        String(r.degraded)
    );
  }
  return lines;
}

/** 从未命中（关键词/自动/提示都为 0）。 */
function neverHit(skills, statsByName) {
  return skills.filter((s) => {
    const st = statsByName.get(s.name);
    return !st || st.hits + st.auto + st.hint === 0;
  });
}

function renderNever(skills, statsByName, full) {
  const never = neverHit(skills, statsByName);
  if (!never.length) return ["--- 从未命中 ---", "（无：每个技能都至少命中过一次）"];
  if (full) {
    const lines = ["--- 从未命中（" + never.length + " 个）---"];
    for (const s of never) lines.push("  " + pad(s.name, 30) + (s.scenarioZh ?? s.scenario ?? ""));
    return lines;
  }
  const preview = never.slice(0, NEVER_PREVIEW).map((s) => s.name).join(", ");
  const more = never.length > NEVER_PREVIEW ? "  …（共 " + never.length + " 个，/panel never 看全部）" : "";
  return ["--- 从未命中（" + never.length + " 个）---", preview + more];
}

/** 解析命令参数：第一个词是视图，出现 all 则不隐藏全关。 */
export function parsePanelArgs(raw) {
  const tokens = String(raw ?? "").trim().split(/\s+/).filter(Boolean);
  let view = "summary";
  let all = false;
  for (const t of tokens) {
    const low = t.toLowerCase();
    if (low === "all") {
      all = true;
      continue;
    }
    if (VIEWS.includes(low)) view = low;
  }
  return { view, all };
}

/**
 * 渲染面板文本。
 * options: { root?, auditPath?, view?, all? }
 */
export function renderSkillsPanel(options) {
  const matrix = loadMatrix(options?.root);
  const auditPath = options?.auditPath ?? defaultAuditPathSafe();
  const view = options?.view ?? "summary";
  const all = options?.all === true;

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

  const auditState = replay.missing ? "未生成（gate 未启用或还没跑过一轮）" : history.length + " 轮";

  const header = [
    "=== 技能面板（lean-router）===",
    "技能 " + c.total + " · model 开 " + c.model + " · user 开 " + c.user + " · 全关 " + c.off,
    "门控：已启用 · 历史审计 " + auditState,
    "审计文件：" + auditPath,
    "",
  ];

  let body;
  if (view === "round") {
    body = renderCurrentRound(live, true);
  } else if (view === "skills") {
    body = renderGroupedSkills(skills, statsByName, false);
  } else if (view === "stats") {
    body = renderStats(stats, history.length);
  } else if (view === "never") {
    body = renderNever(skills, statsByName, true);
  } else {
    body = [
      ...renderCurrentRound(live, false),
      "",
      ...renderGroupedSkills(skills, statsByName, !all),
      ...renderNever(skills, statsByName, false),
    ];
  }

  return [...header, ...body].join("\n").replace(/\n+$/, "");
}

function defaultAuditPathSafe() {
  try {
    return defaultAuditPath();
  } catch {
    return "(未知路径)";
  }
}

/** 命令入口：/panel [summary|skills|round|stats|never] [all] */
export async function executeSkillsPanelCommand(invocation, context) {
  try {
    const { view, all } = parsePanelArgs(invocation?.rawInput ?? "");
    return {
      kind: "success",
      text: renderSkillsPanel({
        root: context?.root,
        auditPath: context?.auditPath ?? defaultAuditPathSafe(),
        view,
        all,
      }),
    };
  } catch (error) {
    return {
      kind: "error",
      text: "技能面板渲染失败：" + (error instanceof Error ? error.message : String(error)),
    };
  }
}
