import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { listWorkflowPresets } from '../role-presets/index.js'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const css = await readFile(new URL('../client.css', import.meta.url), 'utf8')

function makeReact() {
  let frame
  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      const childList = children.flat(Infinity).filter(child => child !== false && child !== true && child != null)
      const nextProps = { ...(props || {}) }
      if (childList.length === 1) nextProps.children = childList[0]
      else if (childList.length > 1) nextProps.children = childList
      return { type, props: nextProps, children: childList }
    },
    useState(initial) {
      if (!frame) return [typeof initial === 'function' ? initial() : initial, () => {}]
      const current = frame
      const index = current.index++
      if (!(index in current.values)) current.values[index] = typeof initial === 'function' ? initial() : initial
      return [current.values[index], next => { current.values[index] = typeof next === 'function' ? next(current.values[index]) : next }]
    },
    useRef(initial) {
      if (!frame) return { current: initial }
      const index = frame.index++
      if (!(index in frame.values)) frame.values[index] = { current: initial }
      return frame.values[index]
    },
    useEffect(effect, dependencies) {
      if (!frame) return
      const index = frame.index++
      if (!frame.dependencies[index] || dependencies?.some((value, offset) => frame.dependencies[index][offset] !== value)) {
        frame.dependencies[index] = dependencies
        frame.effects.push(effect)
      }
    },
    renderer(Component, initialProps) {
      const current = { values: [], dependencies: [], effects: [], index: 0 }
      let props = initialProps
      return {
        render(patch) {
          if (patch) props = { ...props, ...patch }
          current.index = 0
          frame = current
          try { return Component(props) } finally { frame = undefined }
        },
        async flush() {
          current.effects.splice(0).forEach(effect => effect())
          for (let index = 0; index < 8; index++) await Promise.resolve()
        },
      }
    },
  }
  return React
}

function loadPlugin({ document } = {}) {
  const React = makeReact()
  let registration
  const window = { crypto: { randomUUID: () => 'generated-id' }, __ModuleLoader__: { load(value) { registration = value } } }
  vm.runInNewContext(source, { window, console, Date, Math, JSON, Map, Set, String, Array, Object, Promise, document })
  const plugin = registration.factory(name => name === 'react' ? React : undefined)
  return { React, plugin, registration }
}

function elements(root, output = []) {
  if (Array.isArray(root)) {
    for (const child of root) elements(child, output)
    return output
  }
  if (!root || typeof root !== 'object' || !('type' in root)) return output
  if (typeof root.type === 'function') return elements(root.type(root.props), output)
  output.push(root)
  for (const child of root.children || []) elements(child, output)
  return output
}

function elementText(element) {
  return (element.children || []).map(child => typeof child === 'string' ? child : child?.type && typeof child.type === 'function' ? elementText(child.type(child.props)) : elementText(child)).join('')
}

test('registers the requested ModuleLoader, conversation view, and settings section', () => {
  const { plugin, registration } = loadPlugin()
  assert.equal(registration.id, 'dsh-jingwei')
  assert.equal(plugin.name, 'dsh-jingwei')
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'connection', 'uiSession'])
  const registrations = []
  const context = {
    get(name) {
      if (name === 'connection') return { rpc: { call: async () => ({ ok: true, value: '' }) } }
      throw new Error(`missing optional service ${name}`)
    },
    slots: {
      inject(name, callback) { callback() },
      register(meta, render) { registrations.push({ meta, render }); return meta },
    },
  }
  plugin.apply(context)
  const conversation = registrations.find(item => item.meta.name === 'conversation.view')
  const settings = registrations.find(item => item.meta.name === 'settings.section')
  assert.equal(conversation?.meta.id, 'dsh-jingwei')
  assert.equal(conversation?.meta.order, 38)
  assert.equal(conversation?.meta.label(), '经纬图')
  assert.equal(settings?.meta.id, 'dsh-jingwei')
  assert.equal(conversation.render({ sessionId: 'session-a' }).props.children.props.sessionId, 'session-a')
  assert.equal(settings.render().props.children.type.name, 'SettingsView')
})


test('passes the optional uiWorkspace opener into the conversation view', () => {
  const { plugin } = loadPlugin()
  const opened = []
  const registrations = []
  const context = {
    get(name) {
      if (name === 'connection') return { rpc: { call: async () => ({ ok: true, value: '' }) } }
      if (name === 'uiWorkspace') return { openSession: sessionId => opened.push(sessionId) }
      return undefined
    },
    slots: {
      inject(name, callback) { callback() },
      register(meta, render) { registrations.push({ meta, render }); return meta },
    },
  }
  plugin.apply(context)
  const conversation = registrations.find(item => item.meta.name === 'conversation.view')
  const view = conversation.render({ sessionId: 'session-source' })
  assert.equal(typeof view.props.children.props.openSession, 'function')
  view.props.children.props.openSession('session-role')
  assert.deepEqual(opened, ['session-role'])
})

