/**
 * Tests for the two ticket deliverables that share the toolface surface:
 * description slimming (lib/toolface/desc-slim.js, applied in executor.js) and
 * low-frequency core-tool masking (rules.js `DEFAULT_HIDDEN_CORE_TOOLS`).
 *
 * The original description lengths below are *pinned measurements* of the host
 * catalog this repo targets (26 tools, 21,123 chars serialized). They are
 * constants rather than re-read from the host so this suite stays hermetic: a
 * test run must not depend on which DSH build happens to be installed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DESC_SLIM_ENV,
  SLIM_DESCRIPTIONS,
  SLIM_PARAMS,
  isDescSlimEnabled,
  slimDefinition,
  slimDefinitions,
} from '../lib/toolface/desc-slim.js';
import {
  CORE_MASK_ENV,
  DEFAULT_HIDDEN_CORE_TOOLS,
  isMaskedName,
  normalizeConfig,
} from '../lib/toolface/rules.js';
import {
  createCodemodeExecutor,
  markNested,
} from '../lib/toolface/executor.js';

/** Measured lengths of the definitions in the host catalog this repo targets. */
const ORIGINAL_CHARS = {
  pwsh: 3495,
  subagent: 1972,
  subagent_fork: 1527,
  ask_user_question: 1419,
  edit: 1151,
  present: 1006,
  update_goal: 984,
  list_agents: 889,
};

/** The six tools the ticket requires to be compressed. */
const REQUIRED = ['pwsh', 'subagent', 'ask_user_question', 'edit', 'present', 'list_agents'];

/** The already-tuned definitions this module must not touch. */
const UNTOUCHED = ['code_run', 'read', 'grep', 'glob', 'write'];

/** Run `fn` with an environment variable set, restoring the prior value. */
function withEnv(name, value, fn) {
  const prior = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return fn();
  } finally {
    if (prior === undefined) delete process.env[name];
    else process.env[name] = prior;
  }
}

/** A definition carrying a realistic (long) description, as the host sends it. */
function definition(name, description = 'x'.repeat(ORIGINAL_CHARS[name] ?? 500)) {
  return { name, description, parameters: { type: 'object', properties: {} } };
}

test('slimDefinition swaps in a shorter description without mutating the input', () => {
  for (const name of REQUIRED) {
    const original = definition(name);
    const slim = slimDefinition(original);
    assert.notEqual(slim, original, `${name}: a slimmed definition is a new object`);
    assert.equal(slim.description, SLIM_DESCRIPTIONS[name], `${name}: the table value is used verbatim`);
    assert.ok(slim.description.length < original.description.length, `${name}: it is shorter`);
    assert.equal(original.description.length, ORIGINAL_CHARS[name], `${name}: the caller's definition is untouched`);
    assert.equal(slim.name, name, `${name}: name is preserved`);
    assert.deepEqual(slim.parameters, original.parameters, `${name}: parameters are preserved`);
  }
});

test('slimDefinition returns the same reference for names outside the table', () => {
  for (const name of UNTOUCHED) {
    const original = definition(name);
    assert.equal(slimDefinition(original), original, `${name} is left alone`);
  }
  // A whole list keeps references for untuned names and copies for tuned ones.
  const list = [definition('code_run'), definition('pwsh')];
  const slimmed = slimDefinitions(list);
  assert.equal(slimmed[0], list[0], 'untouched names keep their reference');
  assert.notEqual(slimmed[1], list[1], 'tuned names are copied');
  assert.deepEqual(slimDefinitions([]), [], 'an empty list is fine');
});

