import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createPlan } from '../domain.js'
import { JingweiJournal } from '../journal.js'
import { createJingweiRuntime } from '../runtime.js'
import { defaultSettings, saveSettings } from '../settings.js'

function fakeSessionCollab() {
  const calls = { ensure: [], delegate: [], replay: [], getTask: [] }
  const agents = new Map()
  const events = []
  const tasks = new Map()
  const requestIds = new Map()
  let nextTask = 1
  let failNextDelegate = false

  const service = {
    sessionApi: {
      version: 1,
      roleSessions: {
        ensure: async request => {
          calls.ensure.push(request)
          const sessionId = `session-${request.roleId}`
          agents.set(sessionId, { id: sessionId, session: { id: sessionId, header: { id: sessionId, cwd: request.config.repoPath } } })
          return { roleId: request.roleId, sessionId }
        },
        restore: async () => [],
      },
      taskEvents: {
        replay: async request => {
          calls.replay.push(request)
          const page = events.filter(event => event.seq > request.after).slice(0, request.limit)
          const lastSeq = events.at(-1)?.seq ?? 0
          const hasMore = events.some(event => event.seq > (page.at(-1)?.seq ?? request.after))
          return {
            events: structuredClone(page),
            after: request.after,
            nextCursor: hasMore ? page.at(-1).seq : lastSeq,
            latestSeq: lastSeq,
            hasMore,
          }
        },
      },
    },
    tools: {
      delegate: async (request, exec) => {
        calls.delegate.push({ request: structuredClone(request), exec })
        if (failNextDelegate) {
          failNextDelegate = false
          throw new Error('simulated ambiguous delegate failure')
        }
        let taskId = requestIds.get(request.requestId)
        if (!taskId) {
          taskId = `collab-task-${nextTask++}`
          requestIds.set(request.requestId, taskId)
          tasks.set(taskId, { id: taskId, status: 'queued', result: null })
        }
        return { taskId }
      },
    },
    getTask: async taskId => {
      calls.getTask.push(taskId)
      const task = tasks.get(taskId)
      return task ? structuredClone(task) : null
    },
  }

  return {
    service,
    calls,
    agents,
    complete(taskId, result = { summary: 'completed', changedFiles: [], openIssues: [], artifacts: [], checks: [] }) {
      tasks.set(taskId, { id: taskId, status: 'completed', result: structuredClone(result) })
      events.push({ seq: events.length + 1, taskId, type: 'task.completed', at: new Date().toISOString(), data: {} })
    },
    event(taskId, type, data = {}) {
      events.push({ seq: events.length + 1, taskId, type, at: new Date().toISOString(), data })
    },
    failNext() { failNextDelegate = true },
  }
}

async function startRuntime(t, fake, { settingsFile, journalFile, settings, journalEvents } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-orchestrator-'))
  const config = {
    settingsFile: settingsFile ?? path.join(dir, 'settings.json'),
    journalFile: journalFile ?? path.join(dir, 'journal.jsonl'),
  }
  if (!settingsFile) {
    const initial = settings ?? defaultSettings()
    initial.repoPath = process.cwd()
    initial.pollIntervalMs = 60_000
    await saveSettings(config.settingsFile, initial)
  }
  if (journalEvents) await writeFile(config.journalFile, journalEvents.map((event, index) => JSON.stringify({
    schemaVersion: 1, seq: index + 1, at: '2026-12-18T12:00:00.000Z', ...event,
  }) + '\n').join(''), 'utf8')
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: id => fake.agents.get(id) }
      if (name === 'sessionController') return { resolveAgent: id => fake.agents.get(id) }
      if (name === 'sessionCollab') return fake.service
      return undefined
    },
  }
  const runtime = createJingweiRuntime(ctx, config, {
    sessionCollab: fake.service,
    runGate: async () => ({ status: 'passed', summary: 'fake gate passed' }),
  })
  await runtime.ready
  t.after(async () => {
    await runtime.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  return { runtime, config, dir }
}

function ownerExec(id = 'session-owner') {
  return { agent: { id, session: { id, origin: 'main', header: { id, cwd: process.cwd() } } } }
}

function plan(id, nodes, repoPath = process.cwd()) {
  return createPlan({ id, title: `计划 ${id}`, goal: `验收 ${id}`, repoPath, nodes })
}

async function requestAndSubmit(runtime, fake, requestId, inputPlan) {
  const owner = ownerExec()
  const request = await runtime.requestPlan({ requestId, goal: inputPlan.goal }, owner)
  const router = fake.agents.get(request.routerSessionId)
  await runtime.submitPlan({ requestId, plan: inputPlan }, { agent: router })
  return { owner, request, router }
}

test('routes owner planning to a read-only Router and accepts submissions only from its role receipt', async t => {
  const fake = fakeSessionCollab()
  const { runtime } = await startRuntime(t, fake)
  const exec = ownerExec()
  const request = await runtime.requestPlan({ requestId: 'request-router', goal: '规划一个可验收节点' }, exec)
  const delegated = fake.calls.delegate[0]

  assert.equal(request.taskId, 'collab-task-1')
  assert.equal(delegated.request.targetSessionId, 'session-router')
  assert.equal(delegated.request.accessMode, 'read')
  assert.deepEqual(delegated.request.writeScopes, [])
  assert.strictEqual(delegated.exec, exec)
  assert.equal(fake.calls.ensure[0].roleId, 'router')
  assert.equal(fake.calls.ensure[0].config.accessMode, 'read')
  assert.deepEqual(fake.calls.ensure[0].config.writeScopes, [])
  assert.equal((await runtime.requestPlan({ requestId: 'request-router', goal: '规划一个可验收节点' }, exec)).taskId, request.taskId)
  assert.equal(fake.calls.delegate.length, 1)

  const inputPlan = plan('router-submission', [{ id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] }])
  inputPlan.status = 'active'
  inputPlan.nodes[0].status = 'ready'
  await assert.rejects(() => runtime.submitPlan({ requestId: request.requestId, plan: inputPlan }, exec), /assigned Router session/)
  await runtime.submitPlan({ requestId: request.requestId, plan: inputPlan }, { agent: fake.agents.get('session-router') })
  assert.equal((await runtime.snapshot({ sourceSessionId: 'session-owner' })).plans[0].status, 'awaitingApproval')
})