test('role session rows open only snapshot session IDs and omit actions without an ID', () => {
  const { plugin } = loadPlugin()
  const calls = []
  const snapshot = {
    plans: [{ id: 'plan', title: '计划', status: 'active', nodes: [] }],
    roleSessions: [
      { roleId: 'planner', name: '规划', sessionId: 'session-planner', status: 'ready' },
      { roleId: 'tester', name: '测试', status: 'waiting' },
      { roleId: 'reviewer', name: '评审', sessionId: '   ', status: 'waiting' },
    ],
    planningRequests: [],
  }
  const tree = plugin.__test.PlanBoard({
    snapshot, sourceReady: true, busy: '', actions: {},
    openSession: sessionId => calls.push(sessionId),
  })
  const open = elements(tree).filter(element => element.type === 'button' && elementText(element) === '打开会话')
  assert.equal(open.length, 1)
  open[0].props.onClick()
  assert.deepEqual(calls, ['session-planner'])
})

test('role session navigation reports failure and stays disabled when the host capability is absent', () => {
  const { React, plugin } = loadPlugin()
  const snapshot = {
    plans: [{ id: 'plan', title: '计划', status: 'active', nodes: [] }],
    roleSessions: [{ roleId: 'planner', name: '规划', sessionId: 'session-planner', status: 'ready' }],
    planningRequests: [],
  }
  const renderer = React.renderer(plugin.__test.PlanBoard, {
    snapshot, sourceReady: true, busy: '', actions: {},
    openSession: () => { throw new Error('workspace offline') },
  })
  let tree = renderer.render()
  const open = button(tree, '打开会话')
  assert.ok(open)
  open.props.onClick()
  tree = renderer.render()
  const sessionRows = elements(tree).filter(element => element.type === 'li' && element.props.className !== 'jw-request-item')
  assert.ok(sessionRows.some(row => elementText(row).includes('打开会话失败：workspace offline')))

  tree = plugin.__test.PlanBoard({ snapshot, sourceReady: true, busy: '', actions: {} })
  const unavailable = elements(tree).filter(element => element.type === 'button' && elementText(element) === '打开会话')
  assert.equal(unavailable.length, 1)
  assert.equal(unavailable[0].props.disabled, true)
  assert.match(elements(tree).map(elementText).join(' '), /宿主.*会话跳转|会话跳转.*宿主/)
})

test('routes every public operation through jingwei RPC with the specified payload', async () => {
  const { plugin } = loadPlugin()
  const calls = []
  const response = {
    'jingwei/styles': '.jw-shell {}',
    'jingwei/snapshot': { settings: {}, plans: [], planningRequests: [], roleSessions: [], taskEventCursor: 4, lastSeq: 8, lastError: '' },
    'jingwei/events/summary': { events: [], after: 0, nextCursor: 0, latestSeq: 0, hasMore: false },
    'jingwei/settings/lock': { locked: false, reasonCode: 'unlocked', settingsRevision: 1 },
    'jingwei/settings/get': { settings: { revision: 1 }, providers: [], presets: [] },
    'jingwei/settings/update': { settings: { revision: 2 }, providers: [], presets: [] },
    'jingwei/planning/request': { requestId: 'r1', taskId: 't1', status: 'queued' },
    'jingwei/plan/decision': { plans: [] },
    'jingwei/gate/decision': { plans: [] },
    'jingwei/node/recover': { plans: [] },
  }
  const api = plugin.__test.createApi(async (...args) => {
    calls.push(args)
    return { ok: true, value: response[args[1]] }
  })
  await api.styles()
  await api.snapshot('session-a')
  await api.snapshot('')
  const eventSummary = { sourceSessionId: 'session-a', planId: 'p1', after: 17, limit: 50 }
  await api.eventSummary(eventSummary)
  await api.settingsLock()
  await api.getSettings()
  const settings = { maxAttempts: 2 }
  await api.updateSettings(settings)
  const request = { sourceSessionId: 'session-a', requestId: 'r1', goal: 'Ship UI' }
  await api.planningRequest(request)
  const plan = { sourceSessionId: 'session-a', planId: 'p1', decision: 'approve', decisionId: 'd1' }
  await api.planDecision(plan)
  const gate = { sourceSessionId: 'session-a', planId: 'p1', nodeId: 'n1', gateId: 'g1', decision: 'reject', decisionId: 'd2', reason: 'missing evidence' }
  await api.gateDecision(gate)
  const recovery = { sourceSessionId: 'session-a', planId: 'p1', nodeId: 'n1', action: 'retry', confirmedSafe: true }
  await api.recoverNode(recovery)
  assert.equal(JSON.stringify(calls), JSON.stringify([
    ['/api', 'jingwei/styles', null],
    ['/api', 'jingwei/snapshot', { sourceSessionId: 'session-a' }],
    ['/api', 'jingwei/snapshot', null],
    ['/api', 'jingwei/events/summary', { sourceSessionId: 'session-a', planId: 'p1', after: 17, limit: 50 }],
    ['/api', 'jingwei/settings/lock', null],
    ['/api', 'jingwei/settings/get', null],
    ['/api', 'jingwei/settings/update', { settings }],
    ['/api', 'jingwei/planning/request', request],
    ['/api', 'jingwei/plan/decision', plan],
    ['/api', 'jingwei/gate/decision', gate],
    ['/api', 'jingwei/node/recover', recovery],
  ]))
})

