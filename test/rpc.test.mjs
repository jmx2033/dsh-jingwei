import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { defaultSettings } from '../settings.js'
import { listWorkflowPresets } from '../role-presets/index.js'
import { registerRpc } from '../rpc.js'

const SOURCE_ID = 'session-owner-1'
const OTHER_ID = 'session-owner-2'
const ENDPOINTS = [
  'styles', 'snapshot', 'events/summary', 'settings/lock', 'settings/get', 'settings/update', 'planning/request',
  'plan/decision', 'gate/decision', 'node/recover',
]

function makeAgent(id, cwd, header = {}) {
  return {
    id,
    session: {
      id,
      header: { id, cwd, ...header },
    },
  }
}

function makeHarness({ runtimeOverrides = {}, serviceOverrides = {} } = {}) {
  const routes = new Map()
  const registrations = []
  const repoPath = path.join(process.cwd(), 'rpc-test-repo')
  const source = makeAgent(SOURCE_ID, repoPath)
  const services = {
    agents: { get: id => id === SOURCE_ID ? source : undefined },
    workingDirectory: { get: session => session.header.cwd },
    ...serviceOverrides,
  }
  const context = {
    connection: {
      fetch: {
        register(config) {
          registrations.push(config)
          routes.set(config.path, config)
          return () => routes.delete(config.path)
        },
      },
    },
    get(key) {
      if (Object.hasOwn(services, key)) return services[key]
      throw new Error(`unknown service ${key}`)
    },
  }
  let currentSettings = { ...defaultSettings(), repoPath }
  const calls = []
  const runtime = {
    ready: Promise.resolve(),
    async snapshot(filter) {
      calls.push({ method: 'snapshot', args: [filter] })
      const plans = [
        { id: 'plan-owner', sourceSessionId: SOURCE_ID },
        { id: 'plan-other', sourceSessionId: OTHER_ID },
      ]
      return { plans: filter.sourceSessionId ? plans.filter(row => row.sourceSessionId === filter.sourceSessionId) : plans }
    },
    async eventSummary(payload) {
      calls.push({ method: 'eventSummary', args: [payload] })
      return { events: [], after: payload.after, nextCursor: payload.after, latestSeq: payload.after, hasMore: false }
    },
    async getSettings() {
      calls.push({ method: 'getSettings', args: [] })
      return currentSettings
    },
    async updateSettings(settings) {
      calls.push({ method: 'updateSettings', args: [settings] })
      currentSettings = settings
      return settings
    },
    async requestPlan(...args) {
      calls.push({ method: 'requestPlan', args })
      return { accepted: true }
    },
    async decidePlan(...args) {
      calls.push({ method: 'decidePlan', args })
      return { accepted: true }
    },
    async decideGate(...args) {
      calls.push({ method: 'decideGate', args })
      return { accepted: true }
    },
    async recoverNode(...args) {
      calls.push({ method: 'recoverNode', args })
      return { accepted: true }
    },
    ...runtimeOverrides,
  }
  const disposers = registerRpc(context, runtime)
  return { calls, context, disposers, registrations, repoPath, routes, runtime, source }
}

function message(endpoint, payload, extra = {}) {
  return {
    type: 'client-request',
    rpcId: 'rpc-test-1',
    method: `jingwei/${endpoint}`,
    payload,
    ...extra,
  }
}

function request(pathname, body, { contentType = 'application/json', signal } = {}) {
  const headers = contentType ? { 'content-type': contentType } : {}
  return new Request(`http://localhost${pathname}`, {
    method: 'POST',
    headers,
    body,
    signal,
  })
}

async function send(harness, endpoint, payload, options = {}) {
  const pathname = `/api/jingwei/${endpoint}`
  return harness.routes.get(pathname).fetch(request(pathname, JSON.stringify(message(endpoint, payload)), options))
}

async function readRpc(response) {
  const body = await response.json()
  assert.equal(body.type, 'server-response')
  return body
}

function assertFailure(body, code) {
  assert.equal(body.result.ok, false)
  assert.equal(body.result.error.code, code)
  assert.equal(typeof body.result.error.message, 'string')
  assert.deepEqual(body.result.error.details, {})
}