test('keeps approval owner-only and dispatches one scoped Worker at a time', async t => {
  const fake = fakeSessionCollab()
  const settings = defaultSettings()
  const implementer = settings.roles.find(role => role.id === 'implementer')
  implementer.accessMode = 'write'
  implementer.writeScopes = ['src']
  const { runtime } = await startRuntime(t, fake, { settings })
  const inputPlan = plan('plan-serial', [
    { id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] },
    { id: 'node-b', title: '节点 B', roleId: 'tester', acceptance: ['检查 B'] },
  ])
  const { owner, request } = await requestAndSubmit(runtime, fake, 'request-serial', inputPlan)

  await assert.rejects(() => runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'bad-owner' }, { kind: 'human', sessionId: 'session-other' }), /plan owner/)
  await assert.rejects(() => runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'fake-human' }, { kind: 'human', sessionId: request.routerSessionId }), /role sessions/)
  await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-serial' }, { kind: 'human', sessionId: owner.agent.id })
  await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-serial-retry' }, { kind: 'human', sessionId: owner.agent.id })

  assert.equal(fake.calls.delegate.length, 2)
  assert.equal((await runtime.getSnapshot()).approvalDecisions.length, 1)
  const worker = fake.calls.delegate[1]
  assert.equal(worker.request.targetSessionId, 'session-implementer')
  assert.equal(worker.request.accessMode, 'write')
  assert.deepEqual(worker.request.writeScopes, ['src'])
  assert.equal(worker.exec.agent.id, request.routerSessionId)
  assert.equal((await runtime.getSnapshot()).plans[0].nodes.filter(node => ['queued', 'running', 'awaitingGate'].includes(node.status)).length, 1)
  await runtime.dispatchReady()
  assert.equal(fake.calls.delegate.length, 2)

  const changedRepo = await runtime.getSettings()
  changedRepo.repoPath = path.join(changedRepo.repoPath, 'moved')
  await assert.rejects(() => runtime.updateSettings(changedRepo), /cannot change while a plan is active/)
  const changedScope = await runtime.getSettings()
  const tester = changedScope.roles.find(role => role.id === 'tester')
  tester.accessMode = 'write'
  tester.writeScopes = ['tests']
  await assert.rejects(() => runtime.updateSettings(changedScope), /cannot change while a plan is active/)
})

test('applies the global task cursor, fetches full completion results, then dispatches the next node', async t => {
  const fake = fakeSessionCollab()
  const { runtime, config } = await startRuntime(t, fake)
  const inputPlan = plan('plan-cursor', [
    { id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] },
    { id: 'node-b', title: '节点 B', roleId: 'tester', dependsOn: ['node-a'], acceptance: ['检查 B'] },
  ])
  await requestAndSubmit(runtime, fake, 'request-cursor', inputPlan)
  await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-cursor' }, { kind: 'human', sessionId: 'session-owner' })
  const firstTaskId = fake.calls.delegate[1].request.requestId
    ? (await runtime.getSnapshot()).plans[0].nodes[0].collabTaskId
    : undefined

  fake.event('unrelated-task', 'task.progress', { phase: 'other', summary: 'unrelated task' })
  fake.complete(firstTaskId, {
    summary: '节点 A 完成', changedFiles: ['src/a.js'], openIssues: [],
    artifacts: [{ kind: 'file', path: 'src/a.js' }], checks: [{ name: 'unit', status: 'passed', exitCode: 0 }],
  })
  const snapshot = await runtime.poll()
  const planState = snapshot.plans[0]
  assert.equal(snapshot.taskEventCursor, 2)
  assert.equal(planState.nodes[0].status, 'done')
  assert.deepEqual(planState.nodes[0].result.changedFiles, ['src/a.js'])
  assert.equal(planState.nodes[1].status, 'running')
  assert.deepEqual(fake.calls.getTask, [firstTaskId])
  assert.equal(fake.calls.delegate.length, 3)

  const journal = new JingweiJournal(config.journalFile)
  await journal.init()
  const events = (await journal.readAfter(0, 500)).events
  assert.ok(events.some(event => event.type === 'task.event.skipped' && event.data.sourceSeq === 1))
  assert.ok(events.some(event => event.type === 'task.event.applied' && event.data.sourceSeq === 2
    && event.data.taskResult.summary === '节点 A 完成'))
})