test('reports RPC errors and tolerates display helpers without rewriting the plan', async () => {
  const { plugin } = loadPlugin()
  const api = plugin.__test.createApi(async () => ({ ok: false, error: { message: 'offline' } }))
  await assert.rejects(api.getSettings(), /offline/)
  const nodes = [
    { id: 'c', dependsOn: ['b'] },
    { id: 'b', dependsOn: ['a'] },
    { id: 'a', dependsOn: [] },
  ]
  assert.equal(plugin.__test.orderedNodes(nodes).map(node => node.id).join(','), 'a,b,c')
  assert.equal(nodes[0].id, 'c')
  assert.equal(plugin.__test.sourceSessionId('', { getSnapshot: () => ({ key: 'session-current' }) }), 'session-current')
  assert.equal(plugin.__test.sourceSessionId('session-explicit', { getSnapshot: () => ({ key: 'session-current' }) }), 'session-explicit')
  assert.deepEqual(plugin.__test.optionsFrom(['local', { id: 'remote', label: '远端' }]).map(item => item.id), ['local', 'remote'])
})

test('plan actions stay manual and are disabled without a source session', () => {
  const { plugin } = loadPlugin()
  const calls = []
  const actions = {
    plan: (...args) => calls.push(args),
    planning: (...args) => calls.push(args),
    gate: (...args) => calls.push(args),
    recover: (...args) => calls.push(args),
  }
  const snapshot = {
    plans: [{ id: 'p1', title: 'Review import flow', goal: 'Add an offline import path', repoPath: 'D:/repo', status: 'awaitingApproval', version: 1, nodes: [] }],
    planningRequests: [], lastSeq: 1, taskEventCursor: 0,
  }
  const tree = plugin.__test.PlanBoard({ snapshot, sourceReady: false, busy: '', actions })
  const rendered = elements(tree)
  const buttons = rendered.filter(element => element.type === 'button')
  const approve = buttons.find(element => elementText(element) === '批准计划')
  const request = buttons.find(element => elementText(element) === '请求规划')
  assert.equal(approve?.props.disabled, true)
  assert.equal(request?.props.disabled, true)
  assert.equal(calls.length, 0)
  const allText = rendered.map(elementText).join(' ')
  assert.match(allText, /当前没有来源会话/)
})

test('PlanBoard exposes owner approval controls for the final delivery state', async () => {
  const { React, plugin } = loadPlugin()
  const calls = []
  const renderer = React.renderer(plugin.__test.PlanBoard, {
    snapshot: { plans: [{ id: 'final-plan', title: '最终交付', goal: '完成', repoPath: 'D:/repo', status: 'awaitingFinalApproval', version: 1, nodes: [] }], planningRequests: [] },
    sourceReady: true, busy: '',
    actions: { plan: (...args) => { calls.push(args); return Promise.resolve({}) } },
  })
  let tree = renderer.render()
  const copy = elements(tree).map(elementText).join(' ')
  assert.match(copy, /等待最终审批/)
  button(tree, '批准最终交付').props.onClick()
  assert.deepEqual(calls[0], ['final-plan', 'approve', '', 'final'])
  button(tree, '拒绝最终交付').props.onClick()
  tree = renderer.render()
  assert.ok(button(tree, '确认拒绝最终交付'))
  button(tree, '确认拒绝最终交付').props.onClick()
  await Promise.resolve()
  assert.deepEqual(calls[1], ['final-plan', 'reject', '', 'final'])
})

