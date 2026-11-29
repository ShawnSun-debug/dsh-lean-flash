// test/usage-ledger-inject.test.mjs —— 回归：未注入 commands 时读取属性会抛
// `cannot get property "commands" without inject`，宿主创建会话直接失败
// （agent-preset/invalid）。本测试用真实 cordis 加载插件，保证加载顺序不再致命。
import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import * as plugin from 'dsh-lean-router/lean/usage-ledger';

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

test('插件声明 commands 依赖（命名导出与默认导出同体）', () => {
  assert.deepEqual(plugin.inject, ['commands'], 'inject 必须声明 commands');
  assert.deepEqual(plugin.default.inject, ['commands'], '默认导出也要带 inject');
});

test('commands 尚未就绪时加载不抛错，服务出现后自动注册 /token-report', async () => {
  const app = new Context();
  const registered = [];
  let thrown = null;

  // 先加载插件、后提供 commands：正是 2.2.1 里让宿主报 agent-preset/invalid 的顺序。
  try {
    app.plugin(plugin, {});
  } catch (error) {
    thrown = error;
  }
  await tick();
  assert.equal(thrown, null, '加载阶段不得抛错');
  assert.deepEqual(registered, [], 'commands 缺席时不应注册任何命令');

  app.provide('commands', {
    register(command) {
      registered.push(command.name);
    },
  });
  await tick();
  assert.deepEqual(registered, ['token-report'], 'commands 出现后应挂上 /token-report');
});

test('commands 始终缺席时保持静默：不抛错、不注册', async () => {
  const app = new Context();
  let thrown = null;
  try {
    app.plugin(plugin, {});
  } catch (error) {
    thrown = error;
  }
  await tick();
  assert.equal(thrown, null, '没有命令缝也不能打断宿主');
});
