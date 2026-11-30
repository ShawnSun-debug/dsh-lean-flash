/**
 * [dsh-lean-router ticket tool-description-slimming] Compact model-facing
 * descriptions for the host's biggest tool definitions.
 *
 * WHY: the request carries a serialized catalog, and ten of the host's core
 * tools account for two thirds of it. Their prose is duplicated from DSH docs
 * that the model already receives elsewhere (the pwsh text restates the sandbox
 * policy three ways), so the catalog pays for paragraphs the turn does not
 * need. This table is a *presentation* transform only: it swaps the
 * `description` a definition is described with, never the definition the
 * registry stores, and never a parameter schema, name or behaviour.
 *
 * WHAT STAYS: every constraint whose loss would cause a wrong action rather
 * than a slightly worse sentence — the PowerShell-vs-cmd syntax rules, the
 * read-only/ConstrainedLanguage restriction on .NET static calls in the
 * Windows sandbox, `run_in_background` for long commands, the
 * "ask through the tool" rule for `ask_user_question`. Those are the points a
 * model gets burned by, so the compression is deliberately allowed to run
 * longer to keep them.
 *
 * NOT COMPRESSED: `code_run`, `read`, `grep`, `glob`, `write` and the other
 * definitions this repo already tuned. A name absent from the table means
 * "leave untouched", which is also why `slimDefinition` returns the *same
 * reference* for it.
 *
 * FAIL-SAFE: a missing/blanked description, a non-object definition or a
 * malformed table entry all fall back to the input. This layer must never be
 * the reason a session cannot be created or a tool cannot be described.
 *
 * @module dsh-lean-router/toolface/desc-slim
 */

/** Environment switch: `0` disables every rewrite in this module. */
export const DESC_SLIM_ENV = 'DSH_LEAN_ROUTER_DESC_SLIM';

/**
 * Whether description slimming is enabled for this process.
 *
 * Read per call, not at module load, so a test (or a host that flips the
 * variable) sees the change without re-importing.
 */
export function isDescSlimEnabled() {
  return process.env?.[DESC_SLIM_ENV] !== '0';
}

/**
 * Slim descriptions, keyed by exact tool name.
 *
 * Each value is the model-facing description only. Nothing else about the
 * definition changes.
 */
export const SLIM_DESCRIPTIONS = {
  pwsh: [
    'Execute a PowerShell command (`pwsh -Command`) and return stdout/stderr; each call is a fresh pwsh process. Pass `description` before `command`.',
    'Windows: native paths (`C:\\...`); env vars as `$env:NAME` (`$env:DSH_*` = harness facts). This is PowerShell, not cmd: no `&&`/`||`, join with `;`. Before a delete or move, verify the resolved absolute target is intended; never a path you have not checked.',
    'A blocked file op reports `[sandbox: file access denied under <mode> mode]`: do not retry another way. In the Windows sandbox read-only pwsh is ConstrainedLanguage while workspace-write is FullLanguage: read-only must stick to cmdlets and core types (`[string]`, `[regex]`), because .NET static calls (`[System.IO.*]::`, `[math]::`), `Add-Type`, COM and reflection fail with "only core types". Both confined modes lack named pipes: Node `child_process` with default `stdio:\'pipe\'` fails EPERM, so escalate once or restructure; `stdio:\'inherit\'`/`\'ignore\'` work.',
    'Args: `command`; `description` (5-10 words, shown in the UI); `workdir` (default: session workspace); `timeoutMs` (on expiry it moves to the background); `run_in_background: true` returns a job id with no timeout — collect with `job_output`, stop with `job_kill`. Use it up front for long commands.',
  ].join('\n\n'),

  subagent: [
    'Delegate a self-contained task to a subagent — a separate agent with its own context — to offload focused, independent work so it does not consume this conversation\'s context. You receive its result, not its intermediate steps.',
    'It is independently managed: the call returns its name immediately, and if you are still online a completion notice carrying the final answer arrives when it finishes (unless the child messaged you first). `send_message` steers it while running or continues it afterwards.',
    'Args: `description` (3-5 words, for display, in the language of the request); `name` (optional, unique among the subagents you create: lower-case letters, digits and hyphens, starting with a letter, at most 32 chars, `lead` reserved; defaults to `agent-1`, `agent-2`, ...); `prompt` (the complete, self-contained task — it does not share this conversation, so include everything it needs); `provider`/`model` only if the task needs another model.',
  ].join('\n\n'),

  subagent_fork: [
    'Delegate a task to a subagent that inherits this conversation: a child agent seeded with all completed turns so far (it does not see the current in-flight turn). Use it when the subtask builds on this conversation\'s context and should not re-derive it in this context.',
    'Same contract as `subagent`: you receive its result, not its steps; it starts independently managed and returns its name immediately; `send_message` steers it while running or continues it after it finishes.',
    'Args: `description` (3-5 words); `name` (optional, same naming rules as `subagent`); `prompt` — build freely on the inherited turns and state only what is new.',
  ].join('\n\n'),

  ask_user_question: [
    'Ask the user a concise question when you need confirmation, a choice, or missing information before proceeding. Questions to the user go through this tool; do not ask in prose and stop. An answer item with empty `selected` and no `custom` means the user skipped it: continue without it, do not ask again, and do not treat the skip as permission.',
    'Args: `questions` — array of `{ id, question, header?, options?, multi_select? }`. `header` is a short heading such as "Confirm"; `options` are optional choices to show, and if you recommend one, put it first and append " (Recommended)" to its label; `multi_select` allows more than one option and defaults to false.',
  ].join('\n\n'),

  edit: [
    'Edit an existing UTF-8 text file by replacing literal text. Provide `file_path` before `old_string` and `new_string`.',
    '`new_string` is the literal replacement; an empty string deletes the match. `replace_all` defaults to false, and when false `old_string` must appear exactly once.',
    '`sandbox_permissions` names the narrowest wider mode for a one-shot retry of the exact operation the sandbox just denied; that retry asks the user for approval, and `justification` is required with it — one sentence, in the user\'s language, on why this operation needs wider access.',
  ].join('\n\n'),

  present: [
    'Declare existing files as final deliverables. Hosts may show them only after your turn ends, so call it once the files are final; if the user must review them earlier, link them in your message instead. Use it when a separate file helps (especially Office documents, spreadsheets and slide decks); prefer your final response otherwise.',
    '`files`: usually the 1-2 most important deliverables, at most 4 per call, each `{ path, description }`; `path` resolves against the session working directory.',
  ].join('\n\n'),

  update_goal: [
    'Update the current goal. `get_goal` returns the goal, including the `id` and `revision` this call requires.',
    '`edit`, `pause` and `resume` need a direct top-level human request. `complete` and `blocked` are also allowed during an automatic continuation; `blocked` is rejected before the minimum round count.',
    'Args: `action`; `objective` (replacement goal, `edit` only); `max_goal_rounds` (replacement cap, `edit` only); `blocked_reason` (required with `blocked`: the concrete condition that persisted across rounds).',
  ].join('\n\n'),

  list_agents: [
    'List your subagent tree: root and all reachable continuable descendants, including yourself. Shared capacity reports running/limit; do not spawn more when capacity is limited.',
    'A descendant\'s name is its path from the root (`reviewer/checker`). `running` = working, `inactive` = no turn executing (neither proves done/success/failure); `corrupt`/`unsupported`/`unavailable` = its own descendants unreadable, row still messageable. Use `send_message` to continue it.',
  ].join('\n\n'),
};