test('keeps rejection confirmation tied to its captured approval phase after refresh', async () => {
  const { React, plugin } = loadPlugin()
  const initial = { plans: [{ id: 'p-refresh', title: '计划', goal: '完成', repoPath: 'D:/repo', status: 'awaitingApproval', version: 1, nodes: [] }], planningRequests: [] }
  const final = { plans: [{ ...initial.plans[0], status: 'awaitingFinalApproval' }], planningRequests: [] }
  const calls = []
  const renderer = React.renderer(plugin.__test.PlanBoard, {
    snapshot: initial, sourceReady: true, busy: '', actions: { plan: (...args) => { calls.push(args); return Promise.resolve(final) } },
  })
  let tree = renderer.render()
  button(tree, '拒绝计划').props.onClick()
  tree = renderer.render({ snapshot: final })
  assert.ok(button(tree, '确认拒绝'))
  assert.equal(button(tree, '确认拒绝最终交付'), undefined)
  button(tree, '确认拒绝').props.onClick()
  await Promise.resolve()
  assert.deepEqual(calls, [['p-refresh', 'reject', '', 'initial']])
})

test('ConversationView forwards the frozen approval phase to RPC', async () => {
  const { React, plugin } = loadPlugin()
  const snapshot = { plans: [{ id: 'final-plan', title: '最终交付', goal: '完成', repoPath: 'D:/repo', status: 'awaitingFinalApproval', version: 1, nodes: [] }], planningRequests: [] }
  const calls = []
  const renderer = React.renderer(plugin.__test.ConversationView, {
    sessionId: 'session-owner', initialSnapshot: snapshot,
    api: {
      planDecision: async payload => { calls.push(payload); return snapshot },
    },
  })
  const tree = renderer.render()
  button(tree, '批准最终交付').props.onClick()
  await renderer.flush()
  assert.equal(JSON.stringify(calls), JSON.stringify([{ sourceSessionId: 'session-owner', planId: 'final-plan', decision: 'approve', decisionId: 'generated-id', phase: 'final' }]))
})

function fixtureSettings() {
  const rolePresets = listWorkflowPresets()
  return {
    settings: {
      schemaVersion: 2, revision: 1, workflowPresetId: rolePresets[0].id,
      repoPath: 'D:/workspace/project', maxAttempts: 3, requirePlanApproval: true, requireFinalApproval: true,
      router: { id: 'router', name: '经纬 Router', responsibility: '规划与汇总', presetId: 'dsh-stack', provider: '', model: '', systemPrompt: '只读规划', rules: [], skills: [], accessMode: 'read', writeScopes: [] },
      roles: structuredClone(rolePresets[0].roles),
      commandChecks: [{ id: 'unit', name: '单元测试', executable: 'node', args: ['--test'], workingDirectory: '.', timeoutMs: 120000, required: true }],
    },
    providers: [{ id: 'local', label: '本地模型', models: [{ id: 'coder', label: 'Coder' }] }],
    presets: [{ id: 'dsh-stack', label: 'DeepSeek Stack' }], rolePresets,
  }
}

async function setupSettings({ data = fixtureSettings(), snapshot = { configurationLocked: false }, api: overrides = {} } = {}) {
  const { React, plugin } = loadPlugin()
  const calls = []
  const api = {
    getSettings: async () => structuredClone(data),
    settingsLock: async () => { calls.push(['settingsLock']); return { locked: snapshot.configurationLocked === true, reasonCode: 'active-work', settingsRevision: 1 } },
    updateSettings: async settings => { calls.push(['update', settings]); return { ...data, settings } },
    ...overrides,
  }
  const renderer = React.renderer(plugin.__test.SettingsView, { api })
  renderer.render()
  await renderer.flush()
  return { ...renderer, calls, api, data, plugin, React }
}

function controlRows(root, inheritedDisabled = false, output = []) {
  if (Array.isArray(root)) { root.forEach(child => controlRows(child, inheritedDisabled, output)); return output }
  if (!root || typeof root !== 'object' || !root.type) return output
  if (typeof root.type === 'function') return controlRows(root.type(root.props), inheritedDisabled, output)
  const disabled = inheritedDisabled || !!root.props.disabled
  if (['button', 'input', 'textarea', 'select'].includes(root.type)) output.push({ element: root, disabled })
  for (const child of root.children || []) controlRows(child, disabled, output)
  return output
}

function byId(tree, id) { return elements(tree).find(element => element.props.id === id) }
function button(tree, label) { return elements(tree).find(element => element.type === 'button' && elementText(element) === label) }

