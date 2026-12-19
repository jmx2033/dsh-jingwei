import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { apply, inject, name, version } from '../index.js'
import { defaultSettings, saveSettings } from '../settings.js'

function fakeHost({ failToolRegistrationAt, failRpcRegistrationAt } = {}) {
  const tools = new Map()
  const routes = new Map()
  const effects = []
  const agents = new Map()
  const cleanupWaiters = []
  let toolRegistrationCount = 0
  let rpcRegistrationCount = 0
  const calls = { ensure: [], delegate: [], toolDisposals: [], rpcDisposals: [], errors: [] }
  const checkCleanupWaiters = () => {
    for (const waiter of cleanupWaiters.splice(0)) {
      if (calls.toolDisposals.length >= waiter.tools && calls.rpcDisposals.length >= waiter.rpc) waiter.resolve()
      else cleanupWaiters.push(waiter)
    }
  }
  const waitForDisposals = (toolCount, rpcCount) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for host disposals')), 2000)
    cleanupWaiters.push({ tools: toolCount, rpc: rpcCount, resolve: () => { clearTimeout(timer); resolve() } })
    checkCleanupWaiters()
  })
  const sessionCollab = {
    sessionApi: {
      version: 1,
      roleSessions: {
        async ensure(request) {
          calls.ensure.push(request)
          const sessionId = `session-${request.roleId}`
          agents.set(sessionId, {
            id: sessionId,
            session: { id: sessionId, header: { id: sessionId, cwd: request.config.repoPath } },
          })
          return { roleId: request.roleId, sessionId }
        },
        async restore() { return [] },
      },
      taskEvents: {
        async replay({ after }) {
          return { events: [], nextCursor: after, latestSeq: after, hasMore: false }
        },
      },
    },
    tools: {
      async delegate(args, exec) {
        calls.delegate.push({ args, exec })
        return { taskId: `task-${calls.delegate.length}` }
      },
    },
  }
  const ctx = {
    tools: {
      register(definition) {
        assert.equal(typeof definition.execute, 'function')
        assert.equal(definition.parameters.type, 'object')
        assert.equal(definition.output.schema.type, 'object')
        assert.equal(typeof definition.output.render, 'function')
        toolRegistrationCount += 1
        if (toolRegistrationCount === failToolRegistrationAt) throw new Error('tool register failed')
        tools.set(definition.name, definition)
        return () => {
          calls.toolDisposals.push(definition.name)
          tools.delete(definition.name)
          checkCleanupWaiters()
        }
      },
    },
    connection: {
      fetch: {
        register(definition) {
          rpcRegistrationCount += 1
          if (rpcRegistrationCount === failRpcRegistrationAt) throw new Error('RPC register failed')
          routes.set(definition.path, definition)
          return () => {
            calls.rpcDisposals.push(definition.path)
            routes.delete(definition.path)
            checkCleanupWaiters()
          }
        },
      },
    },
    effect(factory) { effects.push(factory()) },
    logger: { error(message) { calls.errors.push(message) } },
    get(key) {
      if (key === 'sessionCollab') return sessionCollab
      if (key === 'agents') return { get: id => agents.get(id) }
      if (key === 'workingDirectory') return { get: session => session.header.cwd }
      return undefined
    },
  }
  return { ctx, tools, routes, effects, calls, agents, waitForDisposals }
}

async function configFixture(t, { repo = false, corrupt = false } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-plugin-'))
  const config = { settingsFile: path.join(dir, 'settings.json'), journalFile: path.join(dir, 'journal.jsonl') }
  t.after(() => rm(dir, { recursive: true, force: true }))
  if (corrupt) await writeFile(config.settingsFile, '{invalid-json', 'utf8')
  else {
    const settings = defaultSettings()
    settings.pollIntervalMs = 60_000
    if (repo) settings.repoPath = path.join(dir, 'repo')
    await saveSettings(config.settingsFile, settings)
  }
  return config
}

