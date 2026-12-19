import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createPlan } from '../domain.js'
import { JingweiJournal, resolveJournalFile } from '../journal.js'

async function withTemp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-journal-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function makePlan(id) {
  return createPlan({
    id, title: `目标 ${id}`, goal: 'journal replay check', repoPath: process.cwd(),
    nodes: [{ id: `${id}-node`, title: '计划节点', roleId: 'planner', acceptance: ['产出报告'] }],
  })
}

test('serializes concurrent appends, persists sequence and replays state after restart', async t => {
  const file = path.join(await withTemp(t), 'state', 'journal.jsonl')
  const journal = new JingweiJournal(file)
  assert.deepEqual(await journal.init(), { latestSeq: 0, eventCount: 0 })
  const plans = Array.from({ length: 20 }, (_, index) => makePlan(`plan-${index + 1}`))
  await Promise.all(plans.map(plan => journal.append('plan.created', { plan })))
  assert.equal(journal.latestSeq, 20)

  const firstPage = await journal.readAfter(0, 7)
  assert.deepEqual(firstPage.events.map(event => event.seq), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(firstPage.nextCursor, 7)
  assert.equal(firstPage.hasMore, true)

  const reopened = new JingweiJournal(file)
  assert.deepEqual(await reopened.init(), { latestSeq: 20, eventCount: 20 })
  const state = await reopened.replayState()
  assert.equal(state.lastSeq, 20)
  assert.equal(state.plans.length, 20)
  assert.equal((await reopened.readAfter(7, 500)).events[0].seq, 8)
})

test('drops an incomplete final line and continues with the next sequence', async t => {
  const file = path.join(await withTemp(t), 'journal.jsonl')
  const journal = new JingweiJournal(file)
  await journal.init()
  await journal.append('plan.created', { plan: makePlan('plan-good') })
  await appendFile(file, '{"schemaVersion":1,"seq":2,"type":"plan.created"', 'utf8')

  const recovered = new JingweiJournal(file)
  assert.equal((await recovered.init()).latestSeq, 1)
  const next = await recovered.append('plan.created', { plan: makePlan('plan-next') })
  assert.equal(next.seq, 2)
  const lines = (await readFile(file, 'utf8')).trim().split('\n')
  assert.equal(lines.length, 2)
  assert.deepEqual(lines.map(line => JSON.parse(line).seq), [1, 2])
})

test('fails closed on a malformed complete line and rejects unknown event types', async t => {
  const file = path.join(await withTemp(t), 'journal.jsonl')
  await writeFile(file, '{bad json}\n', 'utf8')
  await assert.rejects(() => new JingweiJournal(file).init(), /invalid JSON/)

  const empty = new JingweiJournal(path.join(await withTemp(t), 'empty.jsonl'))
  await empty.init()
  await assert.rejects(() => empty.append('unknown.event', {}), /unknown Jingwei event type/)
})

test('places the journal beside configured settings', () => {
  const directory = path.resolve('settings-path-fixture', 'state')
  assert.equal(
    resolveJournalFile({ settingsFile: path.join(directory, 'settings.json') }, {}, process.cwd()),
    path.join(directory, 'journal.jsonl'),
  )
  if (process.platform === 'win32') {
    assert.equal(
      resolveJournalFile({ settingsFile: 'D:\\state\\settings.json' }, {}, 'C:\\home'),
      path.join('D:\\state', 'journal.jsonl'),
    )
  }
})

test('replays an unresolved dispatch intent with its original request ID after restart', async t => {
  const file = path.join(await withTemp(t), 'journal.jsonl')
  const journal = new JingweiJournal(file)
  await journal.init()
  const plan = makePlan('plan-recover-intent')
  await journal.append('planning.requested', {
    requestId: 'planning-recover-1', ownerSessionId: 'session-owner',
    repoPath: process.cwd(), goal: 'restart recovery', routerSessionId: 'session-router',
  })
  await journal.append('plan.created', { plan })
  await journal.append('plan.approval.requested', { planId: plan.id })
  await journal.append('plan.approved', { planId: plan.id })
  await journal.append('node.dispatch.intent', {
    planId: plan.id, nodeId: 'plan-recover-intent-node', attempt: 1,
    requestId: 'jingwei-dispatch-recover-1', workerSessionId: 'session-planner',
  })

  const reopened = new JingweiJournal(file)
  await reopened.init()
  const state = await reopened.replayState()
  assert.equal(state.planningRequests[0].ownerSessionId, 'session-owner')
  assert.equal(state.planningRequests[0].taskId, '')
  assert.equal(state.plans[0].nodes[0].status, 'queued')
  assert.equal(state.plans[0].nodes[0].dispatchIntent.requestId, 'jingwei-dispatch-recover-1')
})

test('replays completion result and external cursor from one journal event', async t => {
  const file = path.join(await withTemp(t), 'journal.jsonl')
  const journal = new JingweiJournal(file)
  await journal.init()
  const plan = makePlan('plan-recover-result')
  await journal.append('plan.created', { plan })
  await journal.append('plan.approval.requested', { planId: plan.id })
  await journal.append('plan.approved', { planId: plan.id })
  await journal.append('node.dispatch.intent', {
    planId: plan.id, nodeId: 'plan-recover-result-node', attempt: 1,
    requestId: 'jingwei-dispatch-result-1', workerSessionId: 'session-planner',
  })
  await journal.append('node.task.linked', {
    planId: plan.id, nodeId: 'plan-recover-result-node', attempt: 1,
    requestId: 'jingwei-dispatch-result-1', taskId: 'collab-result-1',
  })
  await journal.append('task.event.applied', {
    sourceSeq: 1,
    taskEvent: { seq: 1, taskId: 'collab-result-1', type: 'task.completed', at: '2026-12-16T12:00:00.000Z', data: {} },
    taskResult: {
      summary: '完成的结果', changedFiles: [], openIssues: [],
      artifacts: [{ kind: 'report', title: '验收报告', path: 'artifacts/report.md' }], checks: [],
    },
  })

  const reopened = new JingweiJournal(file)
  await reopened.init()
  const state = await reopened.replayState()
  assert.equal(state.taskEventCursor, 1)
  assert.equal(state.plans[0].nodes[0].status, 'done')
  assert.equal(state.plans[0].nodes[0].result.summary, '完成的结果')
  assert.equal(state.plans[0].nodes[0].result.artifacts[0].path, 'artifacts/report.md')
})

test('reads a high-cursor journal page without scanning earlier entries', async t => {
  const file = path.join(await withTemp(t), 'journal.jsonl')
  const count = 2000
  const lines = Array.from({ length: count }, (_, index) => JSON.stringify({
    schemaVersion: 1,
    seq: index + 1,
    type: 'task.event.skipped',
    at: '2026-12-19T00:00:00.000Z',
    data: { sourceSeq: index + 1, taskId: `unlinked-${index + 1}` },
  }))
  await writeFile(file, lines.join('\n') + '\n', 'utf8')
  const journal = new JingweiJournal(file)
  await journal.init()

  const originals = { filter: Array.prototype.filter, some: Array.prototype.some }
  let inspected = 0
  const wraps = method => function (predicate, ...args) {
    const isJournal = this.length === count && this[0]?.schemaVersion === 1 && this[0]?.type === 'task.event.skipped'
    if (!isJournal) return originals[method].call(this, predicate, ...args)
    return originals[method].call(this, (...values) => {
      inspected++
      return predicate(...values)
    }, ...args)
  }
  Array.prototype.filter = wraps('filter')
  Array.prototype.some = wraps('some')
  let page
  try {
    page = await journal.readAfter(1990, 5)
  } finally {
    Array.prototype.filter = originals.filter
    Array.prototype.some = originals.some
  }

  assert.deepEqual(page.events.map(event => event.seq), [1991, 1992, 1993, 1994, 1995])
  assert.equal(page.nextCursor, 1995)
  assert.equal(page.latestSeq, count)
  assert.equal(page.hasMore, true)
  assert.ok(inspected <= 10, `bounded page lookup should inspect only page-sized data, saw ${inspected} journal entries`)
})