test('settings show all six workflow choices, professional roles, phases, and accessible labels', async () => {
  const view = await setupSettings()
  const tree = view.render()
  const select = byId(tree, 'jw-workflow-preset')
  assert.ok(select, 'a workflow selector is required')
  assert.deepEqual(select.children.filter(child => child.type === 'option').map(child => child.props.value), view.data.rolePresets.map(preset => preset.id))
  assert.ok(elements(tree).some(element => element.type === 'label' && element.props.htmlFor === select.props.id))
  const copy = elements(tree).map(elementText).join(' ')
  assert.match(copy, /建议阶段/)
  assert.match(copy, /技术架构师/)
  assert.match(copy, /发布准备与最终审批/)
  assert.doesNotMatch(copy, /三位 Worker|三位角色/)
  assert.ok(view.calls.some(([kind]) => kind === 'settingsLock'), 'configuration lock must use the metadata-only endpoint')
  for (const { element } of controlRows(tree)) {
    if (element.type === 'button') continue
    assert.ok(element.props['aria-label'] || elements(tree).some(label => label.type === 'label' && (label.props.htmlFor === element.props.id || elements(label).includes(element))), `missing accessible label: ${element.props.id || element.type}`)
  }
})

test('workflow switch confirms reset, keeps only matching model preferences, and saves workflowPresetId', async () => {
  const data = fixtureSettings()
  const oldRole = data.settings.roles[0]
  Object.assign(oldRole, { provider: 'local', model: 'coder', presetId: 'custom-session-preset', systemPrompt: 'old edited prompt', rules: ['old rule'], skills: ['old skill'], accessMode: 'write', writeScopes: ['unsafe/'] })
  const target = data.rolePresets[1]
  target.roles[0].id = oldRole.id
  const templateRole = structuredClone(target.roles[0])
  const view = await setupSettings({ data })
  byId(view.render(), 'jw-workflow-preset').props.onChange({ target: { value: target.id } })
  let tree = view.render()
  assert.equal(byId(tree, 'jw-workflow-preset').props.value, data.settings.workflowPresetId, 'selection must wait for confirmation')
  assert.match(elements(tree).map(elementText).join(' '), /重置.*角色|角色.*重置/)
  const confirm = button(tree, '确认切换工作流')
  assert.ok(confirm)
  confirm.props.onClick()
  tree = view.render()
  assert.equal(byId(tree, 'jw-workflow-preset').props.value, target.id)
  await tree.props.onSubmit({ preventDefault() {} })
  const saved = view.calls.find(([kind]) => kind === 'update')?.[1]
  assert.equal(saved.workflowPresetId, target.id)
  assert.equal(saved.roles.length, target.roles.length)
  assert.equal(saved.roles[0].provider, oldRole.provider)
  assert.equal(saved.roles[0].model, oldRole.model)
  assert.equal(saved.roles[0].presetId, oldRole.presetId)
  assert.equal(saved.roles[0].name, templateRole.name)
  assert.equal(saved.roles[0].systemPrompt, templateRole.systemPrompt)
  assert.deepEqual(Array.from(saved.roles[0].rules), templateRole.rules)
  assert.deepEqual(Array.from(saved.roles[0].skills), templateRole.skills)
  assert.ok(saved.roles.every(role => role.accessMode === 'read' && role.writeScopes.length === 0))
  assert.equal(data.settings.roles[0].systemPrompt, 'old edited prompt', 'switch must not mutate the RPC response')
})

test('a cancelled workflow change leaves current role edits untouched', async () => {
  const view = await setupSettings()
  const roleId = view.data.settings.roles[0].id
  byId(view.render(), `jw-profile-${roleId}-prompt`).props.onChange({ target: { value: 'keep this draft' } })
  byId(view.render(), 'jw-workflow-preset').props.onChange({ target: { value: 'video-editing' } })
  const cancel = button(view.render(), '取消切换')
  assert.ok(cancel)
  cancel.props.onClick()
  assert.equal(byId(view.render(), `jw-profile-${roleId}-prompt`).props.value, 'keep this draft')
})

test('active planning or plans lock every execution setting but not plan approvals', async () => {
  const view = await setupSettings({ snapshot: { configurationLocked: true, configurationLockReason: '存在进行中的规划请求' } })
  const tree = view.render()
  const executionControls = controlRows(tree).filter(({ element }) => !['jw-refresh-lock'].includes(element.props.id))
  assert.ok(executionControls.length > 20)
  assert.ok(executionControls.every(row => row.disabled), 'all execution editors and save actions must be locked')
  assert.match(elements(tree).map(elementText).join(' '), /存在未完成的规划或计划/)
  await tree.props.onSubmit({ preventDefault() {} })
  assert.equal(view.calls.filter(([kind]) => kind === 'update').length, 0)
  const board = view.plugin.__test.PlanBoard({ snapshot: { configurationLocked: true, plans: [{ id: 'p', title: '人工审批', status: 'awaitingApproval', nodes: [] }] }, sourceReady: true, busy: '', actions: {} })
  assert.equal(button(board, '批准计划').props.disabled, false)
})

