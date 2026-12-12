// node docs/experiments/cafe/summarize.mjs path/to/calls.jsonl > timeline.md
import { readFileSync } from 'node:fs'

const rows = readFileSync(process.argv[2], 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line))
const cell = value => String(value ?? '').replaceAll('|', '\\|').replace(/[\r\n]/g, ' ')
console.log('# 咖啡店调用索引\n')
console.log('共 ' + rows.length + ' 次调用。序号对应原始日志行号。状态取自接口返回，最终验收需检查原始证据。\n')
console.log('| 序号 | 工具 | 操作 | 对象或目标 | 返回值 |')
console.log('|---:|---|---|---|---|')
for (const [index, {q, r, error}] of rows.entries()) {
  const a = q.arguments ?? {}
  const op = a.skill ?? a.interaction?.action ?? a.request?.operation ?? a.operations?.map(o => o.type).join(', ')
  const args = a.args ?? a.interaction ?? a.request ?? a.model ?? a
  const targets = [args.actorId ?? args.actor, args.instanceId ?? args.targetId ?? args.target ?? args.supportId ?? args.id]
  const status = r.code ?? r.state ?? r.status ?? r.value?.status ?? (error ? 'error' : '已返回')
  console.log('| ' + [index + 1, q.name, op, targets.filter(Boolean).join(' → '), status].map(cell).join(' | ') + ' |')
}