test('slimDefinition is fail-safe: malformed input comes back unchanged, never throws', () => {
  for (const bad of [null, undefined, 'pwsh', 42, [], {}]) {
    assert.doesNotThrow(() => slimDefinition(bad));
    assert.equal(slimDefinition(bad), bad, `${String(bad)} is returned as-is`);
  }
  // A definition with no usable description is not rewritten either.
  const withoutDescription = { name: 'pwsh', parameters: {} };
  assert.equal(slimDefinition(withoutDescription), withoutDescription, 'no description -> untouched');
  const blank = { name: 'pwsh', description: '' };
  assert.equal(slimDefinition(blank), blank, 'empty description -> untouched');
  // Non-array input to the list helper is passed through.
  assert.equal(slimDefinitions(undefined), undefined);
});

test('the slim descriptions keep the constraints whose loss causes misuse', () => {
  const pwsh = SLIM_DESCRIPTIONS.pwsh;
  for (const keyword of ['PowerShell', 'cmd', 'run_in_background', '.NET', 'ConstrainedLanguage', 'sandbox: file access denied']) {
    assert.ok(pwsh.includes(keyword), `pwsh must still say ${keyword}`);
  }
  assert.ok(pwsh.includes('`&&`') || pwsh.includes('&&'), 'pwsh must warn about cmd chaining');
  assert.ok(pwsh.includes('job_output') && pwsh.includes('job_kill'), 'pwsh must say how to collect a background job');

  // The "questions go through this tool" rule and the option shape are both load-bearing.
  const ask = SLIM_DESCRIPTIONS.ask_user_question;
  for (const keyword of ['this tool', 'prose', 'questions', 'options', 'Recommended', 'multi_select', 'selected']) {
    assert.ok(ask.includes(keyword), `ask_user_question must still say ${keyword}`);
  }

  const edit = SLIM_DESCRIPTIONS.edit;
  for (const keyword of ['file_path', 'old_string', 'new_string', 'replace_all', 'sandbox_permissions', 'justification']) {
    assert.ok(edit.includes(keyword), `edit must still document ${keyword}`);
  }

  assert.ok(SLIM_DESCRIPTIONS.present.includes('files'), 'present keeps its argument');
  assert.ok(SLIM_DESCRIPTIONS.list_agents.includes('send_message'), 'list_agents keeps the follow-up path');
  assert.ok(SLIM_DESCRIPTIONS.subagent.includes('prompt'), 'subagent keeps its required argument');
  assert.ok(SLIM_DESCRIPTIONS.update_goal.includes('revision'), 'update_goal keeps the revision rule');
});

test('the slimmed catalog is at least 55% smaller, and pwsh fits its 1300-char cap', () => {
  const before = REQUIRED.reduce((sum, name) => sum + ORIGINAL_CHARS[name], 0);
  const after = REQUIRED.reduce((sum, name) => sum + SLIM_DESCRIPTIONS[name].length, 0);
  assert.equal(before, 9932, 'the pinned baseline is the one the ticket measured');

  for (const name of REQUIRED) {
    const limit = Math.floor(ORIGINAL_CHARS[name] * 0.55);
    assert.ok(
      SLIM_DESCRIPTIONS[name].length <= limit,
      `${name}: ${SLIM_DESCRIPTIONS[name].length} chars must be <= ${limit} (55% of ${ORIGINAL_CHARS[name]})`,
    );
  }
  assert.ok(SLIM_DESCRIPTIONS.pwsh.length <= 1300, `pwsh: ${SLIM_DESCRIPTIONS.pwsh.length} must be <= 1300`);

  const saved = (before - after) / before;
  assert.ok(saved >= 0.55, `saved ${(saved * 100).toFixed(2)}% must be >= 55%`);

  // Every entry must be a real string, or the module would silently do nothing.
  for (const name of Object.keys(SLIM_DESCRIPTIONS)) {
    assert.equal(typeof SLIM_DESCRIPTIONS[name], 'string', name);
    assert.ok(SLIM_DESCRIPTIONS[name].trim().length > 0, name);
  }
});