test('configuration lock lookup failure is fail-closed and can be retried', async () => {
  let count = 0
  const view = await setupSettings({ api: { settingsLock: async () => { if (count++ === 0) throw new Error('lock offline'); return { locked: false } } } })
  const tree = view.render()
  const controls = controlRows(tree)
  assert.ok(controls.filter(row => row.element.props.id !== 'jw-refresh-lock').every(row => row.disabled))
  assert.match(elements(tree).map(elementText).join(' '), /lock offline/)
  const retry = byId(tree, 'jw-refresh-lock')
  assert.ok(retry)
  await retry.props.onClick()
  assert.equal(byId(view.render(), 'jw-workflow-preset').props.disabled, false)
})

test('saving disables every editor and action until the request settles', async () => {
  let release
  let payload
  const pending = new Promise(resolve => { release = resolve })
  const data = fixtureSettings()
  const view = await setupSettings({ data, api: { updateSettings: async settings => { payload = settings; await pending; return { ...data, settings } } } })
  const savePromise = view.render().props.onSubmit({ preventDefault() {} })
  let tree = view.render()
  assert.ok(controlRows(tree).every(row => row.disabled), 'no controls may stay actionable during save')
  const provider = byId(tree, `jw-profile-${data.settings.roles[0].id}-provider`)
  provider.props.onChange({ target: { value: 'must-not-change' } })
  button(tree, '添加命令').props.onClick()
  release()
  await savePromise
  tree = view.render()
  assert.equal(payload.roles[0].provider, '')
  assert.equal(byId(tree, `jw-profile-${data.settings.roles[0].id}-provider`).props.value, '')
  assert.equal(elements(tree).filter(element => element.type === 'fieldset' && element.props.className === 'jw-command').length, data.settings.commandChecks.length)
})

test('plan selection, gate, rejection and recovery actions are disabled during a mutation', () => {
  const { React, plugin } = loadPlugin()
  const renderer = React.renderer(plugin.__test.PlanBoard, {
    sourceReady: true, busy: '', actions: {},
    snapshot: { plans: [{ id: 'p', title: 'Plan', status: 'awaitingApproval', nodes: [{ id: 'n', title: 'Node', roleId: 'tester', status: 'blocked', gates: [{ id: 'g', type: 'human', status: 'awaitingHuman' }] }] }] },
  })
  button(renderer.render(), '拒绝计划').props.onClick()
  let tree = renderer.render({ busy: 'saving' })
  assert.ok(controlRows(tree).every(row => row.disabled), 'all plan actions and inputs must be disabled while busy')
  const nodeRenderer = React.renderer(plugin.__test.RouteNode, {
    node: { id: 'n', planId: 'p', status: 'blocked', gates: [{ id: 'g', type: 'human', status: 'awaitingHuman' }] },
    index: 0, nodeTitles: new Map(), sourceReady: true, busy: 'gate:g', rejectTarget: { kind: 'gate', nodeId: 'n', gateId: 'g' }, reason: '', safeNode: 'n',
  })
  tree = nodeRenderer.render()
  assert.ok(controlRows(tree).every(row => row.disabled))
})

test('untrusted role copy is text and executable artifact URLs are not links', async () => {
  const data = fixtureSettings()
  const attack = '<img src=x onerror="window.compromised=true">'
  data.settings.roles[0].name = attack
  data.settings.roles[0].systemPrompt = '<script>window.compromised=true</script>'
  data.rolePresets[0].description = attack
  const view = await setupSettings({ data })
  const rendered = elements(view.render())
  assert.ok(rendered.some(element => element.children.includes(attack)))
  assert.ok(rendered.every(element => !element.props.dangerouslySetInnerHTML))
  const node = view.plugin.__test.RouteNode({
    node: { id: 'x', result: { artifacts: [{ id: 'a', url: 'javascript:alert(1)', title: attack }, { id: 'b', url: 'https://example.com/report', title: '安全链接' }] } },
    index: 0, nodeTitles: new Map(), sourceReady: true, busy: '',
  })
  assert.equal(elements(node).filter(element => element.type === 'a').length, 1)
  assert.equal(elements(node).find(element => element.type === 'a').props.href, 'https://example.com/report')
  assert.doesNotMatch(source, /dangerouslySetInnerHTML|\.innerHTML\s*=/)
})