test('registers all POST buffered endpoints and returns their disposers', () => {
  const harness = makeHarness()
  assert.deepEqual(harness.registrations.map(row => row.path), ENDPOINTS.map(endpoint => `/api/jingwei/${endpoint}`))
  assert.ok(harness.registrations.every(row => row.methods.length === 1 && row.methods[0] === 'POST' && row.requestBody === 'buffered'))
  assert.equal(harness.disposers.length, ENDPOINTS.length)
  for (const dispose of harness.disposers) dispose()
  assert.equal(harness.routes.size, 0)
})

test('returns JSON protocol errors for bad content type, malformed JSON and oversized bodies', async () => {
  const harness = makeHarness()
  const route = harness.routes.get('/api/jingwei/settings/get')

  const wrongType = await route.fetch(request('/api/jingwei/settings/get', '{}', { contentType: 'text/plain' }))
  assert.equal(wrongType.status, 415)
  assertFailure(await readRpc(wrongType), 'invalid-content-type')

  const malformed = await route.fetch(request('/api/jingwei/settings/get', '{'))
  assert.equal(malformed.status, 400)
  assertFailure(await readRpc(malformed), 'invalid-json')

  const oversizedText = `${JSON.stringify(message('settings/get', null))}${' '.repeat(256 * 1024)}`
  const oversized = await route.fetch(request('/api/jingwei/settings/get', oversizedText))
  assert.equal(oversized.status, 413)
  assertFailure(await readRpc(oversized), 'payload-too-large')
})

test('rejects method confusion and unknown fields in both envelope and payload', async () => {
  const harness = makeHarness()
  const route = harness.routes.get('/api/jingwei/settings/get')

  const mismatch = await route.fetch(request('/api/jingwei/settings/get', JSON.stringify(message('settings/update', null))))
  assertFailure(await readRpc(mismatch), 'method-mismatch')

  const envelopeExtra = await route.fetch(request('/api/jingwei/settings/get', JSON.stringify(message('settings/get', null, { debug: true }))))
  assertFailure(await readRpc(envelopeExtra), 'invalid-input')

  const payloadExtra = await send(harness, 'settings/get', { ignored: true })
  assertFailure(await readRpc(payloadExtra), 'invalid-input')
  assert.equal(harness.calls.some(call => call.method === 'getSettings'), false)
})

test('verifies snapshot sources and never exposes a global UI view', async () => {
  const harness = makeHarness()
  const response = await send(harness, 'snapshot', { sourceSessionId: SOURCE_ID })
  const body = await readRpc(response)
  assert.deepEqual(body.result.value.plans, [{ id: 'plan-owner', sourceSessionId: SOURCE_ID }])

  const unfiltered = await send(harness, 'snapshot', {})
  assert.equal((await readRpc(unfiltered)).result.value.plans.length, 0)
  const global = await send(harness, 'snapshot', { sourceSessionId: null })
  assert.equal((await readRpc(global)).result.value.plans.length, 0)
  assert.deepEqual(harness.calls.filter(call => call.method === 'snapshot'), [
    { method: 'snapshot', args: [{ sourceSessionId: SOURCE_ID }] },
  ])

  const invalid = await send(harness, 'snapshot', { sourceSessionId: 1 })
  assertFailure(await readRpc(invalid), 'invalid-input')
})

test('event summaries require a verified source and accept bounded owner pagination', async () => {
  const harness = makeHarness()
  const payload = { sourceSessionId: SOURCE_ID, planId: 'plan-owner', after: 12, limit: 7 }
  const result = await readRpc(await send(harness, 'events/summary', payload))
  assert.deepEqual(result.result.value, { events: [], after: 12, nextCursor: 12, latestSeq: 12, hasMore: false })
  assert.deepEqual(harness.calls.find(call => call.method === 'eventSummary').args[0], payload)

  assertFailure(await readRpc(await send(harness, 'events/summary', { ...payload, sourceSessionId: OTHER_ID })), 'source-unavailable')
  assertFailure(await readRpc(await send(harness, 'events/summary', { ...payload, after: -1 })), 'invalid-input')
  assertFailure(await readRpc(await send(harness, 'events/summary', { ...payload, limit: 101 })), 'invalid-input')
  assertFailure(await readRpc(await send(harness, 'events/summary', { ...payload, prompt: 'must be rejected' })), 'invalid-input')
  assert.equal(harness.calls.filter(call => call.method === 'eventSummary').length, 1)
})

