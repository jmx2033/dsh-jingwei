import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  buildRoleTask,
  dispatchNode,
  ensureRoleSessions,
  getSessionCollabApi,
  replayTaskEvents,
  taskRequestId,
  toRoleSnapshot,
} from '../adapter.js'
import { createPlan } from '../domain.js'
import { defaultSettings } from '../settings.js'
import { getWorkflowPreset, listWorkflowPresets } from '../role-presets/index.js'

function fakeSessionCollab() {
  const calls = { ensure: [], delegate: [], replay: [] }
  const service = {
    sessionApi: {
      version: 1,
      roleSessions: {
        ensure: async request => {
          calls.ensure.push(request)
          return { roleId: request.roleId, sessionId: `session-${request.roleId}` }
        },
        restore: async () => [],
      },
      taskEvents: {
        replay: async request => {
          calls.replay.push(request)
          return { events: [] }
        },
      },
    },
    tools: {
      delegate: async (request, exec) => {
        calls.delegate.push({ request, exec })
        return { taskId: 'collab-task-1' }
      },
    },
  }
  return { service, calls }
}

function makePlan({ roleId = 'implementer', acceptance = ['ACCEPTANCE-CHECK'], attempt = 0 } = {}) {
  return createPlan({
    id: 'plan-adapter',
    title: 'Adapter behavior',
    goal: 'Verify the adapter boundary',
    repoPath: process.cwd(),
    nodes: [{ id: 'node-adapter', title: 'Run adapter check', roleId, acceptance, attempt }],
  })
}

test('validates the sessionApi v1 boundary', () => {
  const { service } = fakeSessionCollab()
  assert.equal(getSessionCollabApi(service), service.sessionApi)
  assert.throws(
    () => getSessionCollabApi({ ...service, sessionApi: { ...service.sessionApi, version: 2 } }),
    /sessionApi v1 is required/,
  )
})

test('maps role snapshots and keeps the Router read-only', () => {
  const settings = defaultSettings()
  const router = settings.router
  const snapshot = toRoleSnapshot(router, process.cwd())

  assert.deepEqual(snapshot, {
    preset: router.presetId,
    provider: router.provider,
    model: router.model,
    systemPrompt: router.systemPrompt,
    rules: router.rules,
    skills: router.skills,
    repoPath: path.resolve(process.cwd()),
    accessMode: 'read',
    writeScopes: [],
  })
  assert.notEqual(snapshot.rules, router.rules)
  assert.notEqual(snapshot.skills, router.skills)
  assert.throws(
    () => toRoleSnapshot({ ...router, accessMode: 'write', writeScopes: ['src/**'] }, process.cwd()),
    /Router must remain read-only/,
  )
})

test('ensures the Router and all configured Worker role sessions', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = { ...defaultSettings(), repoPath: process.cwd(), roles: listWorkflowPresets()[0].roles }

  const receipts = await ensureRoleSessions(service, settings)

  assert.deepEqual(calls.ensure.map(request => request.roleId), ['router', ...settings.roles.map(role => role.id)])
  assert.deepEqual(Object.keys(receipts), ['router', ...settings.roles.map(role => role.id)])
  for (const roleId of ['router', ...settings.roles.map(role => role.id)]) {
    assert.equal(receipts[roleId].sessionId, `session-${roleId}`)
  }
})

test('accepts a non-legacy role from the workflow role directory', () => {
  const profile = getWorkflowPreset('game-development').roles.find(role => role.id === 'gameplay-engineer')
  assert.equal(toRoleSnapshot(profile, process.cwd()).preset, profile.presetId)
})