test('replays an unlinked dispatch intent with the exact request ID after restart', async t => {
  const fake = fakeSessionCollab()
  const { runtime: firstRuntime, config, dir } = await startRuntime(t, fake)
  const inputPlan = plan('plan-restart', [{ id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] }])
  await requestAndSubmit(firstRuntime, fake, 'request-restart', inputPlan)
  fake.failNext()
  await assert.rejects(
    () => firstRuntime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-restart' }, { kind: 'human', sessionId: 'session-owner' }),
    /simulated ambiguous delegate failure/,
  )
  const firstIntentId = fake.calls.delegate.at(-1).request.requestId
  await firstRuntime.dispose()

  const ctx = {
    get(name) {
      if (name === 'agents') return { get: id => fake.agents.get(id) }
      if (name === 'sessionController') return { resolveAgent: id => fake.agents.get(id) }
      if (name === 'sessionCollab') return fake.service
      return undefined
    },
  }
  const restarted = createJingweiRuntime(ctx, config, { sessionCollab: fake.service })
  await restarted.ready
  t.after(async () => {
    await restarted.dispose()
    await rm(dir, { recursive: true, force: true })
  })

  assert.equal(fake.calls.delegate.at(-1).request.requestId, firstIntentId)
  assert.equal(fake.calls.delegate.at(-1).request.targetSessionId, 'session-implementer')
  assert.equal((await restarted.getSnapshot()).plans[0].nodes[0].status, 'running')
})

test('delivery-unknown stops automatic retries and requires owner-confirmed recovery', async t => {
  const fake = fakeSessionCollab()
  const { runtime } = await startRuntime(t, fake)
  const inputPlan = plan('plan-unknown', [{ id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] }])
  await requestAndSubmit(runtime, fake, 'request-unknown', inputPlan)
  await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-unknown' }, { kind: 'human', sessionId: 'session-owner' })
  const before = fake.calls.delegate[1].request
  const taskId = (await runtime.getSnapshot()).plans[0].nodes[0].collabTaskId
  fake.event(taskId, 'task.delivery-unknown', { reason: 'target status unknown' })
  await runtime.poll()
  await runtime.poll()
  assert.equal((await runtime.getSnapshot()).plans[0].nodes[0].status, 'blocked')
  assert.equal(fake.calls.delegate.length, 2)

  await assert.rejects(() => runtime.recoverNode({ planId: inputPlan.id, nodeId: 'node-a', action: 'retry' }, { kind: 'human', sessionId: 'session-owner' }), /confirmedSafe/)
  await assert.rejects(() => runtime.recoverNode({ planId: inputPlan.id, nodeId: 'node-a', action: 'retry', confirmedSafe: true }, { kind: 'human', sessionId: 'session-other' }), /plan owner/)
  await runtime.recoverNode({ planId: inputPlan.id, nodeId: 'node-a', action: 'retry', confirmedSafe: true }, { kind: 'human', sessionId: 'session-owner' })

  const after = fake.calls.delegate.at(-1).request
  assert.equal(fake.calls.delegate.length, 3)
  assert.equal(after.targetSessionId, before.targetSessionId)
  assert.notEqual(after.requestId, before.requestId)
})