test('DSH_LEAN_ROUTER_DESC_SLIM=0 disables every rewrite', () => {
  const original = definition('pwsh');
  withEnv(DESC_SLIM_ENV, '0', () => {
    assert.equal(isDescSlimEnabled(), false);
    assert.equal(slimDefinition(original), original, 'no copy when switched off');
    const list = [definition('pwsh'), definition('subagent')];
    assert.equal(slimDefinitions(list), list, 'the list itself is returned unchanged');
  });
  assert.equal(isDescSlimEnabled(), true, 'the default is enabled');
  assert.notEqual(slimDefinition(original), original, 'and rewrites again once restored');
});

test('the four low-frequency core tools are masked by default; the loop tools are not', () => {
  const options = normalizeConfig({});
  for (const name of ['update_goal', 'list_agents', 'present', 'subagent_fork', 'interrupt_agent', 'list_subagent_models', 'get_goal', 'job_kill', 'job_list']) {
    assert.equal(isMaskedName(name, options), true, `${name} must be masked`);
  }
  for (const name of ['subagent', 'ask_user_question', 'pwsh', 'edit', 'write', 'read', 'grep', 'glob', 'code_run', 'create_goal', 'send_message', 'wait_agent', 'job_output']) {
    assert.equal(isMaskedName(name, options), false, `${name} must stay visible`);
  }
  assert.deepEqual([...DEFAULT_HIDDEN_CORE_TOOLS].sort(), ['get_goal', 'interrupt_agent', 'job_kill', 'job_list', 'list_agents', 'list_subagent_models', 'present', 'subagent_fork', 'update_goal']);
  // Merging must not disturb explicitly configured names.
  const configured = normalizeConfig({ hiddenTools: ['custom_tool'] });
  assert.equal(isMaskedName('custom_tool', configured), true, 'configured names still hide');
  assert.equal(isMaskedName('present', configured), true, 'core names still hide alongside them');
});

test('DSH_LEAN_ROUTER_MASK_CORE=0 keeps the four core tools visible', () => {
  withEnv(CORE_MASK_ENV, '0', () => {
    const options = normalizeConfig({});
    for (const name of DEFAULT_HIDDEN_CORE_TOOLS) {
      assert.equal(isMaskedName(name, options), false, `${name} must be visible when the switch is off`);
    }
    // An explicit hiddenTools entry still wins: the switch only drops the default list.
    const configured = normalizeConfig({ hiddenTools: ['present'] });
    assert.equal(isMaskedName('present', configured), true, 'explicit configuration is unaffected');
  });
  assert.equal(isMaskedName('present', normalizeConfig({})), true, 'and masking is back once restored');
});

test('describe() hands the delegate the slim description and leaves the registry definition intact', () => {
  const seen = [];
  const delegate = {
    describe: (tools) => {
      seen.push(...tools);
      return { schemas: tools.map(t => ({ name: t.name, description: t.description, parameters: t.parameters })) };
    },
    execute: async () => ({ results: [], additionalContexts: [], concluded: false }),
  };
  const executor = createCodemodeExecutor({ get: () => undefined }, normalizeConfig({}), {
    createDelegate: () => delegate,
  });
  const registryDefinition = definition('pwsh');
  const out = executor.describe([registryDefinition]);

  assert.deepEqual(out.schemas.map(schema => schema.name), ['pwsh'], 'the request surface is unchanged in shape');
  assert.equal(seen[0].description, SLIM_DESCRIPTIONS.pwsh, 'the model receives the slim text');
  assert.ok(seen[0].description.length <= 1300);
  assert.equal(seen[0].finalizeContent, registryDefinition.finalizeContent, 'the copy keeps the output wrapper');
  assert.equal(typeof seen[0].finalizeContent, 'function', 'and it is still callable');
  assert.equal(registryDefinition.description.length, ORIGINAL_CHARS.pwsh, 'the registry keeps the full text');
  assert.notEqual(seen[0], registryDefinition, 'the delegate gets a copy, not the registry object');
});