test('includes system prompt, rules, skills, acceptance, and gate summaries in Worker task text', () => {
  const settings = defaultSettings()
  const profile = {
    ...settings.roles[0],
    systemPrompt: 'SYSTEM-PROMPT-MARKER',
    rules: ['RULE-MARKER'],
    skills: ['SKILL-MARKER'],
  }
  const plan = makePlan({ acceptance: ['ACCEPTANCE-MARKER'] })
  const node = {
    ...plan.nodes[0],
    gates: [
      { name: 'typecheck', type: 'shell', required: true, command: 'npm run typecheck', args: ['--fix'] },
      { name: 'review', type: 'manual', required: false, command: 'review --internal-flag' },
    ],
  }

  const composed = buildRoleTask(profile, plan, node)

  for (const marker of ['SYSTEM-PROMPT-MARKER', 'RULE-MARKER', 'SKILL-MARKER', 'ACCEPTANCE-MARKER']) {
    assert.ok(composed.task.includes(marker), `task text should include ${marker}`)
  }
  assert.ok(composed.task.includes('typecheck（shell，必需）'))
  assert.ok(composed.task.includes('review（manual，可选）'))
  assert.doesNotMatch(composed.task, /npm run typecheck|--fix|review --internal-flag/)
  assert.equal(composed.acceptance, '- ACCEPTANCE-MARKER')
})

test('keeps request IDs stable for the same attempt and changes them for a new attempt', () => {
  const firstAttempt = taskRequestId('plan-adapter', 'node-adapter', 1)
  assert.equal(taskRequestId('plan-adapter', 'node-adapter', 1), firstAttempt)
  assert.notEqual(taskRequestId('plan-adapter', 'node-adapter', 2), firstAttempt)
})

test('dispatches to the persisted Worker session with scope and exec context intact', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = defaultSettings()
  const profile = settings.roles.find(role => role.id === 'implementer')
  profile.accessMode = 'write'
  profile.writeScopes = ['src/**']
  profile.systemPrompt = 'WORKER-PROMPT'
  const plan = makePlan({ attempt: 2 })
  const exec = { sessionId: 'session-router', requestId: 'router-request' }
  const workerSessionId = 'session-persisted-implementer'

  const result = await dispatchNode(service, exec, settings, plan, plan.nodes[0], {
    implementer: { roleId: 'implementer', sessionId: workerSessionId },
  })

  assert.equal(result.taskId, 'collab-task-1')
  assert.equal(calls.delegate.length, 1)
  const { request, exec: receivedExec } = calls.delegate[0]
  assert.equal(request.targetSessionId, workerSessionId)
  assert.equal(request.repoPath, plan.repoPath)
  assert.equal(request.accessMode, 'write')
  assert.deepEqual(request.writeScopes, ['src/**'])
  assert.equal(request.requestId, taskRequestId(plan.id, plan.nodes[0].id, 3))
  assert.ok(request.task.includes('WORKER-PROMPT'))
  assert.equal(request.acceptance, '- ACCEPTANCE-CHECK')
  assert.strictEqual(receivedExec, exec)
})

test('forwards an explicit persisted request ID unchanged', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = defaultSettings()
  const plan = makePlan({ attempt: 8 })
  const requestId = 'persisted-dispatch-intent-id'

  await dispatchNode(service, {}, settings, plan, plan.nodes[0], {
    implementer: { roleId: 'implementer', sessionId: 'session-persisted-implementer' },
  }, { requestId })

  assert.equal(calls.delegate[0].request.requestId, requestId)
})