test('holds final approval across restart and keeps execution settings locked', async t => {
  const fake = fakeSessionCollab()
  const settings = defaultSettings()
  settings.requireFinalApproval = true
  const { runtime, config } = await startRuntime(t, fake, { settings })
  const inputPlan = plan('plan-final-runtime', [{ id: 'node-final', title: '节点最终', roleId: 'implementer', acceptance: ['完成'] }])
  const { owner } = await requestAndSubmit(runtime, fake, 'request-final-runtime', inputPlan)
  await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-final-runtime', phase: 'initial' }, { kind: 'human', sessionId: owner.agent.id })
  const taskId = (await runtime.getSnapshot()).plans[0].nodes[0].collabTaskId
  fake.complete(taskId)
  await runtime.poll()
  assert.equal((await runtime.getSnapshot()).plans[0].status, 'awaitingFinalApproval')
  const changed = await runtime.getSettings()
  changed.maxAttempts = 5
  await assert.rejects(() => runtime.updateSettings(changed), /cannot change while a plan is active/)

  const restarted = createJingweiRuntime({
    get(name) {
      if (name === 'agents') return { get: id => fake.agents.get(id) }
      if (name === 'sessionController') return { resolveAgent: id => fake.agents.get(id) }
      if (name === 'sessionCollab') return fake.service
      return undefined
    },
  }, config, { sessionCollab: fake.service, runGate: async () => ({ status: 'passed', summary: 'fake gate passed' }) })
  await restarted.ready
  t.after(async () => { await restarted.dispose(); await rm(config.settingsFile ? path.dirname(config.settingsFile) : '', { recursive: true, force: true }) })
  const waiting = await restarted.getSnapshot()
  assert.equal(waiting.plans[0].status, 'awaitingFinalApproval')
  assert.equal(waiting.configurationLocked, true)
  await restarted.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'legacy-missing-phase' }, { kind: 'human', sessionId: owner.agent.id })
  assert.equal((await restarted.getSnapshot()).plans[0].status, 'awaitingFinalApproval')
  assert.equal((await restarted.getSnapshot()).finalApprovalDecisions.length, 0)
  await assert.rejects(() => restarted.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'bad-phase', phase: 'late' }, { kind: 'human', sessionId: owner.agent.id }), /phase must be initial or final/)
  await restarted.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'initial-late-retry', phase: 'initial' }, { kind: 'human', sessionId: owner.agent.id })
  assert.equal((await restarted.getSnapshot()).plans[0].status, 'awaitingFinalApproval')
  assert.equal((await restarted.getSnapshot()).finalApprovalDecisions.length, 0)
  assert.equal(fake.calls.delegate.length, 2)
  const afterRestartSettings = await restarted.getSettings()
  afterRestartSettings.maxAttempts = 6
  await assert.rejects(() => restarted.updateSettings(afterRestartSettings), /cannot change while a plan is active/)
  await assert.rejects(() => restarted.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'final-runtime-approve' }, { kind: 'human', sessionId: 'session-other' }), /plan owner/)
  await restarted.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'final-runtime-approve', phase: 'final' }, { kind: 'human', sessionId: owner.agent.id })
  assert.equal((await restarted.getSnapshot()).plans[0].status, 'completed')
  await restarted.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'final-runtime-retry-new-id', phase: 'final' }, { kind: 'human', sessionId: owner.agent.id })
  assert.equal((await restarted.getSnapshot()).finalApprovalDecisions.length, 1)
  await assert.rejects(() => restarted.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-final-runtime', phase: 'final' }, { kind: 'human', sessionId: owner.agent.id }), /decisionId.*stage|stage.*decisionId/i)
  await assert.rejects(() => restarted.decidePlan({ planId: inputPlan.id, decision: 'reject', decisionId: 'final-runtime-conflict' }, { kind: 'human', sessionId: owner.agent.id }), /conflicts with the recorded/)
  assert.equal(fake.calls.delegate.length, 2)
})


test('failed command gate reworks on the same Worker session', async t => {
  const fake = fakeSessionCollab()
  let runs = 0
  const { runtime } = await startRuntime(t, fake)
  runtime.dispose()
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-gate-'))
  const config = { settingsFile: path.join(dir, 'settings.json'), journalFile: path.join(dir, 'journal.jsonl') }
  const settings = defaultSettings()
  settings.repoPath = process.cwd()
  settings.pollIntervalMs = 60_000
  await saveSettings(config.settingsFile, settings)
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: id => fake.agents.get(id) }
      if (name === 'sessionCollab') return fake.service
      return undefined
    },
  }
  const gatedRuntime = createJingweiRuntime(ctx, config, {
    sessionCollab: fake.service,
    runGate: async () => ++runs === 1
      ? { status: 'failed', summary: 'first check failed' }
      : { status: 'passed', summary: 'second check passed' },
  })
  await gatedRuntime.ready
  t.after(async () => {
    await gatedRuntime.dispose()
    await rm(dir, { recursive: true, force: true })
  })
  const inputPlan = plan('plan-gate-rework', [{
    id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'],
    gates: [{ id: 'command-check', type: 'command', config: { checkId: 'check-a' } }],
  }])
  await requestAndSubmit(gatedRuntime, fake, 'request-gate-rework', inputPlan)
  await gatedRuntime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-gate-rework' }, { kind: 'human', sessionId: 'session-owner' })
  const firstRequest = fake.calls.delegate[1].request
  const firstTaskId = (await gatedRuntime.getSnapshot()).plans[0].nodes[0].collabTaskId
  fake.complete(firstTaskId)
  await gatedRuntime.poll()
  const snapshot = await gatedRuntime.getSnapshot()

  assert.equal(runs, 1)
  assert.equal(snapshot.plans[0].nodes[0].attempt, 2)
  assert.equal(snapshot.plans[0].nodes[0].status, 'running')
  assert.equal(fake.calls.delegate.length, 3)
  assert.equal(fake.calls.delegate.at(-1).request.targetSessionId, firstRequest.targetSessionId)
  assert.notEqual(fake.calls.delegate.at(-1).request.requestId, firstRequest.requestId)
})

