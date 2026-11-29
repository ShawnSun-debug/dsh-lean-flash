// test/history-downgrade.test.mjs —— 旧工具结果降级的纯函数判据 + 插件失败安全回归。
//
// 分两层：
//   1. 纯函数（selectDowngradeTargets / downgradeText / messageChars / isDowngradedMessage）：
//      不依赖宿主，直接断言阈值、保留窗口、error 与已降级跳过、参数覆盖。
//   2. 插件（apply / handlePreStep）：假 ctx（on 收集 handler、logger.warn 打点）与假 session
//      （surface/eventAt/deriveEventMessage/append 四件套）验证：
//      正常路径写 compaction/prune + tool/result 替换；append 抛异常时钩子不抛、只 warn 一次；
//      缺 surface/eventAt/deriveEventMessage/append 任何一件时静默跳过。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DOWNGRADE_KEEP,
  DOWNGRADE_MARK,
  DOWNGRADE_TRIGGER,
  __internals,
  apply,
  collectToolResults,
  downgradeSession,
  downgradeText,
  handlePreStep,
  isDowngradedMessage,
  isSupportedSession,
  messageChars,
  name,
  resolveConfig,
  selectDowngradeTargets,
} from '../lib/lean/history-downgrade.js';

/** 构造 n 条形状合法的工具结果（默认全部可降级）。 */
function makeResults(n) {
  return Array.from({ length: n }, (_, i) => ({
    seq: i + 1,
    chars: 1000,
    isError: false,
    alreadyDowngraded: false,
  }));
}

/** 假 ctx：on 收集 handler、logger.warn 落数组、reflect 可选提供 tokenMeter。 */
function makeCtx({ withMeter = true } = {}) {
  const handlers = new Map();
  const warnings = [];
  const ctx = {
    logger: {
      warn(message) {
        warnings.push(message);
      },
    },
    on(type, handler) {
      handlers.set(type, handler);
      return () => handlers.delete(type);
    },
  };
  if (withMeter) {
    ctx.reflect = {
      get(service) {
        if (service !== 'tokenMeter') return undefined;
        return { estimateMessage: () => 123 };
      },
    };
  }
  return { ctx, handlers, warnings };
}

/** 假 session：surface 节点 = 1..count，每条 tool/result 带 chars 个 'x'。 */
function makeSession({ count = 40, chars = 1000, appendThrows = false, withSurface = true } = {}) {
  const events = new Map();
  for (let seq = 1; seq <= count; seq++) {
    events.set(seq, {
      type: 'tool/result',
      seq,
      data: {
        turn: 1,
        step: 1,
        message: {
          id: 'm' + seq,
          role: 'tool',
          toolCallId: 'c' + seq,
          source: { kind: 'tool', callId: 'c' + seq },
          content: [{ type: 'text', text: 'x'.repeat(chars) }],
        },
      },
    });
  }
  const appends = [];
  const session = {
    surface: withSurface ? { nodes: [...events.keys()], replaceGeneration: 0, contentGeneration: 0 } : undefined,
    eventAt(seq) {
      return events.get(seq);
    },
    deriveEventMessage(event) {
      return event ? event.data.message : null;
    },
    append(type, data, opts) {
      if (appendThrows) throw new Error('session closed');
      appends.push({ type, data, opts });
      return { type, data, seq: 1000 + appends.length };
    },
  };
  return { session, appends, events };
}

/** 改写某条结果的消息（用于构造 isError / 已降级样本）。 */
function patchMessage(events, seq, patch) {
  const event = events.get(seq);
  event.data = { ...event.data, message: { ...event.data.message, ...patch } };
}

const ENTER = { kind: 'enter', messages: [] };

// ============================ 纯函数 ============================

test('常量口径：触发阈值 32、保留 6 条、占位符含可识别标记', () => {
  assert.equal(DOWNGRADE_TRIGGER, 32);
  assert.equal(DOWNGRADE_KEEP, 6);
  const text = downgradeText(12345);
  assert.ok(text.includes(DOWNGRADE_MARK), '占位符必须包含 DOWNGRADE_MARK');
  assert.ok(text.includes('12345 chars elided'), '占位符报出省掉的字符数');
  assert.ok(text.startsWith('[... tool result downgraded to save context: 12345'), '文本：' + text);
  assert.ok(downgradeText(-1).includes('0 chars elided'), '非法字符数回落 0');
});

test('不触发：可降级条数恰好等于 trigger（32）时返回空数组', () => {
  // 38 条 = 32 条窗口外 + 6 条保留 → 可降级 32，不满足「严格大于」。
  assert.deepEqual(selectDowngradeTargets(makeResults(38)), []);
});