test('masked core tools are denied model-direct but still reachable from inside code_run', async () => {
  const forwarded = [];
  const delegate = {
    describe: () => ({ schemas: [] }),
    execute: async (input) => {
      forwarded.push(...(input.calls ?? []).map(call => call.name));
      return {
        results: (input.calls ?? []).map(call => ({ callId: call.id, result: { isError: false, value: { ok: call.name }, content: [] } })),
        additionalContexts: [],
        concluded: false,
      };
    },
  };
  const executor = createCodemodeExecutor({ get: () => undefined }, normalizeConfig({}), {
    createDelegate: () => delegate,
  });

  const denied = await executor.execute({
    calls: [{ id: 'c1', name: 'present', arguments: '{}' }],
    agent: {},
    signal: new AbortController().signal,
  });
  assert.equal(denied.results[0].result.isError, true, 'a model-direct call is refused');
  assert.match(denied.results[0].result.error.message, /code_tools_search/, 'with the discovery hint');
  assert.deepEqual(forwarded, [], 'nothing is dispatched');

  const nested = await executor.execute({
    calls: [{ id: 'c2', name: 'present', arguments: '{}' }],
    agent: {},
    signal: markNested(new AbortController().signal),
  });
  assert.equal(nested.results[0].result.isError, false, 'a program-nested call is allowed');
  assert.deepEqual(forwarded, ['present'], 'masking does not remove the capability');
});

test('参数说明覆盖只改文字：required / 属性集合 / enum / type 一律不变', () => {
  const original = {
    name: 'pwsh',
    description: 'long description',
    parameters: {
      type: 'object',
      required: ['command'],
      properties: {
        command: { type: 'string', description: 'The PowerShell command to execute.' },
        sandbox_permissions: {
          type: 'string',
          enum: ['workspace-write', 'danger-full-access'],
          description:
            'The narrowest wider sandbox mode for a one-shot retry of the exact command or file operation the sandbox just denied; the retry asks the user for approval and the justification is required with it.',
        },
        timeoutMs: {
          type: 'number',
          description:
            'Timeout in milliseconds. The executor applies its configured default and cap; on expiry the command moves to the background as a job instead of being killed.',
        },
      },
    },
  };

  const slim = slimDefinition(original);

  // 说明被换成表中的短文本
  assert.equal(slim.parameters.properties.timeoutMs.description, SLIM_PARAMS.pwsh.timeoutMs);
  assert.equal(slim.parameters.properties.sandbox_permissions.description, SLIM_PARAMS.pwsh.sandbox_permissions);
  // 未列入覆盖表的参数原样保留
  assert.equal(slim.parameters.properties.command.description, 'The PowerShell command to execute.');
  // 结构逐项不变
  assert.deepEqual(slim.parameters.required, original.parameters.required);
  assert.deepEqual(slim.parameters.properties.sandbox_permissions.enum, ['workspace-write', 'danger-full-access']);
  assert.equal(slim.parameters.properties.timeoutMs.type, 'number');
  assert.deepEqual(Object.keys(slim.parameters.properties), Object.keys(original.parameters.properties));
  // 输入不被修改
  assert.match(original.parameters.properties.timeoutMs.description, /Timeout in milliseconds/);
  // 且参数部分确实变短（描述字段本身另受 SLIM_DESCRIPTIONS 约束，不在本条断言范围）
  assert.ok(JSON.stringify(slim.parameters).length < JSON.stringify(original.parameters).length);
});

test('参数覆盖对没有 properties 的定义失效为零改动', () => {
  const noParams = { name: 'pwsh', description: 'd' };
  assert.doesNotThrow(() => slimDefinition(noParams));
  const weird = { name: 'pwsh', description: 'd', parameters: { type: 'object' } };
  const out = slimDefinition(weird);
  assert.equal(out.parameters.type, 'object', '结构原样');
  assert.equal(out.parameters.properties, undefined, '不会凭空造出 properties');
});