test('event summaries stay owner-scoped and advance through sparse global journal pages', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-event-summary-'))
  const config = { settingsFile: path.join(dir, 'settings.json'), journalFile: path.join(dir, 'journal.jsonl') }
  const settings = defaultSettings()
  settings.repoPath = process.cwd()
  settings.pollIntervalMs = 60_000
  await saveSettings(config.settingsFile, settings)
  const journal = new JingweiJournal(config.journalFile)
  await journal.init()
  const planA = plan('event-plan-a', [{ id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] }])
  const planB = plan('event-plan-b', [{ id: 'node-b', title: '节点 B', roleId: 'implementer', acceptance: ['检查 B'] }])
  await journal.append('planning.requested', { requestId: 'event-request-a', ownerSessionId: 'session-owner-a', repoPath: process.cwd(), goal: 'OWNER_A_PRIVATE_GOAL', routerSessionId: 'session-router' })
  await journal.append('planning.requested', { requestId: 'event-request-b', ownerSessionId: 'session-owner-b', repoPath: process.cwd(), goal: 'OWNER_B_PRIVATE_GOAL', routerSessionId: 'session-router' })
  await journal.append('planning.submitted', { requestId: 'event-request-a', ownerSessionId: 'session-owner-a', plan: planA })
  await journal.append('planning.submitted', { requestId: 'event-request-b', ownerSessionId: 'session-owner-b', plan: planB })
  await journal.append('plan.approval.requested', { planId: planA.id })
  await journal.append('plan.approval.requested', { planId: planB.id })
  for (let index = 1; index <= 120; index++) {
    await journal.append('task.event.skipped', { sourceSeq: index, taskId: `unrelated-task-${index}`, reason: 'unrelated task event' })
  }
  await journal.append('plan.status.changed', {
    planId: planA.id, status: 'active', prompt: 'PRIVATE_PROMPT', commands: ['PRIVATE_COMMAND'], result: { secret: 'PRIVATE_RESULT' },
  })
  await journal.append('plan.status.changed', { planId: planB.id, status: 'active' })
  await journal.append('plan.status.changed', { planId: planA.id, status: 'blocked' })

  const fake = fakeSessionCollab()
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: id => fake.agents.get(id) }
      if (name === 'sessionCollab') return fake.service
      return undefined
    },
  }
  const runtime = createJingweiRuntime(ctx, config, { sessionCollab: fake.service, runGate: async () => ({ status: 'passed' }) })
  await runtime.ready
  t.after(async () => {
    await runtime.dispose()
    await rm(dir, { recursive: true, force: true })
  })

  const first = await runtime.eventSummary({ sourceSessionId: 'session-owner-a', planId: planA.id, after: 10, limit: 1 })
  assert.equal(first.events.length, 1)
  assert.equal(first.events[0].type, 'plan.status.changed')
  assert.equal(first.events[0].status, 'active')
  assert.equal(first.events[0].planId, planA.id)
  assert.equal(first.events[0].requestId, 'event-request-a')
  assert.ok(first.events[0].seq > 100)
  assert.equal(first.nextCursor, first.events[0].seq)
  assert.equal(first.latestSeq, journal.latestSeq)
  assert.equal(first.hasMore, true)
  assert.deepEqual(Object.keys(first.events[0]).sort(), ['at', 'planId', 'requestId', 'seq', 'status', 'type'])
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE_|event-plan-b|session-owner-b/)

  const second = await runtime.eventSummary({ sourceSessionId: 'session-owner-a', planId: planA.id, after: first.nextCursor, limit: 1 })
  assert.equal(second.events.length, 1)
  assert.equal(second.events[0].status, 'blocked')
  assert.ok(second.events[0].seq > first.events[0].seq)
  assert.equal(second.nextCursor, second.latestSeq)
  assert.equal(second.hasMore, false)
  assert.deepEqual((await runtime.eventSummary({ sourceSessionId: 'session-owner-a', planId: planB.id })).events, [])
  await assert.rejects(runtime.eventSummary({ sourceSessionId: 'session-owner-a', after: -1 }), /after/)
  await assert.rejects(runtime.eventSummary({ sourceSessionId: 'session-owner-a', limit: 101 }), /limit/)
})

