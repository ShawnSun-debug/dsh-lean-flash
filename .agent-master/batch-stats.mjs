// 只读调研脚本：统计会话里「一条 assistant 消息携带几个 tool-call」。
// 用法: node batch-stats.mjs [sessionsRoot] [outJson]
// 数据源: C:\Users\charl\.dsh\sessions\**\session.v4.jsonl.zstd (zstd 压缩 JSONL)
// 只读，不写仓库源码。
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const root = process.argv[2] ?? 'C:\\Users\\charl\\.dsh\\sessions'
const outJson = process.argv[3] ?? null

/** 递归找 session.v4.jsonl.zstd */
function findSessions(dir, acc = []) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return acc }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) findSessions(p, acc)
    else if (e.isFile() && e.name.endsWith('.jsonl.zstd')) acc.push(p)
  }
  return acc
}

const files = findSessions(root)

// 直方图: 每条 assistant/message 携带的 tool-call 数量 -> 消息条数
const hist = new Map()
let assistantMessages = 0
let toolCallBlocks = 0
let filesRead = 0
let filesFailed = 0
let unparsableLines = 0
let messagesWithCalls = 0
const byPreset = new Map() // preset -> { messages, withCalls, multi, calls }
const multiSamples = []

function bucket(preset, calls) {
  let b = byPreset.get(preset)
  if (!b) { b = { messages: 0, withCalls: 0, multi: 0, calls: 0 }; byPreset.set(preset, b) }
  b.messages++
  b.calls += calls
  if (calls > 0) b.withCalls++
  if (calls >= 2) b.multi++
  return b
}

for (const file of files) {
  let text
  try {
    text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8')
    filesRead++
  } catch {
    filesFailed++
    continue
  }
  let preset = 'unknown'
  for (const line of text.split('\n')) {
    if (line.length === 0) continue
    let o
    try { o = JSON.parse(line) } catch { unparsableLines++; continue }
    if (o.type === 'session' && typeof o.agentPreset === 'string') { preset = o.agentPreset; continue }
    if (o.type !== 'assistant/message') continue
    const content = o.data?.message?.content
    if (!Array.isArray(content)) continue
    const n = content.reduce((c, b) => c + (b && b.type === 'tool-call' ? 1 : 0), 0)
    assistantMessages++
    toolCallBlocks += n
    if (n > 0) messagesWithCalls++
    hist.set(n, (hist.get(n) ?? 0) + 1)
    const b = bucket(preset, n)
    if (n >= 2 && multiSamples.length < 5) {
      multiSamples.push({ file: path.basename(path.dirname(file)), preset, calls: n })
    }
  }
  text = null
}

const dist = [...hist.entries()].sort((a, b) => a[0] - b[0])
const multiMessages = dist.filter(([k]) => k >= 2).reduce((s, [, v]) => s + v, 0)
const tables = [...byPreset.entries()].sort((a, b) => b[1].messages - a[1].messages)

console.log('files total   :', files.length)
console.log('files read    :', filesRead, ' failed:', filesFailed)
console.log('bad json lines:', unparsableLines)
console.log('assistant msgs:', assistantMessages)
console.log('msg w/ calls  :', messagesWithCalls)
console.log('tool-call blks:', toolCallBlocks)
console.log('msgs with >=2 :', multiMessages)
console.log('ratio >=2     :', assistantMessages ? (multiMessages / assistantMessages * 100).toFixed(2) + '%' : 'n/a')
console.log('ratio >=2 (of msgs with >=1 call):', messagesWithCalls ? (multiMessages / messagesWithCalls * 100).toFixed(2) + '%' : 'n/a')
console.log('avg calls/msg :', assistantMessages ? (toolCallBlocks / assistantMessages).toFixed(3) : 'n/a')
console.log('avg calls/msg(with calls):', messagesWithCalls ? (toolCallBlocks / messagesWithCalls).toFixed(3) : 'n/a')
console.log('\ndistribution (calls per assistant message):')
for (const [k, v] of dist) console.log(`  ${k} call(s): ${v}  (${(v / assistantMessages * 100).toFixed(2)}%)`)
console.log('\nby preset (top):')
for (const [p, b] of tables) {
  console.log(`  ${p}: msgs=${b.messages} withCalls=${b.withCalls} multi=${b.multi} calls=${b.calls} avg=${(b.calls / b.messages).toFixed(3)}`)
}
if (multiSamples.length) console.log('\nmulti samples:', JSON.stringify(multiSamples))

if (outJson) {
  fs.writeFileSync(outJson, JSON.stringify({
    root, filesTotal: files.length, filesRead, filesFailed, unparsableLines,
    assistantMessages, messagesWithCalls, toolCallBlocks, multiMessages,
    distribution: dist, byPreset: tables, multiSamples,
  }, null, 2), 'utf8')
  console.log('\nwrote', outJson)
}