test('planning requires a real main-session agent whose normalized cwd matches settings', async () => {
  const subagent = makeAgent(SOURCE_ID, path.join(process.cwd(), 'rpc-test-repo'), { origin: 'subagent' })
  const rejectedSubagent = makeHarness({ serviceOverrides: {
    agents: { get: id => id === SOURCE_ID ? subagent : undefined },
  } })
  const payload = { sourceSessionId: SOURCE_ID, requestId: 'request-1', goal: '整理交付目标' }
  assertFailure(await readRpc(await send(rejectedSubagent, 'planning/request', payload)), 'source-unavailable')
  assert.equal(rejectedSubagent.calls.some(call => call.method === 'requestPlan'), false)

  const wrongCwd = makeHarness({ serviceOverrides: {
    workingDirectory: { get: () => path.join(process.cwd(), 'elsewhere') },
  } })
  assertFailure(await readRpc(await send(wrongCwd, 'planning/request', payload)), 'source-unavailable')
  assert.equal(wrongCwd.calls.some(call => call.method === 'requestPlan'), false)

  const viaResolver = makeHarness({ serviceOverrides: {
    agents: { get: () => undefined },
    sessionController: { resolveAgent: id => id === SOURCE_ID ? makeAgent(SOURCE_ID, wrongCwd.repoPath) : undefined },
  } })
  const result = await readRpc(await send(viaResolver, 'planning/request', payload))
  assert.deepEqual(result.result.value, { accepted: true })
  const call = viaResolver.calls.find(item => item.method === 'requestPlan')
  assert.deepEqual(call.args[0], { requestId: 'request-1', goal: '整理交付目标' })
  assert.equal(call.args[1].agent.id, SOURCE_ID)
  assert.equal(call.args[1].signal instanceof AbortSignal, true)
})

test('passes the verified human actor to plan, gate and recovery actions', async () => {
  const harness = makeHarness()
  const actions = [
    ['plan/decision', 'decidePlan', {
      sourceSessionId: SOURCE_ID, planId: 'plan-owner', decision: 'approve', decisionId: 'decision-1', reason: '已核对', phase: 'final',
    }],
    ['gate/decision', 'decideGate', {
      sourceSessionId: SOURCE_ID, planId: 'plan-owner', nodeId: 'node-1', gateId: 'gate-1',
      decision: 'pass', decisionId: 'decision-2',
    }],
    ['node/recover', 'recoverNode', {
      sourceSessionId: SOURCE_ID, planId: 'plan-owner', nodeId: 'node-1', action: 'retry', confirmedSafe: true,
    }],
  ]
  for (const [endpoint, method, payload] of actions) {
    assert.deepEqual((await readRpc(await send(harness, endpoint, payload))).result.value, { accepted: true })
    const call = harness.calls.findLast(item => item.method === method)
    assert.deepEqual(call.args[1], { kind: 'human', sessionId: SOURCE_ID })
    assert.equal(call.args[0].sourceSessionId, SOURCE_ID)
    if (method === 'decidePlan') assert.deepEqual(call.args[0], {
      sourceSessionId: SOURCE_ID, planId: 'plan-owner', decision: 'approve', decisionId: 'decision-1', reason: '已核对', phase: 'final',
    })
  }
})