/**
 * Replace one definition's description with its slim counterpart.
 *
 * @param definition - a visible tool definition.
 * @returns a shallow copy carrying the slim description, or the *same*
 *   reference when the name is absent, the entry is unusable, the definition is
 *   not an object, or slimming is switched off.
 *
 * The registry's own definition object is never mutated: `code_tools_describe`
 * and the discovery tools keep reporting the full text, and the model-facing
 * catalog is the only surface that changes.
 */
export function slimDefinition(definition) {
  try {
    if (!isDescSlimEnabled()) return definition;
    if (definition === null || typeof definition !== 'object') return definition;

    const slimDesc = SLIM_DESCRIPTIONS[definition.name];
    const slimParams = SLIM_PARAMS[definition.name];
    if (!slimDesc && !slimParams) return definition;

    let next = definition;
    if (
      typeof slimDesc === 'string' &&
      slimDesc.length > 0 &&
      typeof definition.description === 'string' &&
      definition.description.length > 0
    ) {
      next = { ...next, description: slimDesc };
    }

    // 只替换 properties 里的 description 文本；type / required / enum 等结构原样保留，
    // 参数增减或约束变化都不允许发生在这里。
    if (slimParams) {
      const parameters = definition.parameters;
      const properties = parameters?.properties;
      if (parameters && typeof parameters === 'object' && properties && typeof properties === 'object') {
        const cloned = { ...properties };
        let changed = false;
        for (const [key, text] of Object.entries(slimParams)) {
          const original = properties[key];
          if (original && typeof original === 'object' && typeof original.description === 'string') {
            cloned[key] = { ...original, description: text };
            changed = true;
          }
        }
        if (changed) next = { ...next, parameters: { ...parameters, properties: cloned } };
      }
    }
    return next;
  } catch {
    /* a hostile definition must never break request assembly */
    return definition;
  }
}

/**
 * 参数说明的覆盖表：只压说明文字，不动 type / required / enum / 结构。
 *
 * 实测工具面 14,741 字符里 parameters 占 9,090（61.7%），描述侧已无可削空间，
 * 参数说明因此成为唯一剩下的合法削减对象。每一条都必须保留调用所需的语义
 * （必填关系、约束、默认值），只是把复述与举例压掉。
 */
export const SLIM_PARAMS = {
  pwsh: {
    description: '5-10 words, active voice, shown in the UI.',
    timeoutMs: 'Timeout ms; defaults apply; on expiry it becomes a background job.',
    workdir: 'Working dir; defaults to the session workspace.',
    run_in_background: 'Run in background and return a job id; no timeout applies.',
    sandbox_permissions: 'Narrowest wider mode for a one-shot retry of the denied command.',
    justification: 'Required with sandbox_permissions: one sentence on why wider access is needed.',
  },
  subagent: {
    description: "3-5 words for display, in the user's language.",
    name: 'Optional unique name: lower-case letters, digits, hyphens; starts with a letter; <=32 chars; `lead` is reserved.',
    prompt: 'Complete, self-contained task; the subagent shares none of this conversation.',
    provider: 'Provider id; requires `model`. Omit to use the current model and effort.',
    model: 'Model id within that provider; requires `provider`.',
    reasoning_effort: "Effort id; requires `provider` and `model`. Omit for the model's default.",
  },
};

/**
 * Apply {@link slimDefinition} across one model-facing definition list.
 *
 * Non-array input is returned untouched, so a caller that passes nothing gets
 * nothing rather than an exception.
 */
export function slimDefinitions(definitions) {
  try {
    if (!isDescSlimEnabled()) return definitions;
    if (!Array.isArray(definitions)) return definitions;
    return definitions.map((definition) => slimDefinition(definition));
  } catch {
    return definitions;
  }
}