test('event summaries honor cursor boundaries and the initial watermark while appends race a read', async t => {
  const fake = fakeSessionCollab()
  const journalEvents = []
  for (let index = 1; index <= 101; index++) {
    const requestId = `boundary-request-${index}`
    journalEvents.push({ type: 'planning.requested', data: {
      requestId, ownerSessionId: 'session-boundary', repoPath: process.cwd(), goal: `goal-${index}`, routerSessionId: 'session-router',
    } })
    journalEvents.push({ type: 'planning.task.linked', data: { requestId, taskId: `boundary-task-${index}` } })
  }
  const { runtime, config } = await startRuntime(t, fake, { journalEvents })
  const first = await runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 0, limit: 1 })
  assert.deepEqual(first.events.map(event => event.seq), [1])
  assert.equal(first.nextCursor, 1)
  const edgeCursors = []
  for (const after of [1, 99, 100, 101]) {
    const page = await runtime.eventSummary({ sourceSessionId: 'session-boundary', after, limit: 1 })
    edgeCursors.push(page.events[0].seq)
  }
  assert.deepEqual(edgeCursors, [2, 100, 101, 102])

  const page99 = await runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 0, limit: 99 })
  assert.equal(page99.events.length, 99)
  assert.equal(page99.nextCursor, 99)
  const page100 = await runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 0, limit: 100 })
  assert.equal(page100.events.length, 100)
  assert.equal(page100.nextCursor, 100)
  assert.equal(page100.hasMore, true)
  await assert.rejects(runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 0, limit: 101 }), /limit/)
  const last = await runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 201, limit: 100 })
  assert.deepEqual(last.events.map(event => event.seq), [202])
  assert.equal(last.nextCursor, 202)
  assert.equal(last.hasMore, false)
  const empty = await runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 202, limit: 100 })
  assert.deepEqual(empty.events, [])
  assert.equal(empty.nextCursor, 202)
  await assert.rejects(runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 203, limit: 1 }), /after/)

  const appendJournal = new JingweiJournal(config.journalFile)
  await appendJournal.init()
  const originalReadAfter = JingweiJournal.prototype.readAfter
  let appended = false
  t.mock.method(JingweiJournal.prototype, 'readAfter', async function (...args) {
    const page = await originalReadAfter.apply(this, args)
    if (!appended) {
      appended = true
      await appendJournal.append('planning.requested', {
        requestId: 'boundary-appended', ownerSessionId: 'session-boundary', repoPath: process.cwd(), goal: 'appended-after-start', routerSessionId: 'session-router',
      })
    }
    return page
  })
  const raced = await runtime.eventSummary({ sourceSessionId: 'session-boundary', after: 0, limit: 1 })
  assert.equal(raced.latestSeq, 202)
  assert.deepEqual(raced.events.map(event => event.seq), [1])
  assert.equal(appended, true)
})