test('keeps owner authorization in the runtime decision and rejects another owner plan', async () => {
  const harness = makeHarness({ runtimeOverrides: {
    async decidePlan(payload, actor) {
      harness.calls.push({ method: 'decidePlan', args: [payload, actor] })
      if (payload.planId !== 'plan-owner' || actor.sessionId !== SOURCE_ID) {
        throw Object.assign(new Error('not plan owner'), { rpcCode: 'forbidden' })
      }
      return { accepted: true }
    },
  } })
  const response = await send(harness, 'plan/decision', {
    sourceSessionId: SOURCE_ID, planId: 'plan-other', decision: 'approve', decisionId: 'decision-3',
  })
  assertFailure(await readRpc(response), 'forbidden')
})

test('settings/get returns the client settings envelope with local workflow presets', async () => {
  const harness = makeHarness()
  const settings = {
    ...defaultSettings(),
    repoPath: harness.repoPath,
    workflowPresetId: listWorkflowPresets().at(-1).id,
  }
  harness.runtime.getSettings = async () => settings
  const response = await send(harness, 'settings/get', null)
  const value = (await readRpc(response)).result.value
  assert.deepEqual(value, {
    settings,
    providers: [],
    presets: [],
    rolePresets: listWorkflowPresets(),
  })
})

test('normalizes settings updates and returns the client envelope without losing host options', async () => {
  const harness = makeHarness()
  const updated = { ...defaultSettings(), repoPath: harness.repoPath, revision: 2, pollIntervalMs: 5000 }
  const response = await send(harness, 'settings/update', { settings: updated })
  const value = (await readRpc(response)).result.value
  assert.deepEqual(value, {
    settings: updated,
    providers: [],
    presets: [],
    rolePresets: listWorkflowPresets(),
  })
  assert.deepEqual(harness.calls.find(call => call.method === 'updateSettings').args[0], updated)

  const invalid = await send(harness, 'settings/update', { settings: { ...updated, unexpected: true } })
  assertFailure(await readRpc(invalid), 'invalid-input')
  assert.equal(harness.calls.filter(call => call.method === 'updateSettings').length, 1)

  const conflict = makeHarness({ runtimeOverrides: {
    async updateSettings() { throw Object.assign(new Error('revision conflict'), { rpcCode: 'revision-conflict' }) },
  } })
  const conflicted = await send(conflict, 'settings/update', { settings: updated })
  assertFailure(await readRpc(conflicted), 'revision-conflict')
})

test('returns the packaged styles as an exact JSON string', async () => {
  const css = await readFile(new URL('../client.css', import.meta.url), 'utf8')
  const harness = makeHarness()
  const response = await send(harness, 'styles', null)
  assert.match(response.headers.get('content-type'), /^application\/json\b/)
  const body = await readRpc(response)
  assert.equal(body.result.value, css)
})

test('aborted requests do not reach runtime dispatch', async () => {
  let resolveReady
  const ready = new Promise(resolve => { resolveReady = resolve })
  const harness = makeHarness({ runtimeOverrides: { ready } })
  const route = harness.routes.get('/api/jingwei/snapshot')
  const controller = new AbortController()
  const pathname = '/api/jingwei/snapshot'
  const pending = route.fetch(request(pathname, JSON.stringify(message('snapshot', {})), { signal: controller.signal }))
  controller.abort()
  resolveReady()
  assertFailure(await readRpc(await pending), 'aborted')
  assert.equal(harness.calls.some(call => call.method === 'snapshot'), false)
})


test('UI lock reads expose only generic lock metadata and missing-source snapshots stay empty', async () => {
  const harness = makeHarness({ runtimeOverrides: {
    async settingsLock() { return { locked: true, reasonCode: 'active-work', settingsRevision: 3 } },
  } })
  const locked = await readRpc(await send(harness, 'settings/lock', null))
  assert.deepEqual(locked.result.value, { locked: true, reasonCode: 'active-work', settingsRevision: 3 })
  for (const payload of [null, {}, { sourceSessionId: null }]) {
    const value = (await readRpc(await send(harness, 'snapshot', payload))).result.value
    assert.deepEqual(value.plans, [])
    assert.deepEqual(value.planningRequests, [])
  }
  assert.equal(harness.calls.some(call => call.method === 'snapshot'), false)
  assertFailure(await readRpc(await send(harness, 'snapshot', { sourceSessionId: OTHER_ID })), 'source-unavailable')
})
