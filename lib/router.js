// dsh-lean-router - 思考链路由层（票 05）
//
// 职责（思想移植自上游 routing-suite 实测结论，不搬其代码）：
// 1. 首轮捕获：agent/inbox/claimed 只认 source.kind === 'user' 的真实用户消息，
//    解析显式 [router] band=… task=… 指令，或按关键词自动分类到 spec/react/weak 三带。
// 2. 近场引导：ctx.systemPrompt.context() 注册动态 context —— 同一带内文本恒定
//    （宿主 deepEqualJson 相等即零写入 = 不改写历史、不加 API 轮次、缓存友好）；
//    改档/勤勉轮才追加一条新 reminder（宿主 supersession 管理，append-only）。
//    不走 agent/pre-step append：非 runtime-context 消息会被宿主 durable 写历史，
//    每步累积，违反缓存友好约束（证据见 docs/路由-设计说明.md 接缝表）。
// 3. 勤勉自检：每 diligenceEvery 轮在引导文本尾部追加一段固定勤勉提醒（正文恒定、
//    不含轮次号——轮次号会让文本轮到就变、且重载后无法逐字复现，见 lib/bands.js）。
// 4. 命令：/band 显式改档（人在回路），走 ctx.commands.register 宿主命令缝。
//
// 2.0.0：技能子系统（31 技能、每轮门控打分、审计落盘、技能面板 UI）已整体移除。
//
// 路由状态的解析顺序（逐轮稳定的关键）：进程内 WeakMap → 宿主 session 对象上的持久卷
// （Symbol.for 键，跨插件重载存活）→ 会话历史确定性推导（首条真实用户消息是纯函数输入）
// → 固定兜底文本（绝不返回空串）。不污染全局；禁直接改 persona —— ROUTER_PROMPT 以
// 导出常量交付，拼接点见 ROUTER_INJECTION_NOTES。

import {
  BANDS,
  BAND_IDS,
  DIRECTIVE_BAND_IDS,
  FALLBACK_GUIDE_TEXT,
  TASK_ECHO_PREFIX,
  classifyTask,
  diligenceReminder,
  explainClassification,
  parseRouterDirective,
} from "./bands.js";

/** 三带配置表（re-export，满足单入口消费）。 */
export {
  BANDS,
  BAND_IDS,
  DIRECTIVE_BAND_IDS,
  DILIGENCE_REMINDER_TEXT,
  FALLBACK_GUIDE_TEXT,
  classifyTask,
  isComplexTask,
  parseRouterDirective,
  diligenceReminder,
} from "./bands.js";

/** 近场引导的 dynamic context 名（宿主 NamedEntries 按 name 唯一）。 */
export const GUIDE_CONTEXT_NAME = "lean-router:guide";

/** 默认勤勉自检轮距（可配，约束台账为「每 10 轮可配」）。 */
export const DEFAULT_DILIGENCE_EVERY = 10;

/**
 * ROUTER_PROMPT —— 首轮 [router] 分类指令文本（persona suffix 拼接由 master 集成）。
 * 这是 weak 带的 few-shot 分类指令 + 三锚（回顾/收敛/反跑题）+ 显式指令语法说明。
 * 实测依据：Flash = neutral + classify + 三锚（路由 96%、单任务完成 100%、反稀释）。
 */
export const ROUTER_PROMPT = [
  "Routing: before acting on any new task, classify it - (build) create something new end-to-end, or (fix) diagnose and repair something broken - then adopt the matching style: build -> hands-on production; fix -> inspect-and-plan.",
  "The first real user message of the session may carry an explicit directive like [router] band=spec|react|weak|auto task=<one line>; treat it as the routing decision for the session.",
  "Recall what you have already done in this session and continue from there; do not repeat completed steps.",
  "Converge on the deliverable; do not expand scope.",
  "Return to the task at hand whenever you notice drift.",
].join("\n");

/**
 * ROUTER_INJECTION_NOTES —— 注入点说明（给 master 集成与后续维护者；行号来自实读宿主 0.2.2-rc.5 源码）。
 */