async function rpc(host, endpoint, payload) {
  const request = new Request(`http://localhost/api/jingwei/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: `test-${endpoint}`, method: `jingwei/${endpoint}`, payload }),
  })
  return (await host.routes.get(`/api/jingwei/${endpoint}`).fetch(request)).json()
}

test('exports the plugin identity and requires a DSH context', () => {
  assert.equal(name, 'dsh-jingwei')
  assert.equal(version, '0.1.0')
  assert.deepEqual(inject, ['tools', 'connection', 'sessionCollab'])
  assert.throws(() => apply(null), /context is required/)
})

test('starts a real runtime with empty repo, registers tools/RPC, and disposes its timer exactly once', async t => {
  const host = fakeHost()
  const config = await configFixture(t)
  const intervals = new Set()
  const cleared = []
  const originalSet = globalThis.setInterval
  const originalClear = globalThis.clearInterval
  t.mock.method(globalThis, 'setInterval', (...args) => {
    const timer = originalSet(...args)
    intervals.add(timer)
    return timer
  })
  t.mock.method(globalThis, 'clearInterval', timer => {
    if (intervals.has(timer)) cleared.push(timer)
    return originalClear(timer)
  })
  const plugin = apply(host.ctx, config)
  t.after(() => plugin.dispose())
  assert.equal(typeof plugin.runtime?.ready?.then, 'function')
  await plugin.runtime.ready
  assert.equal(host.calls.ensure.length, 0)
  assert.deepEqual([...host.tools.keys()], ['jingwei_start', 'jingwei_submit_plan', 'jingwei_status'])
  const endpoints = [
    'styles', 'snapshot', 'events/summary', 'settings/lock', 'settings/get', 'settings/update',
    'planning/request', 'plan/decision', 'gate/decision', 'node/recover',
  ].map(endpoint => `/api/jingwei/${endpoint}`)
  assert.deepEqual([...host.routes.keys()], endpoints)
  assert.equal(host.effects.length, 1)
  assert.equal(typeof host.effects[0], 'function')
  assert.equal(intervals.size, 1)
  const status = await host.tools.get('jingwei_status').execute({}, { agent: { id: 'session-owner' } })
  assert.deepEqual(status.plans, [])
  const snapshot = await rpc(host, 'snapshot', null)
  assert.equal(snapshot.result.ok, true)
  assert.deepEqual(snapshot.result.value, { plans: [], planningRequests: [], roleSessions: [], lastSeq: 0, taskEventCursor: 0 })
  const unavailable = await rpc(host, 'snapshot', { sourceSessionId: 'session-owner' })
  assert.equal(unavailable.result.ok, false)
  assert.equal(unavailable.result.error.code, 'source-unavailable')
  const lock = await rpc(host, 'settings/lock', null)
  assert.equal(lock.result.ok, true)
  assert.deepEqual(lock.result.value, {
    locked: false, reasonCode: 'unlocked', settingsRevision: (await plugin.runtime.getSettings()).revision,
  })

  await host.effects[0]()
  await plugin.dispose()
  assert.equal(cleared.length, 1)
  assert.equal(host.tools.size, 0)
  assert.equal(host.routes.size, 0)
  assert.equal(host.calls.toolDisposals.length, 3)
  assert.deepEqual(host.calls.rpcDisposals.toSorted(), endpoints.toSorted())
})

test('unloads safely before runtime initialization has finished', async t => {
  const host = fakeHost()
  const config = await configFixture(t)
  const setInterval = t.mock.method(globalThis, 'setInterval')
  const plugin = apply(host.ctx, config)
  t.after(() => plugin.dispose())
  assert.equal(typeof plugin.runtime?.ready?.then, 'function')
  await plugin.dispose()
  await plugin.runtime.ready
  assert.equal(setInterval.mock.callCount(), 0)
  assert.equal(host.calls.ensure.length, 0)
  assert.equal(host.tools.size, 0)
  assert.equal(host.routes.size, 0)
})

test('logs initialization rejection without hiding it from runtime, tools or RPC', async t => {
  const host = fakeHost()
  const config = await configFixture(t, { corrupt: true })
  const plugin = apply(host.ctx, config)
  t.after(() => plugin.dispose())
  assert.equal(typeof plugin.runtime?.ready?.then, 'function')
  let failure
  await assert.rejects(plugin.runtime.ready, error => { failure = error; return error instanceof SyntaxError })
  assert.equal(host.calls.errors.length, 1)
  assert.match(String(host.calls.errors[0]), /initialization|启动|初始化/)
  await assert.rejects(host.tools.get('jingwei_status').execute({}, { agent: { id: 'session-owner' } }), error => error === failure)
  const result = await rpc(host, 'snapshot', {})
  assert.equal(result.result.ok, false)
  assert.equal(result.result.error.code, 'operation-failed')
  await plugin.dispose()
  assert.equal(host.tools.size + host.routes.size, 0)
})

test('persists generated request IDs, keeps Router submission authorization, and approves only through UI RPC', async t => {
  const host = fakeHost()
  const config = await configFixture(t, { repo: true })
  const plugin = apply(host.ctx, config)
  t.after(() => plugin.dispose())
  assert.equal(typeof plugin.runtime?.ready?.then, 'function')
  await plugin.runtime.ready
  const settings = await plugin.runtime.getSettings()
  const owner = { agent: { id: 'session-owner', session: { id: 'session-owner', header: { id: 'session-owner', cwd: settings.repoPath } } } }
  host.agents.set(owner.agent.id, owner.agent)
  const request = await host.tools.get('jingwei_start').execute({ goal: '交付一个可验证节点' }, owner)
  assert.match(request.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.strictEqual(host.calls.delegate[0].exec, owner)
  assert.equal(host.calls.delegate[0].args.accessMode, 'read')
  const journal = (await readFile(config.journalFile, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  assert.equal(journal.find(event => event.type === 'planning.requested').data.requestId, request.requestId)
  const plan = {
    title: '工具接线计划', goal: '交付一个可验证节点', repoPath: settings.repoPath,
    nodes: [{ id: 'node-one', title: '验证节点', roleId: settings.roles[0].id, acceptance: ['本地检查通过'] }],
  }
  const submit = host.tools.get('jingwei_submit_plan')
  await assert.rejects(submit.execute({ requestId: request.requestId, plan }, owner), /assigned Router/)
  const submitted = await submit.execute({ requestId: request.requestId, plan }, { agent: host.agents.get(request.routerSessionId) })
  const created = submitted.plans[0]
  assert.equal(created.status, 'awaitingApproval')
  assert.deepEqual([...host.tools.keys()], ['jingwei_start', 'jingwei_submit_plan', 'jingwei_status'])
  const approval = await rpc(host, 'plan/decision', {
    sourceSessionId: owner.agent.id, planId: created.id, decision: 'approve', decisionId: 'ui-approval',
  })
  assert.equal(approval.result.ok, true)
  assert.equal(approval.result.value.plans[0].status, 'active')
  await plugin.dispose()

  const restartedHost = fakeHost()
  const restarted = apply(restartedHost.ctx, config)
  t.after(() => restarted.dispose())
  const snapshot = await restarted.runtime.snapshot({ sourceSessionId: owner.agent.id })
  assert.equal(snapshot.planningRequests[0].requestId, request.requestId)
})
