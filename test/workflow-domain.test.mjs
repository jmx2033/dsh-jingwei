import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultSettings } from '../settings.js'
import { createInitialState, createPlan, reduceJingweiEvent, validatePlan } from '../domain.js'

function snapshot() {
  return {
    workflowPresetId: 'software-it', workflowVersion: 1, label: '软件与 IT 交付',
    roles: defaultSettings().roles,
    phases: [{
      id: 'requirements', title: '需求契约', roleId: 'planner', dependsOn: [],
      deliverables: ['可验证需求'], acceptance: ['说明输入和交付范围'], gates: [],
    }],
  }
}

function planInput(extra = {}) {
  return {
    id: 'plan-workflow', title: '冻结工作流配置', goal: '保持历史执行契约不变', repoPath: process.cwd(),
    nodes: [{ id: 'requirements', title: '分析需求', roleId: 'planner', acceptance: ['交付契约'] }],
    ...extra,
  }
}

function event(seq, type, data) {
  return { seq, type, at: `2026-12-17T00:00:0${seq}.000Z`, data }
}

test('retains a detached workflow snapshot across plan normalization', () => {
  const workflowSnapshot = snapshot()
  const plan = createPlan(planInput({ workflowSnapshot }))
  assert.deepEqual(plan.workflowSnapshot, workflowSnapshot)
  workflowSnapshot.roles[0].systemPrompt = 'later edit'
  assert.notEqual(plan.workflowSnapshot.roles[0].systemPrompt, 'later edit')
  assert.deepEqual(validatePlan(plan).workflowSnapshot, plan.workflowSnapshot)
})

test('accepts registered non-legacy roles and rejects roles outside the frozen snapshot', () => {
  assert.equal(createPlan(planInput({ nodes: [{
    id: 'architecture', title: '技术架构', roleId: 'architect', acceptance: ['说明技术取舍'],
  }] })).nodes[0].roleId, 'architect')
  const workflowSnapshot = snapshot()
  assert.throws(() => createPlan(planInput({ workflowSnapshot, nodes: [{
    id: 'out-of-scope', title: '越界角色', roleId: 'not-a-worker', acceptance: ['不得执行'],
  }] })), /unknown Worker role/)
  assert.throws(() => createPlan(planInput({ workflowSnapshot, nodes: [{
    id: 'router-worker', title: '非法角色', roleId: 'router', acceptance: ['不得执行'],
  }] })), /unknown Worker role/)
})

test('binds submitted plans to the persisted request snapshot rather than Router input', () => {
  const workflowSnapshot = snapshot()
  let state = reduceJingweiEvent(createInitialState(), event(1, 'planning.requested', {
    requestId: 'request-workflow', ownerSessionId: 'session-owner', routerSessionId: 'session-router',
    repoPath: process.cwd(), goal: '生成软件计划', workflowSnapshot,
  }))
  assert.deepEqual(state.planningRequests[0].workflowSnapshot, workflowSnapshot)
  const altered = structuredClone(workflowSnapshot)
  altered.roles[0].systemPrompt = 'Router must not replace the frozen role instructions'
  state = reduceJingweiEvent(state, event(2, 'planning.submitted', {
    requestId: 'request-workflow', ownerSessionId: 'session-owner',
    plan: planInput({ workflowSnapshot: altered }),
  }))
  assert.deepEqual(state.plans[0].workflowSnapshot, workflowSnapshot)
  const replayed = [
    event(1, 'planning.requested', {
      requestId: 'request-workflow', ownerSessionId: 'session-owner', routerSessionId: 'session-router',
      repoPath: process.cwd(), goal: '生成软件计划', workflowSnapshot,
    }),
    event(2, 'planning.submitted', {
      requestId: 'request-workflow', ownerSessionId: 'session-owner', plan: planInput({ workflowSnapshot: altered }),
    }),
  ].reduce(reduceJingweiEvent, createInitialState())
  assert.deepEqual(replayed, state)
})

test('keeps snapshot-bearing planning requests idempotent by value and rejects conflicts', () => {
  const data = {
    requestId: 'request-repeat', ownerSessionId: 'session-owner', repoPath: process.cwd(),
    routerSessionId: 'session-router', goal: '同一规划', workflowSnapshot: snapshot(),
  }
  const state = reduceJingweiEvent(createInitialState(), event(1, 'planning.requested', data))
  assert.doesNotThrow(() => reduceJingweiEvent(state, event(2, 'planning.requested', structuredClone(data))))
  const changed = structuredClone(data)
  changed.workflowSnapshot.roles[0].systemPrompt += 'changed'
  assert.throws(() => reduceJingweiEvent(state, event(2, 'planning.requested', changed)), /content conflict/)
})

test('replays legacy plans without synthesizing historical role configuration', () => {
  const state = reduceJingweiEvent(createInitialState(), event(1, 'plan.created', { plan: planInput() }))
  assert.equal(state.plans[0].nodes[0].roleId, 'planner')
  assert.equal(state.plans[0].workflowSnapshot, undefined)
})