test('触发：39 条时返回窗口外全部 seq（1..33），最近 6 条不动', () => {
  const targets = selectDowngradeTargets(makeResults(39));
  assert.equal(targets.length, 33);
  assert.deepEqual(targets, Array.from({ length: 33 }, (_, i) => i + 1));
  assert.ok(Math.max(...targets) === 33, 'seq 34..39（最近 6 条）永不降级');
});

test('排序无关：乱序输入仍按 seq 升序返回，保留窗口按最大 seq 计算', () => {
  const shuffled = makeResults(39).reverse();
  assert.deepEqual(selectDowngradeTargets(shuffled), Array.from({ length: 33 }, (_, i) => i + 1));
});

test('跳过 isError：错误结果保持原样，且不计入可降级条数', () => {
  const results = makeResults(41);
  results[4].isError = true; // seq 5
  results[6].isError = true; // seq 7
  const targets = selectDowngradeTargets(results);
  // 41 - 6 = 35 条窗口外；跳过 2 条 error → 33 条可降级 > 32，触发。
  assert.equal(targets.length, 33);
  assert.ok(!targets.includes(5) && !targets.includes(7), 'error 结果不得进入目标集合');
});

test('跳过已降级：alreadyDowngraded 不再改写，也不计入可降级条数', () => {
  const results = makeResults(41);
  results[1].alreadyDowngraded = true; // seq 2
  results[8].alreadyDowngraded = true; // seq 9
  const targets = selectDowngradeTargets(results);
  assert.equal(targets.length, 33);
  assert.ok(!targets.includes(2) && !targets.includes(9), '已降级节点不得重复改写');
});

test('参数覆盖：trigger / keep 可调，keep=0 时全部进入候选', () => {
  assert.deepEqual(selectDowngradeTargets(makeResults(4), { trigger: 2, keep: 1 }), [1, 2, 3]);
  assert.deepEqual(selectDowngradeTargets(makeResults(3), { trigger: 2, keep: 1 }), [], '等于阈值不触发');
  assert.deepEqual(selectDowngradeTargets(makeResults(3), { trigger: 0, keep: 0 }), [1, 2, 3]);
  assert.deepEqual(selectDowngradeTargets(makeResults(2), { trigger: 2, keep: 0 }), [], '可降级条数等于 trigger 时不触发');
  // 非法选项静默回落默认，不抛。
  assert.deepEqual(selectDowngradeTargets(makeResults(3), { trigger: 'x', keep: -1 }), []);
});

test('空输入与非数组输入返回空数组', () => {
  assert.deepEqual(selectDowngradeTargets([]), []);
  assert.deepEqual(selectDowngradeTargets(null), []);
  assert.deepEqual(selectDowngradeTargets([{ seq: 'x' }, null, {}]), []);
});

test('messageChars / isDowngradedMessage：只数 text 块，占位符可识别', () => {
  assert.equal(messageChars({ content: [{ type: 'text', text: 'abc' }, { type: 'image' }] }), 3);
  assert.equal(messageChars({ content: [{ type: 'text', text: '😀' }] }), 1, '按码点计数，不拆代理对');
  assert.equal(messageChars(null), 0);
  assert.equal(isDowngradedMessage({ content: [{ type: 'text', text: downgradeText(10) }] }), true);
  assert.equal(isDowngradedMessage({ content: [{ type: 'text', text: 'original result' }] }), false);
  assert.equal(isDowngradedMessage({ content: [] }), false);
});

// ============================ 插件 ============================

test('插件形状：name / 默认导出 / 注册 agent/pre-step', () => {
  __internals.resetWarning();
  const { ctx, handlers } = makeCtx();
  assert.equal(name, 'lean-history-downgrade');
  apply(ctx, {});
  assert.ok(handlers.has('agent/pre-step'), '必须挂到 agent/pre-step');
});

