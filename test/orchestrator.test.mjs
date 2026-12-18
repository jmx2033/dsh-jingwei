import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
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

async function startRuntime(t, fake, { settingsFile, journalFile, settings } = {}) {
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