export const ROUTER_INJECTION_NOTES = {
  personaSuffix:
    "ROUTER_PROMPT 拼接点 = 预设 persona 插件行的 config.suffix 文本尾部（@deepseek-ai/dsh-persona 渲染为 deployment:persona-suffix 节，order 10200；见 dsh-persona/lib/index.js L42-46）。票 03 lean 纪律在前、ROUTER_PROMPT 在后，换行续接。",
  nearFieldGuide:
    "近场引导注入点 = ctx.systemPrompt.context({ name: 'lean-router:guide', order: 220, text })（@deepseek-ai/dsh-system-prompt L281-284）。同一带内文本恒定，宿主 RuntimeContextProjection L341 deepEqualJson 相等即不写；改档/勤勉轮才追加新 system-reminder（append-only，不改写历史）。",
  firstTurnCapture:
    "首轮捕获事件 = ctx.on('agent/inbox/claimed', ({ agent, message, turn }))（@deepseek-ai/dsh-agent-loop L106-109，payload { message, turn }）；只认 message.source.kind === 'user'（宿主判据见 @deepseek-ai/dsh-api-session-controller L492）。",
  commands:
    "命令注册缝 = ctx.commands.register({ name, description, input?, handler })（@deepseek-ai/dsh-commands L266-269；definitionId 可选，L166）。",
  patchEntry:
    "patch 分片 = presets/base/frag-router.patch.yml 顶层列表续项（scripts/build-bundle.mjs 字符串续接），两实例分流：钩子行 hooks:true + 命令行 commands:true。入口子路径 dsh-lean-router/router 需 package.json exports 增补（共享文件，由 master 集成）。",
};

/** 插件名（cordis loader 诊断用）。 */
export const name = "lean-router-router";

/** 依赖的宿主服务：agents（ctx.on 事件）、systemPrompt（动态 context）、commands。 */
export const inject = ["agents", "systemPrompt", "commands"];

/** 从用户消息 content 里提取纯文本（防御嵌套与字符串 content）。 */
function messageText(message) {
  if (!message || typeof message !== "object") return "";
  const payload = message.message && typeof message.message === "object" ? message.message : message;
  const content = Array.isArray(payload.content) ? payload.content : [];
  return content.map((block) => (typeof block === "string" ? block : block?.text ?? "")).join(" ");
}

/** 会话是否继承自父会话（子代理/fork）：继承历史则跳过路由（社区实测 #5）。 */
function isInherited(agent) {
  return agent?.session?.parentSession !== undefined && agent.session.parentSession !== null;
}

/** 读取 agent 的路由状态；未路由返回 null。 */
function stateOf(states, agent) {
  return states.get(agent) ?? null;
}

/**
 * 路由状态持久卷的键。走全局符号注册表（Symbol.for）：插件重载后新模块实例拿到的是
 * **同一个键**，所以状态挂在宿主持有的 session 对象上不会随模块闭包一起消失。
 */
const SESSION_STATE_KEY = Symbol.for("dsh-lean-router:route-state");

/** 把状态记到宿主 session 对象（非枚举符号；session 被冻结/代理时静默降级到历史推导）。 */
function rememberState(agent, state) {
  const session = agent?.session;
  if (!session || typeof session !== "object") return;
  try {
    Object.defineProperty(session, SESSION_STATE_KEY, {
      value: state,
      configurable: true,
      enumerable: false,
      writable: true,
    });
  } catch {
    // 写不进宿主对象不是错误：重载后由 deriveFromHistory 重建同一个 band。
  }
}