test('tabs support arrow, Home and End keyboard navigation', () => {
  const { React, plugin } = loadPlugin()
  const view = React.renderer(plugin.__test.ConversationView, { api: {}, sessionId: 'session-main', initialSnapshot: { plans: [] } })
  function raw(root, output = []) {
    if (!root || typeof root !== 'object' || typeof root.type === 'function') return output
    output.push(root)
    for (const child of root.children || []) raw(child, output)
    return output
  }
  let tree = view.render()
  let tabs = raw(tree).filter(element => element.props.role === 'tab')
  assert.equal(typeof tabs[0].props.onKeyDown, 'function')
  let focused = -1
  const targets = tabs.map((_, index) => ({ focus() { focused = index } }))
  tabs[0].props.onKeyDown({ key: 'ArrowRight', preventDefault() {}, currentTarget: { parentElement: { querySelectorAll: () => targets } } })
  tree = view.render()
  tabs = raw(tree).filter(element => element.props.role === 'tab')
  assert.equal(tabs[1].props['aria-selected'], true)
  assert.equal(focused, 1)
  tabs[1].props.onKeyDown({ key: 'End', preventDefault() {}, currentTarget: { parentElement: { querySelectorAll: () => targets } } })
  assert.equal(raw(view.render()).filter(element => element.props.role === 'tab')[2].props['aria-selected'], true)
  tabs[1].props.onKeyDown({ key: 'Home', preventDefault() {}, currentTarget: { parentElement: { querySelectorAll: () => targets } } })
  assert.equal(raw(view.render()).filter(element => element.props.role === 'tab')[0].props['aria-selected'], true)
})

test('paper layout retains responsive, focus and minimum touch target rules', () => {
  assert.match(css, /@media\s*\(max-width:\s*760px\)/)
  assert.match(css, /minmax\(0,\s*1fr\)/)
  assert.match(css, /focus-visible/)
  assert.match(css, /min-height:\s*44px/)
  assert.match(css, /\.jw-artifact-link[^}]*min-height:\s*44px/s)
  assert.match(css, /prefers-reduced-motion/)
})

test('progress and artifact descriptions span the card width', () => {
  assert.match(css, /\.jw-progress-list p\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s)
  assert.match(css, /\.jw-artifact-list p,\s*\.jw-artifact-list a\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/s)
})


test('workbench deduplicates submitted requests and separates history and human work', () => {
  const { React, plugin } = loadPlugin()
  const plans = [
    { id: 'p-approve', title: '初审计划', status: 'awaitingApproval', nodes: [] },
    { id: 'p-command', title: '命令运行', status: 'active', nodes: [{ id: 'n-command', status: 'awaitingGate', gates: [{ type: 'command', status: 'pending' }] }] },
    { id: 'p-history', title: '历史计划', status: 'completed', nodes: [] },
  ]
  const view = React.renderer(plugin.__test.PlanBoard, { sourceReady: true, sourceSessionId: 'session-a', busy: '', actions: {}, snapshot: { plans, planningRequests: [
    { requestId: 'linked-request', planId: 'p-approve', status: 'submitted', goal: '已转计划' },
    { requestId: 'pending-submission', status: 'awaitingSubmission', goal: 'Router 待补交' },
  ] } })
  let tree = view.render()
  assert.equal(elements(tree).filter(e => e.type === 'button' && e.props.className === 'jw-inbox-item').length, 2)
  assert.equal(elements(tree).filter(e => e.type === 'li' && e.props['data-request-id'] === 'linked-request').length, 0)
  assert.match(elementText(tree), /待补交计划/)
  byId(tree, 'jw-category-filter').props.onChange({ target: { value: 'history' } })
  tree = view.render()
  assert.ok(elements(tree).some(e => e.props.className?.includes('jw-plan-choice') && elementText(e).includes('历史计划')))
  byId(tree, 'jw-history-search').props.onChange({ target: { value: 'linked-request' } })
  byId(tree, 'jw-category-filter').props.onChange({ target: { value: 'all' } })
  assert.ok(elements(view.render()).some(e => e.props.className?.includes('jw-plan-choice') && elementText(e).includes('初审计划')))
})