test('正常路径：阈值满足时先记 compaction/prune 再 append 替换，最近 6 条原样', async () => {
  __internals.resetWarning();
  const { ctx, handlers, warnings } = makeCtx();
  const { session, appends } = makeSession({ count: 40 });
  apply(ctx, {});
  const handler = handlers.get('agent/pre-step');
  const decision = await handler({ agent: { session }, messages: [], turn: 1, step: 1 }, async () => ENTER);

  assert.deepEqual(decision, ENTER, 'next() 的决策原样返回');
  assert.equal(warnings.length, 0);

  const prunes = appends.filter((a) => a.type === 'compaction/prune');
  const replacements = appends.filter((a) => a.type === 'tool/result');
  assert.equal(replacements.length, 34, '40 条 - 保留 6 条 = 34 条被降级');
  assert.equal(prunes.length, 34, '每条替换都紧邻一条影子价格记录');

  // 第一条：prune 紧接 replacement（协议要求「immediately precedes」）。
  assert.equal(appends[0].type, 'compaction/prune');
  assert.equal(appends[1].type, 'tool/result');
  assert.deepEqual(appends[0].data.shadowedRange, { start: 1, end: 1 });
  assert.deepEqual(appends[0].data.shadowedSeqs, [1]);
  assert.equal(appends[0].data.shadowedTokenCount, 123);

  const first = appends[1];
  assert.deepEqual(first.opts.surfaceOp, { op: 'replace', startSeq: 1, endSeq: 1 });
  assert.deepEqual(first.opts.sourceEventSeqs, [1]);
  assert.equal(first.data.turn, 1, '原 data 除 message 外原样保留');
  assert.equal(first.data.message.role, 'tool');
  assert.equal(first.data.message.toolCallId, 'c1', 'tool 身份不变');
  assert.ok(first.data.message.content[0].text.includes(DOWNGRADE_MARK));
  assert.ok(first.data.message.content[0].text.includes('1000 chars elided'));
  assert.equal(first.data.message.content.length, 1, '降级后只剩一行占位符');

  // 最近 6 条（seq 35..40）从未被替换。
  const replaced = replacements.map((a) => a.opts.surfaceOp.startSeq);
  assert.ok(!replaced.some((seq) => seq > 34), 'seq 35..40 必须保持原样');
  assert.deepEqual(replaced, Array.from({ length: 34 }, (_, i) => i + 1));
});

test('无 tokenMeter 时跳过 compaction/prune，但替换照做（不写假 token 数）', async () => {
  __internals.resetWarning();
  const { ctx, handlers } = makeCtx({ withMeter: false });
  const { session, appends } = makeSession({ count: 40 });
  apply(ctx, {});
  await handlers.get('agent/pre-step')({ agent: { session } }, async () => ENTER);
  assert.equal(appends.filter((a) => a.type === 'compaction/prune').length, 0);
  assert.equal(appends.filter((a) => a.type === 'tool/result').length, 34);
});

test('不触发时一个事件都不写（日志前缀稳定）', async () => {
  __internals.resetWarning();
  const { ctx, handlers } = makeCtx();
  const { session, appends } = makeSession({ count: 38 });
  apply(ctx, {});
  await handlers.get('agent/pre-step')({ agent: { session } }, async () => ENTER);
  assert.equal(appends.length, 0);
});

test('已降级的节点不再改写（批与批之间不会被重复处理）', async () => {
  __internals.resetWarning();
  const { ctx, handlers } = makeCtx();
  const { session, appends, events } = makeSession({ count: 41 });
  patchMessage(events, 2, { content: [{ type: 'text', text: downgradeText(10) }] });
  patchMessage(events, 9, { content: [{ type: 'text', text: downgradeText(10) }] });
  apply(ctx, {});
  await handlers.get('agent/pre-step')({ agent: { session } }, async () => ENTER);
  const replaced = appends.filter((a) => a.type === 'tool/result').map((a) => a.opts.surfaceOp.startSeq);
  assert.equal(replaced.length, 33);
  assert.ok(!replaced.includes(2) && !replaced.includes(9), '已降级节点被跳过');
});

test('isError 结果保持原样', async () => {
  __internals.resetWarning();
  const { ctx, handlers } = makeCtx();
  const { session, appends, events } = makeSession({ count: 41 });
  patchMessage(events, 5, { isError: true });
  patchMessage(events, 7, { isError: true });
  apply(ctx, {});
  await handlers.get('agent/pre-step')({ agent: { session } }, async () => ENTER);
  const replaced = appends.filter((a) => a.type === 'tool/result').map((a) => a.opts.surfaceOp.startSeq);
  assert.equal(replaced.length, 33);
  assert.ok(!replaced.includes(5) && !replaced.includes(7));
});

test('失败安全：append 抛异常时钩子不抛、next 照常执行、只 warn 一次', async () => {
  __internals.resetWarning();
  const { ctx, handlers, warnings } = makeCtx();
  const { session } = makeSession({ count: 40, appendThrows: true });
  apply(ctx, {});
  const handler = handlers.get('agent/pre-step');
  const first = await handler({ agent: { session } }, async () => ENTER);
  assert.deepEqual(first, ENTER, '异常后仍返回 next() 的决策');
  assert.equal(warnings.length, 1, '只 warn 一次');
  assert.ok(warnings[0].includes('[lean-history-downgrade]'), '日志带模块前缀：' + warnings[0]);

  const second = await handler({ agent: { session } }, async () => ENTER);
  assert.deepEqual(second, ENTER);
  assert.equal(warnings.length, 1, '模块级去重：第二步不再刷日志');
});