test('dispatches a non-legacy Worker using the frozen workflow profile', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = {
    ...defaultSettings(),
    repoPath: process.cwd(),
    roles: getWorkflowPreset('software-it').roles,
  }
  const profile = settings.roles.find(role => role.id === 'architect')
  Object.assign(profile, {
    presetId: 'frozen-preset',
    provider: 'frozen-provider',
    model: 'frozen-model',
    systemPrompt: 'FROZEN-PROMPT',
    rules: ['FROZEN-RULE'],
    skills: ['FROZEN-SKILL'],
    accessMode: 'write',
    writeScopes: ['approved/**'],
  })
  const basePlan = makePlan()
  const node = { ...basePlan.nodes[0], roleId: 'architect' }
  const plan = { ...basePlan, nodes: [node], workflowSnapshot: { roles: structuredClone(settings.roles) } }
  const receipts = await ensureRoleSessions(service, settings)
  Object.assign(profile, {
    presetId: 'current-preset',
    provider: 'current-provider',
    model: 'current-model',
    systemPrompt: 'CURRENT-PROMPT',
    rules: ['CURRENT-RULE'],
    skills: ['CURRENT-SKILL'],
    accessMode: 'read',
    writeScopes: [],
    enabled: false,
  })

  await dispatchNode(service, {}, settings, plan, node, receipts)

  const initialized = calls.ensure.find(request => request.roleId === 'architect').config
  assert.equal(initialized.preset, 'frozen-preset')
  assert.equal(initialized.provider, 'frozen-provider')
  assert.equal(initialized.model, 'frozen-model')
  assert.equal(toRoleSnapshot(plan.workflowSnapshot.roles.find(role => role.id === 'architect'), plan.repoPath).preset, 'frozen-preset')
  assert.equal(calls.ensure.length, settings.roles.length + 1)
  const { request } = calls.delegate[0]
  assert.equal(request.targetSessionId, 'session-architect')
  assert.equal(request.accessMode, 'write')
  assert.deepEqual(request.writeScopes, ['approved/**'])
  for (const marker of ['FROZEN-PROMPT', 'FROZEN-RULE', 'FROZEN-SKILL']) assert.ok(request.task.includes(marker))
  assert.doesNotMatch(request.task, /CURRENT-PROMPT|CURRENT-RULE|CURRENT-SKILL/)
})

test('does not fall back to current settings when a workflow snapshot omits the Worker', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = defaultSettings()
  const plan = { ...makePlan(), workflowSnapshot: { roles: [] } }

  await assert.rejects(dispatchNode(service, {}, settings, plan, plan.nodes[0], {
    implementer: { sessionId: 'session-implementer' },
  }), /unknown Worker role implementer/)
  assert.equal(calls.delegate.length, 0)
})

test('rejects a disabled frozen Worker even when current settings enable it', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = defaultSettings()
  const roles = structuredClone(settings.roles)
  roles.find(role => role.id === 'implementer').enabled = false
  const plan = { ...makePlan(), workflowSnapshot: { roles } }

  await assert.rejects(dispatchNode(service, {}, settings, plan, plan.nodes[0], {
    implementer: { sessionId: 'session-implementer' },
  }), /Worker role implementer is disabled/)
  assert.equal(calls.delegate.length, 0)
})

test('never dispatches the Router as a Worker, including a write-enabled snapshot', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = defaultSettings()
  const router = { ...settings.router, accessMode: 'write', writeScopes: ['src/**'] }
  const node = { ...makePlan().nodes[0], roleId: 'router' }
  for (const workflowSnapshot of [undefined, { roles: [router] }]) {
    const plan = { ...makePlan(), workflowSnapshot, nodes: [node] }
    await assert.rejects(dispatchNode(service, {}, { ...settings, roles: [router] }, plan, node, {
      router: { sessionId: 'session-router' },
    }), /unknown Worker role router|Router cannot be dispatched/)
  }
  assert.equal(calls.delegate.length, 0)
})

test('rejects unknown role IDs in snapshots and dispatch even when configured', async () => {
  const { service, calls } = fakeSessionCollab()
  const settings = defaultSettings()
  const profile = { ...settings.roles[0], id: 'unregistered-worker' }
  assert.throws(() => toRoleSnapshot(profile, process.cwd()), /unknown role id: unregistered-worker/)
  const node = { ...makePlan().nodes[0], roleId: profile.id }
  for (const workflowSnapshot of [undefined, { roles: [profile] }]) {
    const plan = { ...makePlan(), workflowSnapshot, nodes: [node] }
    await assert.rejects(dispatchNode(service, {}, { ...settings, roles: [profile] }, plan, node, {
      [profile.id]: { sessionId: 'session-unknown' },
    }), /unknown Worker role unregistered-worker|unknown role id: unregistered-worker/)
  }
  assert.equal(calls.delegate.length, 0)
})

test('forwards the event replay cursor and limit', async () => {
  const { service, calls } = fakeSessionCollab()

  const result = await replayTaskEvents(service, 17, 23)

  assert.deepEqual(calls.replay, [{ after: 17, limit: 23 }])
  assert.deepEqual(result, { events: [] })
})