test('workbench loads owner event pages on demand, retries errors, and ignores old owner responses', async () => {
  const { React, plugin } = loadPlugin()
  const calls = []
  let release
  let fail = true
  const renderer = React.renderer(plugin.__test.PlanBoard, {
    sourceReady: true, sourceSessionId: 'session-a', busy: '',
    snapshot: { lastSeq: 120, taskEventCursor: 19, plans: [{ id: 'plan-a', title: 'Owner A', status: 'active', nodes: [] }] },
    actions: { events: payload => { calls.push(payload); if (fail) return Promise.reject(new Error('events offline')); return new Promise(resolve => { release = resolve }) } },
  })
  let tree = renderer.render()
  assert.equal(calls.length, 0, 'the event endpoint must remain lazy')
  const initialText = elements(tree).map(elementText).join(' ')
  assert.match(initialText, /经纬全局序号 120/)
  assert.match(initialText, /任务源游标 19/)
  button(tree, '读取本地事件').props.onClick()
  assert.equal(calls.length, 1)
  assert.equal(JSON.stringify(calls[0]), JSON.stringify({ planId: 'plan-a', after: 0, limit: 50 }))
  await renderer.flush()
  tree = renderer.render()
  assert.match(elements(tree).map(elementText).join(' '), /events offline/)
  fail = false
  button(tree, '重试事件读取').props.onClick()
  assert.equal(calls.length, 2)
  const oldRelease = release
  tree = renderer.render()
  assert.ok(button(tree, '读取中…'))
  tree = renderer.render({ sourceSessionId: 'session-b', snapshot: { lastSeq: 200, taskEventCursor: 27, plans: [{ id: 'plan-b', title: 'Owner B', status: 'active', nodes: [] }] } })
  oldRelease({ events: [{ seq: 111, at: '2026-12-18T10:00:00+08:00', type: 'plan.updated', planId: 'plan-a', status: 'active' }], after: 0, nextCursor: 111, latestSeq: 120, hasMore: false })
  await renderer.flush()
  tree = renderer.render()
  const ownerBText = elements(tree).map(elementText).join(' ')
  assert.doesNotMatch(ownerBText, /plan\.updated|Owner A/)
  assert.match(ownerBText, /经纬全局序号 200/)
  assert.match(ownerBText, /任务源游标 27/)
})

test('workspace tabs keep text labels and hide their inline SVG icons from assistive technology', () => {
  const { React, plugin } = loadPlugin()
  const tree = React.renderer(plugin.__test.ConversationView, { api: {}, sessionId: 'session-owner', initialSnapshot: { plans: [] } }).render()
  const tabs = elements(tree).filter(element => element.props.role === 'tab')
  assert.deepEqual(tabs.map(elementText), ['经纬图', '百工', '绳墨'])
  for (const tab of tabs) {
    const icon = elements(tab).find(element => element.type === 'svg')
    assert.ok(icon, `missing inline SVG for ${elementText(tab)}`)
    assert.equal(icon.props['aria-hidden'], true)
    assert.equal(icon.props.focusable, 'false')
  }
})

test('inbox plan location focuses a real focusable plan detail target', async () => {
  let tree
  const focused = []
  const document = {
    getElementById(id) {
      if (!elements(tree).some(element => element.props.id === id)) return null
      return { scrollIntoView() {}, focus() { focused.push(id) } }
    },
  }
  const { React, plugin } = loadPlugin({ document })
  const renderer = React.renderer(plugin.__test.PlanBoard, {
    snapshot: { plans: [{ id: 'focus-plan', title: '待审批计划', goal: '审批计划', repoPath: 'D:/repo', status: 'awaitingApproval', nodes: [] }], planningRequests: [] },
    sourceReady: true,
    busy: '',
    actions: {},
  })
  tree = renderer.render()
  const inboxItem = elements(tree).find(element => element.props.className === 'jw-inbox-item')
  assert.ok(inboxItem, 'the pending plan must appear in the inbox')
  inboxItem.props.onClick()
  tree = renderer.render()
  await renderer.flush()
  assert.deepEqual(focused, ['jw-plan-detail'])
})
test('a mutation response from the previous owner cannot replace the newly selected snapshot', async () => {
  const { React, plugin } = loadPlugin()
  const snapshotA = { plans: [{ id: 'plan-a', title: 'Owner A plan', status: 'awaitingApproval', nodes: [] }], planningRequests: [] }
  const snapshotB = { plans: [{ id: 'plan-b', title: 'Owner B plan', status: 'active', nodes: [] }], planningRequests: [] }
  let release
  const renderer = React.renderer(plugin.__test.ConversationView, {
    sessionId: 'session-a', initialSnapshot: snapshotA,
    api: { planDecision: () => new Promise(resolve => { release = resolve }) },
  })
  button(renderer.render(), '批准计划').props.onClick()
  renderer.render({ sessionId: 'session-b', initialSnapshot: snapshotB })
  release(snapshotA)
  await renderer.flush()
  assert.match(elements(renderer.render()).map(elementText).join(' '), /Owner B plan/)
  assert.doesNotMatch(elements(renderer.render()).map(elementText).join(' '), /Owner A plan/)
  renderer.render({ sessionId: 'session-a', initialSnapshot: snapshotA })
  await renderer.flush()
  assert.equal(button(renderer.render(), '批准计划').props.disabled, false, 'a resolved old-owner mutation must not leave its owner locked')
})