test('feature-detect：缺 surface / eventAt / deriveEventMessage / append 任一都静默跳过', async () => {
  __internals.resetWarning();
  const cases = [
    { name: 'surface', mutate: (s) => { s.surface = undefined; } },
    { name: 'surface.nodes', mutate: (s) => { s.surface = {}; } },
    { name: 'eventAt', mutate: (s) => { delete s.eventAt; } },
    { name: 'deriveEventMessage', mutate: (s) => { delete s.deriveEventMessage; } },
    { name: 'append', mutate: (s) => { delete s.append; } },
  ];
  for (const item of cases) {
    const { ctx, warnings } = makeCtx();
    const { session, appends } = makeSession({ count: 40 });
    item.mutate(session);
    const decision = await handlePreStep(ctx, { agent: { session } }, async () => ENTER);
    assert.deepEqual(decision, ENTER, item.name + '：仍返回 next() 决策');
    assert.equal(appends.length, 0, item.name + '：不写任何事件');
    assert.equal(warnings.length, 0, item.name + '：静默跳过，不 warn');
  }
  assert.equal(isSupportedSession(null), false);
  assert.equal(isSupportedSession({}), false);
});

test('环境变量开关：DSH_LEAN_ROUTER_DOWNGRADE=0 时不注册钩子', () => {
  __internals.resetWarning();
  const previous = process.env.DSH_LEAN_ROUTER_DOWNGRADE;
  process.env.DSH_LEAN_ROUTER_DOWNGRADE = '0';
  try {
    const { ctx, handlers } = makeCtx();
    apply(ctx, {});
    assert.equal(handlers.size, 0);
  } finally {
    if (previous === undefined) delete process.env.DSH_LEAN_ROUTER_DOWNGRADE;
    else process.env.DSH_LEAN_ROUTER_DOWNGRADE = previous;
  }
});

test('config.enabled=false 时不注册；构造期绝不抛（含怪配置与缺 ctx）', () => {
  __internals.resetWarning();
  const { ctx, handlers } = makeCtx();
  apply(ctx, { enabled: false });
  assert.equal(handlers.size, 0);

  assert.doesNotThrow(() => apply(undefined, undefined));
  assert.doesNotThrow(() => apply({}, { trigger: 'x', keep: -3 }));
  assert.doesNotThrow(() => apply({ logger: { warn() { throw new Error('logger boom'); } }, on() { throw new Error('on boom'); } }, {}));
  assert.deepEqual(resolveConfig({ trigger: 4, keep: 2 }), { enabled: true, trigger: 4, keep: 2 });
  assert.deepEqual(resolveConfig(null), { enabled: true, trigger: DOWNGRADE_TRIGGER, keep: DOWNGRADE_KEEP });
});

test('配置项透传：apply 的 trigger/keep 覆盖默认阈值', async () => {
  __internals.resetWarning();
  const { ctx, handlers } = makeCtx();
  const { session, appends } = makeSession({ count: 4 });
  apply(ctx, { trigger: 2, keep: 1 });
  await handlers.get('agent/pre-step')({ agent: { session } }, async () => ENTER);
  const replaced = appends.filter((a) => a.type === 'tool/result').map((a) => a.opts.surfaceOp.startSeq);
  assert.deepEqual(replaced, [1, 2, 3], 'trigger=2 / keep=1 时降级 seq 1..3');
});

test('payload 异常/缺参不抛：无 agent、next 缺失都安全', async () => {
  __internals.resetWarning();
  const { ctx } = makeCtx();
  assert.equal(await handlePreStep(ctx, undefined, async () => ENTER), ENTER);
  assert.equal(await handlePreStep(ctx, { agent: {} }, async () => ENTER), ENTER);
  assert.equal(await handlePreStep(ctx, { agent: { session: null } }, async () => ENTER), ENTER);
  assert.equal(await handlePreStep(ctx, {}, undefined), undefined, 'next 缺失时返回 undefined，不改决策');
});

test('collectToolResults 只收 surface 上的 tool/result（其它事件忽略）', () => {
  const { session, events } = makeSession({ count: 3 });
  events.set(4, { type: 'assistant/message', seq: 4, data: { message: { role: 'assistant', content: [] } } });
  session.surface = { nodes: [1, 2, 4, 3] };
  const results = collectToolResults(session);
  assert.deepEqual(results.map((r) => r.seq), [1, 2, 3]);
  assert.equal(results[0].chars, 1000);
});

test('downgradeSession 返回值：charsRemoved 是「省掉的字符数」净额', () => {
  const { ctx } = makeCtx();
  const { session } = makeSession({ count: 40 });
  const report = downgradeSession(session, ctx);
  assert.equal(report.downgraded.length, 34);
  const perNode = 1000 - Array.from(downgradeText(1000)).length;
  assert.equal(report.charsRemoved, perNode * 34);
});