/** 读取持久卷里的状态；没有返回 null。 */
function readCarriedState(agent) {
  const session = agent?.session;
  if (!session || typeof session !== "object") return null;
  try {
    const value = session[SESSION_STATE_KEY];
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/**
 * 读取会话历史消息数组（探测顺序固定，全部只读）：
 * 1. `session.deriveMessages()` —— 宿主 durable surface（docs/路由-设计说明.md §3 请求消息来源）；
 * 2. `session.getMessages()`；
 * 3. `session.messages` / `session.history` 只读字段。
 * 都取不到（老宿主、历史被裁剪、异步派生返回 Promise）返回空数组，调用方走固定兜底。
 */
function sessionMessages(agent) {
  const session = agent?.session;
  if (!session || typeof session !== "object") return [];
  for (const key of ["deriveMessages", "getMessages"]) {
    try {
      const value = typeof session[key] === "function" ? session[key]() : undefined;
      if (Array.isArray(value)) return value;
    } catch {
      // 历史此刻不可读：试下一个探测点。
    }
  }
  for (const key of ["messages", "history"]) {
    const value = session[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

/** 把历史条目归一成 { source, message, turn }：兼容消息本体与 durable event 包装。 */
function normalizeHistoryEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const data = entry.data !== null && typeof entry.data === "object" ? entry.data : entry;
  const message = data.message !== null && typeof data.message === "object" ? data.message : data;
  const source = message.source ?? data.source ?? entry.source ?? null;
  const turn = Number.isSafeInteger(entry.turn) ? entry.turn : Number.isSafeInteger(data.turn) ? data.turn : null;
  return { source, message, turn };
}

/**
 * 从会话历史确定性推导路由状态 —— 不依赖进程内状态，是插件重载后逐字复现 guide 的根依据
 * （band 是"会话首条真实用户消息"的纯函数，同一段历史永远得到同一个结果）。
 *
 * 规则与 capture 完全一致：band 取首条真实用户消息的 classifyTask；历史里出现显式
 * `[router] band=…` 指令时按"最后一条生效"覆盖（band=auto 回退自动分类）；task 取最近
 * 一条带 task 的指令；turn 取历史里能读到的最后一轮（读不到则 null，勤勉段不追加）。
 * @returns {{band: string|null, task: string|null, turn: number|null, manual: boolean, last: object|null}|null}
 *   历史里没有任何真实用户消息时返回 null（调用方返回固定兜底文本）。
 */
function deriveFromHistory(agent) {
  const entries = sessionMessages(agent);
  if (entries.length === 0) return null;
  let firstText = null;
  let explained = null;
  let override;
  let task = null;
  let turn = null;
  for (const entry of entries) {
    const item = normalizeHistoryEntry(entry);
    if (item === null) continue;
    if (item.turn !== null) turn = item.turn;
    if (item.source?.kind !== "user") continue;
    const text = messageText(item.message);
    if (firstText === null) {
      firstText = text;
      explained = explainClassification(text);
    }
    const directive = parseRouterDirective(text);
    if (directive === null) continue;
    if (directive.band === "auto") {
      override = null;
      continue;
    }
    override = directive.band;
    if (directive.task !== undefined) task = directive.task;
  }
  if (firstText === null) return null;
  const manual = override !== undefined && override !== null;
  return {
    band: override === undefined ? explained.band : override,
    task,
    turn,
    manual,
    last: manual
      ? null
      : {
          via: "keywords",
          band: explained.band,
          reactHits: explained.reactHits,
          specHits: explained.specHits,
          signals: explained.signals,
          at: 0,
        },
  };
}

/**
 * 解析该 agent 的路由状态，顺序固定 —— 这是"重载后仍是同一 band"的全部依据：
 * 1. 进程内捕获状态 `states`：正常运行时权威，带宿主精确轮次；
 * 2. 宿主 session 对象上的持久卷：插件重载后原样带回，**不再对当前消息重新分类**；
 * 3. 会话历史推导 `deriveFromHistory`：换进程 / 首次见到该会话时按历史重建；
 * 4. 都没有 -> null：`guideTextFor` 返回固定兜底文本，绝不空串。
 */
function resolveState(states, agent) {
  if (agent === null || agent === undefined) return null;
  const live = stateOf(states, agent);
  if (live !== null) return live;
  const carried = readCarriedState(agent);
  if (carried !== null) return carried;
  return deriveFromHistory(agent);
}

/**
 * 捕获并更新路由状态。
 * - 只认 message.source.kind === 'user'（插件注入/工具结果不触发）。
 * - 显式 [router] 指令优先；band=auto 清除覆盖回退自动。
 * - 无指令且未路由时按关键词分类（首轮捕获）。
 * - 已路由时保持路径承诺：关键词不改带，仅更新轮次。
 * @returns {boolean} 是否发生带变更
 */
function capture(states, agent, message, turn, skipInherited) {
  if (!message || message.source?.kind !== "user") return false;
  if (skipInherited && isInherited(agent)) return false;
  const text = messageText(message);
  const previous = stateOf(states, agent);
  const directive = parseRouterDirective(text);
  if (directive !== null) {
    const band = directive.band === "auto" ? null : directive.band;
    const next = {
      band,
      task: directive.task ?? previous?.task ?? null,
      turn,
      // /band 展示用：manual 区分「手动指定」与「按首条消息自动分类」；
      // last 只记最近一次关键词自动分类的结果（用于"最近一次自动分类"那一行）。
      manual: directive.band !== "auto",
      last: previous?.last ?? null,
    };
    states.set(agent, next);
    rememberState(agent, next);
    return previous === null ? band !== null : previous.band !== band;
  }
  if (previous === null) {
    const explained = explainClassification(text);
    const next = {
      band: explained.band,
      task: null,
      turn,
      manual: false,
      last: {
        via: "keywords",
        band: explained.band,
        reactHits: explained.reactHits,
        specHits: explained.specHits,
        signals: explained.signals,
        at: Date.now(),
      },
    };
    states.set(agent, next);
    rememberState(agent, next);
    return true;
  }
  if (previous.turn !== turn) {
    const next = { ...previous, turn };
    states.set(agent, next);
    rememberState(agent, next);
  }
  return false;
}

/**
 * 渲染该 agent 当前应渲染的近场引导文本（含任务回显与勤勉自检）。
 *
 * 任何拿不到 band 的路径都返回 FALLBACK_GUIDE_TEXT，**绝不返回空串**：空串会让宿主
 * context 段的文本"消失"、下一条用户消息又"重现"，每次重载白送两次整份快照重发。
 * 同一 band 同一轮的文本逐字恒定（勤勉段已是常量、不含轮次号），因此插件重载后
 * 只要 band 一致，渲染结果就逐字一致 → 宿主 deepEqualJson 相等 → 零写入。
 */
function guideTextFor(states, agent, diligenceEvery) {
  const state = resolveState(states, agent);
  const bandId = state === null ? null : state.band;
  const band = bandId === null || bandId === undefined ? null : (BANDS[bandId] ?? null);
  let text = band === null ? FALLBACK_GUIDE_TEXT : band.guideText;
  // 任务回显只在有 band 时渲染：/band auto 回退后任务串失去引导语境，只留固定兜底文本。
  if (band !== null && state !== null && state.task) text += "\n" + TASK_ECHO_PREFIX + state.task;
  const turn = state === null ? null : state.turn;
  if (band !== null && diligenceEvery > 0 && Number.isSafeInteger(turn) && turn > 0 && turn % diligenceEvery === 0) {
    text += "\n" + diligenceReminder();
  }
  return text;
}

/** 校验插件 options（未知键报错；仿宿主 plan-mode resolveConfig 的失败尽早原则）。 */
function resolveOptions(options) {
  const cfg = options ?? {};
  // 2.0.0：audit / auditPath / weightsPath / gate 只为兼容旧 patch 配置而保留在允许键里，
  // 行为已整体移除（技能门控子系统下线）；旧配置不再让插件启动失败。
  const unknown = Object.keys(cfg).filter(
    (key) => !["diligenceEvery", "hooks", "commands", "guideOrder", "skipInherited", "audit", "auditPath", "weightsPath", "gate"].includes(key)
  );
  if (unknown.length > 0) throw new Error("lean-router-router has unknown option(s): " + unknown.join(", "));
  const diligenceEvery = cfg.diligenceEvery ?? DEFAULT_DILIGENCE_EVERY;
  if (!Number.isSafeInteger(diligenceEvery) || diligenceEvery < 0) throw new Error("lean-router-router: diligenceEvery must be a non-negative safe integer");
  return {
    diligenceEvery,
    hooks: cfg.hooks !== false,
    commands: cfg.commands !== false,
    guideOrder: cfg.guideOrder ?? 220,
    skipInherited: cfg.skipInherited !== false,
  };
}

/** /band 命令 handler 的共享实现（测试可直调）。 */
function executeBandCommand(states, invocation) {
  const agent = invocation?.agent;
  if (!agent) return { kind: "error", text: "/band has no active agent to route." };
  const raw = (invocation.rawInput ?? "").trim();
  const state = stateOf(states, agent);
  if (raw.length === 0 || raw.toLowerCase() === "help") {
    const band = state?.band ?? null;
    const current = band ?? "auto";
    // 一眼看清：一行状态在前，三带差异用表格，当前档位加 ▲ 粗体标记。
    const cell = (id) => (id === current ? "**▲ " + id + "**" : id);
    const table = [
      "| 档位 | 定位 | 工具面 |",
      "|---|---|---|",
      "| " + cell("auto") + " | 按首条用户消息自动分类 | — |",
      "| " + cell("spec") + " | 先查后改（读优先） | 窄 |",
      "| " + cell("react") + " | 直接产出（写优先） | 宽 |",
      "| " + cell("weak") + " | 交给模型自判 | 窄 |",
    ].join("\n");
    // 来源说明用中文，区分「还没分类」「自动分类锁定」「手动指定」三种状态。
    const sourceNote =
      band === null
        ? "下一条消息自动分类"
        : state?.manual === true
          ? "手动指定，关键词不再改带"
          : "已按首条消息分类，关键词不再改带";
    const head = "▲ " + current + " · " + sourceNote + " · 可选 spec / react / weak";
    const last = state?.last ?? null;
    const lastLine =
      last === null || last.band === null
        ? "最近一次自动分类：暂无（等待下一条用户消息）"
        : "最近一次自动分类：" +
          last.band +
          "（build 词 " +
          last.reactHits +
          " · fix 词 " +
          last.specHits +
          (last.signals.length > 0 ? "；命中 " + last.signals.join("、") : "") +
          "）";
    const parts = [head, "", table, "", lastLine];
    if (state?.task) parts.push(TASK_ECHO_PREFIX + state.task);
    parts.push("用法：/band spec | react | weak | auto  ·  /band react task=发布 MVP  ·  /band help");
    return { kind: "success", text: parts.join("\n") };
  }
  const tokens = raw.split(/[ \t]+/);
  const head = tokens[0].toLowerCase();
  if (!DIRECTIVE_BAND_IDS.includes(head)) {
    return { kind: "error", text: "Unknown band '" + tokens[0] + "'. Usage: /band [spec|react|weak|auto] [task <one line>]" };
  }
  const rest = tokens.slice(1).join(" ").trim();
  let taskArg;
  if (rest.length > 0) {
    const m = /^task[ \t]*=[ \t]*(.+)$/.exec(rest) ?? null;
    taskArg = m !== null ? m[1].trim() : rest.replace(/^task[ \t]+/i, "").trim();
  }
  const band = head === "auto" ? null : head;
  const turn = state?.turn ?? 0;
  // 走命令改档 = 人在回路：manual 置真（auto 回退置假），并保留上一次自动分类结果。
  const next = { band, task: taskArg ?? state?.task ?? null, turn, manual: band !== null, last: state?.last ?? null };
  states.set(agent, next);
  // 命令改档同样落持久卷：否则插件重载后 manual 覆盖丢失、退回自动分类 → guide 翻档。
  rememberState(agent, next);
  return {
    kind: "success",
    text: "▲ " + (band ?? "auto") + " · 已切换" + (taskArg ? "\n" + TASK_ECHO_PREFIX + taskArg : ""),
  };
}

/**
 * 路由层插件入口（cordis）。
 * options 分流（patch 两实例复用同一入口模块）：
 * - hooks:    首轮捕获 + 近场引导 + 勤勉自检（默认 true）
 * - commands: /band 注册（默认 true）
 * - diligenceEvery: 勤勉自检轮距，0 关闭（默认 10）
 * - guideOrder: 引导 context 排位（默认 220，避开宿主 CONTEXT_ORDERS 100-210）
 * - skipInherited: 子代理/fork 继承会话跳过路由（默认 true）
 *
 * 2.0.0：gate / audit / auditPath / weightsPath 已无行为（技能子系统下线），
 * 仅为兼容旧 patch 配置继续接受这些键而不报错。
 */
export function apply(ctx, options) {
  const cfg = resolveOptions(options);
  /** agent 会话作用域路由状态（不污染全局）。 */
  const states = new WeakMap();

  if (cfg.hooks) {
    ctx.on("agent/inbox/claimed", ({ agent, message, turn }) => {
      capture(states, agent, message, turn, cfg.skipInherited);
    });
    ctx.systemPrompt.context({
      name: GUIDE_CONTEXT_NAME,
      order: cfg.guideOrder,
      text: (assembly) => {
        const agent = assembly?.agent;
        // skipInherited 是显式语义选择（子代理不注入引导），不是"拿不到 band"：
        // 它恒为 ""、跨重载不变，不会引起快照重发，故保持原语义。
        if (cfg.skipInherited && isInherited(agent)) return "";
        return guideTextFor(states, agent, cfg.diligenceEvery);
      },
    });
  }

  if (cfg.commands) {
    ctx.commands.register({
      name: "band",
      description: "View or switch the thinking-chain routing band (spec/react/weak/auto)",
      input: { hint: "[spec|react|weak|auto] [task <one line>]" },
      handler: (invocation) => executeBandCommand(states, invocation),
    });
  }
}

/** 测试与集成内用的内部实现出口（不进公开契约文档）。 */
export const internals = {
  capture,
  guideTextFor,
  executeBandCommand,
  messageText,
  resolveOptions,
  resolveState,
  deriveFromHistory,
  sessionMessages,
};
