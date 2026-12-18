import test from 'node:test'
import assert from 'node:assert/strict'

async function harness(t, overrides = {}) {
  const { registerTools } = await import('../tools.js')
  const definitions = new Map()
  const removed = []
  const calls = []
  const result = { value: 'runtime result' }
  const runtime = {
    ready: Promise.resolve(),
    async requestPlan(...args) { calls.push({ method: 'requestPlan', args }); return result },
    async submitPlan(...args) { calls.push({ method: 'submitPlan', args }); return result },
    async snapshot(...args) { calls.push({ method: 'snapshot', args }); return result },
    async decidePlan() { assert.fail('model tools must not approve plans') },
    async decideGate() { assert.fail('model tools must not decide gates') },
    async recoverNode() { assert.fail('model tools must not recover nodes') },
    ...overrides,
  }
  const ctx = {
    tools: {
      register(definition) {
        definitions.set(definition.name, definition)
        return () => { removed.push(definition.name); definitions.delete(definition.name) }
      },
    },
  }
  const dispose = registerTools(ctx, runtime)
  t.after(() => dispose())
  return { definitions, removed, calls, runtime, result, dispose }
}

const inputs = {
  jingwei_start: { goal: '验证工具', requestId: 'stable-request-id' },
  jingwei_submit_plan: { requestId: 'stable-request-id', plan: { title: '验证计划', nodes: [] } },
  jingwei_status: {},
}
const exec = { agent: { id: 'session-owner' }, signal: new AbortController().signal }

test('registers only the three model tools with actual DSH schemas and JSON output rendering', async t => {
  const { definitions, result } = await harness(t)
  assert.deepEqual([...definitions.keys()], Object.keys(inputs))
  for (const definition of definitions.values()) {
    assert.equal(definition.parameters.type, 'object')
    assert.equal(definition.parameters.additionalProperties, false)
    assert.equal(typeof definition.execute, 'function')
    assert.match(definition.description, /当前.*工作流.*角色配置/)
    assert.doesNotMatch(definition.description, /planner|implementer|tester|策划.*实现.*测试/)
    assert.deepEqual(definition.output.schema, { type: 'object', additionalProperties: true })
    assert.deepEqual(definition.output.render({}, result), [{ type: 'text', text: JSON.stringify(result, null, 2) }])
  }
  assert.deepEqual(definitions.get('jingwei_start').parameters.required, ['goal'])
  assert.deepEqual(definitions.get('jingwei_submit_plan').parameters.required, ['requestId', 'plan'])
  const planSchema = definitions.get('jingwei_submit_plan').parameters.properties.plan
  assert.equal(planSchema.type, 'object')
  assert.ok(planSchema.properties.nodes.items.properties.roleId)
  assert.equal(planSchema.properties.nodes.items.properties.roleId.enum, undefined)
  assert.deepEqual(definitions.get('jingwei_status').parameters.properties, {})
})

test('every tool waits for runtime.ready and preserves the raw runtime result', async t => {
  let release
  const ready = new Promise(resolve => { release = resolve })
  const { definitions, calls, result } = await harness(t, { ready })
  const pending = [...definitions].map(([name, definition]) => definition.execute(inputs[name], exec))
  assert.equal(calls.length, 0)
  release()
  assert.deepEqual(await Promise.all(pending), [result, result, result])
  assert.deepEqual(calls.map(call => call.method), ['requestPlan', 'submitPlan', 'snapshot'])
})

test('every tool propagates the same startup failure without calling runtime methods', async t => {
  const failure = new Error('runtime failed to initialize')
  const ready = Promise.reject(failure)
  ready.catch(() => {})
  const { definitions, calls } = await harness(t, { ready })
  for (const [name, definition] of definitions) {
    await assert.rejects(definition.execute(inputs[name], exec), error => error === failure)
  }
  assert.equal(calls.length, 0)
})

test('requires an authentic exec.agent.id rather than caller-supplied session or actor aliases', async t => {
  const { definitions, calls } = await harness(t)
  const invalid = [
    undefined, {}, { sessionId: 'session-owner' }, { session: { id: 'session-owner' } },
    { agent: {} }, { agent: { id: '' } }, { agent: { id: 'agent-owner' } },
    { agent: { id: 'session-' } }, { agent: { id: ' session-owner' } },
    { agent: { id: 'session-owner\n' } }, { agent: { id: 'session-owner\0' } },
    { agent: { id: `session-${'a'.repeat(260)}` } },
    { kind: 'human', sessionId: 'session-owner' },
  ]
  for (const [name, definition] of definitions) {
    for (const actor of invalid) {
      await assert.rejects(definition.execute(inputs[name], actor), /exec\.agent\.id/)
    }
  }
  assert.equal(calls.length, 0)
})

test('start generates a local UUID only when missing, returns it, and passes exec unchanged', async t => {
  const requests = []
  const { definitions } = await harness(t, {
    async requestPlan(args, actualExec) { requests.push({ args, actualExec }); return { ...args, taskId: 'task-plan' } },
  })
  const start = definitions.get('jingwei_start')
  const args = { goal: '本地生成请求键' }
  const first = await start.execute(args, exec)
  const second = await start.execute(args, exec)
  assert.match(first.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(first.requestId, second.requestId)
  assert.equal(requests[0].args.requestId, first.requestId)
  assert.strictEqual(requests[0].actualExec, exec)
  assert.deepEqual(args, { goal: '本地生成请求键' })
  const explicit = await start.execute({ goal: args.goal, requestId: first.requestId }, exec)
  assert.equal(explicit.requestId, first.requestId)
})

test('submit leaves Router authorization to runtime and never creates a human actor', async t => {
  const denied = new Error('only the assigned Router session may submit this plan')
  const { definitions, calls } = await harness(t, {
    async submitPlan(...args) { calls.push({ method: 'submitPlan', args }); throw denied },
  })
  const args = inputs.jingwei_submit_plan
  await assert.rejects(definitions.get('jingwei_submit_plan').execute(args, exec), error => error === denied)
  assert.deepEqual(calls[0].args[0], args)
  assert.strictEqual(calls[0].args[1], exec)
  assert.equal(exec.kind, undefined)
})

test('status is always scoped to the executing agent even if arguments claim another owner', async t => {
  const { definitions, calls } = await harness(t)
  await definitions.get('jingwei_status').execute({ sourceSessionId: 'session-other' }, exec)
  assert.deepEqual(calls[0], { method: 'snapshot', args: [{ sourceSessionId: exec.agent.id }] })
})

test('tool disposal unregisters every tool once and prevents retained definitions from executing', async t => {
  const { definitions, removed, calls, dispose } = await harness(t)
  const retained = [...definitions]
  await dispose()
  await dispose()
  assert.equal(definitions.size, 0)
  assert.deepEqual(removed.slice().sort(), Object.keys(inputs).sort())
  for (const [name, definition] of retained) await assert.rejects(definition.execute(inputs[name], exec), /disposed|卸载/)
  assert.equal(calls.length, 0)
})

test('a failed tool registration unwinds previously registered tools', async () => {
  const { registerTools } = await import('../tools.js')
  const removed = []
  let registrations = 0
  const failure = new Error('second tool registration failed')
  assert.throws(() => registerTools({
    tools: {
      register(definition) {
        if (++registrations === 2) throw failure
        return () => removed.push(definition.name)
      },
    },
  }, { ready: Promise.resolve() }), error => error === failure)
  assert.deepEqual(removed, ['jingwei_start'])
})