test('event summaries advance empty pages by the bounded journal scan budget', async t => {
  const fake = fakeSessionCollab()
  const unrelated = Array.from({ length: 1100 }, (_, index) => ({
    type: 'task.event.skipped',
    data: { sourceSeq: index + 1, taskId: `unrelated-budget-${index}`, reason: 'not linked to Jingwei' },
  }))
  const { runtime } = await startRuntime(t, fake, { journalEvents: unrelated })

  const first = await runtime.eventSummary({ sourceSessionId: 'session-scan-budget', after: 0, limit: 50 })
  assert.deepEqual(first.events, [])
  assert.equal(first.nextCursor, 1000, 'the first empty page advances by exactly 1000 scanned events')
  assert.equal(first.latestSeq, 1100)
  assert.equal(first.hasMore, true)

  const second = await runtime.eventSummary({ sourceSessionId: 'session-scan-budget', after: first.nextCursor, limit: 50 })
  assert.deepEqual(second.events, [])
  assert.equal(second.nextCursor, 1100)
  assert.equal(second.hasMore, false)
})
test('plan-scoped event summaries exclude task events owned by another plan', async t => {
  const fake = fakeSessionCollab()
  const planA = plan('scope-plan-a', [{ id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] }])
  const planB = plan('scope-plan-b', [{ id: 'node-b', title: '节点 B', roleId: 'implementer', acceptance: ['检查 B'] }])
  const owner = 'session-scope-owner'
  const journalEvents = [
    { type: 'planning.requested', data: { requestId: 'scope-request-a', ownerSessionId: owner, repoPath: process.cwd(), goal: 'goal a', routerSessionId: 'session-router' } },
    { type: 'planning.task.linked', data: { requestId: 'scope-request-a', taskId: 'router-task-a' } },
    { type: 'planning.submitted', data: { requestId: 'scope-request-a', ownerSessionId: owner, plan: planA } },
    { type: 'planning.requested', data: { requestId: 'scope-request-b', ownerSessionId: owner, repoPath: process.cwd(), goal: 'goal b', routerSessionId: 'session-router' } },
    { type: 'planning.task.linked', data: { requestId: 'scope-request-b', taskId: 'router-task-b' } },
    { type: 'planning.submitted', data: { requestId: 'scope-request-b', ownerSessionId: owner, plan: planB } },
    { type: 'plan.approval.requested', data: { planId: planA.id } },
    { type: 'plan.approved', data: { planId: planA.id } },
    { type: 'plan.approval.requested', data: { planId: planB.id } },
    { type: 'plan.approved', data: { planId: planB.id } },
    { type: 'node.dispatch.intent', data: { planId: planA.id, nodeId: 'node-a', attempt: 1, requestId: 'scope-worker-a', workerSessionId: 'session-worker-a' } },
    { type: 'node.task.linked', data: { planId: planA.id, nodeId: 'node-a', attempt: 1, requestId: 'scope-worker-a', taskId: 'worker-task-a' } },
    { type: 'node.dispatch.intent', data: { planId: planB.id, nodeId: 'node-b', attempt: 1, requestId: 'scope-worker-b', workerSessionId: 'session-worker-b' } },
    { type: 'node.task.linked', data: { planId: planB.id, nodeId: 'node-b', attempt: 1, requestId: 'scope-worker-b', taskId: 'worker-task-b' } },
    { type: 'task.event.skipped', data: { sourceSeq: 1, taskId: 'worker-task-b', reason: 'unrelated plan task' } },
  ]
  const { runtime } = await startRuntime(t, fake, { journalEvents })

  const scoped = await runtime.eventSummary({ sourceSessionId: owner, planId: planA.id })
  assert.equal(scoped.events.some(event => event.planId === planB.id), false)
  assert.equal(scoped.events.some(event => event.nodeId === 'node-b'), false)
  assert.equal(scoped.events.some(event => event.type === 'task.event.skipped'), false)
  const ownerWide = await runtime.eventSummary({ sourceSessionId: owner })
  assert.ok(ownerWide.events.some(event => event.planId === planB.id && event.nodeId === 'node-b'))
})
test('conflicting task associations stay hidden from event summaries and lastEvent', async t => {
  const fake = fakeSessionCollab()
  const conflictPlan = plan('plan-conflicting-task', [{ id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] }])
  const journalEvents = [
    { type: 'planning.requested', data: { requestId: 'conflict-request', ownerSessionId: 'session-conflict', repoPath: process.cwd(), goal: 'conflict goal', routerSessionId: 'session-router' } },
    { type: 'planning.task.linked', data: { requestId: 'conflict-request', taskId: 'shared-task' } },
    { type: 'planning.submitted', data: { requestId: 'conflict-request', ownerSessionId: 'session-conflict', plan: conflictPlan } },
    { type: 'plan.approval.requested', data: { planId: conflictPlan.id } },
    { type: 'plan.approved', data: { planId: conflictPlan.id } },
    { type: 'node.dispatch.intent', data: { planId: conflictPlan.id, nodeId: 'node-a', attempt: 1, requestId: 'worker-request', workerSessionId: 'session-worker' } },
    { type: 'node.task.linked', data: { planId: conflictPlan.id, nodeId: 'node-a', attempt: 1, requestId: 'worker-request', taskId: 'shared-task' } },
    { type: 'task.event.skipped', data: { sourceSeq: 1, taskId: 'shared-task', reason: 'conflicting task association' } },
  ]
  const { runtime } = await startRuntime(t, fake, { journalEvents })
  const scoped = await runtime.snapshot({ sourceSessionId: 'session-conflict' })
  assert.equal(scoped.plans[0].lastEvent.type, 'node.task.linked')
  assert.equal(scoped.plans[0].lastEvent.nodeId, 'node-a')
  const summaries = await runtime.eventSummary({ sourceSessionId: 'session-conflict', planId: conflictPlan.id })
  assert.equal(summaries.events.some(event => event.type === 'task.event.skipped'), false)
  assert.doesNotMatch(JSON.stringify(summaries), /shared-task|conflicting task association/)
})

test('owner snapshots attach safe last events and rebuild the derived index after restart', async t => {
  const fake = fakeSessionCollab()
  const { runtime, config } = await startRuntime(t, fake)
  const inputPlan = plan('plan-last-event', [{ id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'] }])
  await requestAndSubmit(runtime, fake, 'request-last-event', inputPlan)
  const pending = await runtime.requestPlan({ requestId: 'request-pending-event', goal: 'PRIVATE_PENDING_GOAL' }, ownerExec())

  let scoped = await runtime.snapshot({ sourceSessionId: 'session-owner' })
  const submitted = scoped.plans.find(row => row.id === inputPlan.id)
  const unsubmitted = scoped.planningRequests.find(row => row.requestId === pending.requestId)
  assert.equal(submitted.lastEvent.type, 'plan.approval.requested')
  assert.equal(submitted.lastEvent.planId, inputPlan.id)
  assert.equal(unsubmitted.lastEvent.type, 'planning.task.linked')
  assert.equal(unsubmitted.lastEvent.requestId, pending.requestId)
  assert.equal(submitted.lastEvent.requestId, 'request-last-event')
  assert.deepEqual(Object.keys(submitted.lastEvent).sort(), ['at', 'planId', 'requestId', 'seq', 'status', 'type'])
  assert.deepEqual(Object.keys(unsubmitted.lastEvent).sort(), ['at', 'requestId', 'seq', 'status', 'type'])
  assert.equal(submitted.lastEvent.summary, undefined)
  assert.equal(unsubmitted.lastEvent.summary, undefined)
  assert.equal((await runtime.getSnapshot()).plans[0].lastEvent, undefined)
  await runtime.submitPlan({ requestId: 'request-last-event', plan: inputPlan }, { agent: fake.agents.get('session-router') })
  await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'decision-last-event' }, { kind: 'human', sessionId: 'session-owner' })
  scoped = await runtime.snapshot({ sourceSessionId: 'session-owner' })
  const nodeEvent = scoped.plans.find(row => row.id === inputPlan.id).lastEvent
  assert.equal(nodeEvent.type, 'node.task.linked')
  assert.equal(nodeEvent.nodeId, 'node-a')
  fake.event(scoped.plans[0].nodes[0].collabTaskId, 'task.progress', { phase: 'check', summary: 'PRIVATE_PROGRESS' })
  await runtime.poll()
  const latestPlan = (await runtime.snapshot({ sourceSessionId: 'session-owner' })).plans[0]
  assert.equal(latestPlan.lastEvent.type, 'task.event.applied')
  assert.equal(latestPlan.lastEvent.nodeId, 'node-a')
  assert.doesNotMatch(JSON.stringify(latestPlan.lastEvent), /PRIVATE_|summary|taskId|ownerSessionId|repoPath/)
  await runtime.requestPlan({ requestId: 'request-other-event', goal: 'PRIVATE_OTHER_GOAL' }, ownerExec('session-other-owner'))
  assert.deepEqual((await runtime.snapshot({ sourceSessionId: 'session-owner' })).plans[0].lastEvent, latestPlan.lastEvent)
  assert.ok((await runtime.snapshot({ sourceSessionId: 'session-owner' })).lastSeq > latestPlan.lastEvent.seq)

  const originalRead = JingweiJournal.prototype.readAfter
  let journalReads = 0
  t.mock.method(JingweiJournal.prototype, 'readAfter', async function (...args) {
    journalReads++
    return originalRead.apply(this, args)
  })
  for (let index = 0; index < 4; index++) await runtime.snapshot({ sourceSessionId: 'session-owner' })
  assert.equal(journalReads, 0, 'snapshots use the derived entity index instead of scanning the journal')

  await runtime.dispose()
  const reopened = (await startRuntime(t, fake, { settingsFile: config.settingsFile, journalFile: config.journalFile })).runtime
  t.after(() => reopened.dispose())
  scoped = await reopened.snapshot({ sourceSessionId: 'session-owner' })
  assert.deepEqual(scoped.plans.find(row => row.id === inputPlan.id).lastEvent, latestPlan.lastEvent)
  assert.deepEqual(scoped.planningRequests.find(row => row.requestId === pending.requestId).lastEvent, unsubmitted.lastEvent)
})

test('gate decisions and manual recovery reject non-owner and role actors', async t => {
  const fake = fakeSessionCollab()
  const { runtime } = await startRuntime(t, fake)
  const inputPlan = plan('plan-human-gate', [{
    id: 'node-a', title: '节点 A', roleId: 'implementer', acceptance: ['检查 A'],
    gates: [{ id: 'human-review', type: 'human' }],
  }])
  await requestAndSubmit(runtime, fake, 'request-human-gate', inputPlan)
  await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-human-gate' }, { kind: 'human', sessionId: 'session-owner' })
  const taskId = (await runtime.getSnapshot()).plans[0].nodes[0].collabTaskId
  fake.complete(taskId)
  await runtime.poll()

  const decision = { planId: inputPlan.id, nodeId: 'node-a', gateId: 'human-review', decision: 'approve' }
  await assert.rejects(() => runtime.decideGate(decision, { kind: 'human', sessionId: 'session-other' }), /plan owner/)
  await assert.rejects(() => runtime.decideGate(decision, { kind: 'human', sessionId: 'session-router' }), /role sessions/)
  await runtime.decideGate(decision, { kind: 'human', sessionId: 'session-owner' })
  assert.equal((await runtime.getSnapshot()).plans[0].status, 'awaitingFinalApproval')
   await runtime.decidePlan({ planId: inputPlan.id, decision: 'approve', decisionId: 'approve-final-human-gate', phase: 'final' }, { kind: 'human', sessionId: 'session-owner' })
   assert.equal((await runtime.getSnapshot()).plans[0].status, 'completed')
})
