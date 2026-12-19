import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  approvePlan,
  createInitialState,
  createPlan,
  readyNodeIds,
  reduceJingweiEvent,
  transitionNode,
  transitionPlan,
  topologicalOrder,
  validatePlan,
} from '../domain.js'

function planInput(overrides = {}) {
  return {
    id: 'plan-demo',
    title: '演示目标',
    goal: '补齐一个小型交付闭环',
    repoPath: process.cwd(),
    nodes: [
      {
        id: 'plan-step', title: '制定契约', roleId: 'planner', acceptance: ['产出契约'], outputContract: '契约报告',
        gates: [{ id: 'plan-human', type: 'human', required: true }],
      },
      {
        id: 'implement-step', title: '实现功能', roleId: 'implementer', dependsOn: ['plan-step'],
        acceptance: ['代码可运行'], outputContract: 'diff', gates: [{ id: 'impl-check', type: 'command', required: true }],
      },
    ],
    ...overrides,
  }
}

function event(seq, type, data) {
  return { seq, type, at: new Date(1_700_000_000_000 + seq * 1000).toISOString(), data }
}

test('validates DAG references and returns a stable topological order', () => {
  const plan = createPlan(planInput())
  assert.deepEqual(topologicalOrder(plan.nodes), ['plan-step', 'implement-step'])
  const active = approvePlan(transitionPlan(plan, 'awaitingApproval'))
  assert.deepEqual(readyNodeIds(active), ['plan-step'])
  assert.equal(active.nodes[1].status, 'waitingDeps')
})

test('rejects missing dependencies, cycles, duplicate node ids and unknown roles', () => {
  assert.throws(() => validatePlan(planInput({ nodes: planInput().nodes.map(node => ({ ...node, dependsOn: node.id === 'implement-step' ? ['missing'] : [] })) })), /missing node/)
  assert.throws(() => validatePlan(planInput({ nodes: planInput().nodes.map(node => ({ ...node, dependsOn: node.id === 'plan-step' ? ['implement-step'] : ['plan-step'] })) })), /dependency cycle/)
  assert.throws(() => validatePlan(planInput({ nodes: [...planInput().nodes, { ...planInput().nodes[0] }] })), /ids must be unique/)
  assert.throws(() => validatePlan(planInput({ nodes: [{ ...planInput().nodes[0], roleId: 'router' }] })), /unknown Worker role/)
  assert.throws(() => validatePlan(planInput({ repoPath: 'relative/repo' })), /must be absolute/)
})

test('enforces node and plan state transitions', () => {
  const plan = createPlan(planInput())
  assert.throws(() => transitionPlan(plan, 'active'), /cannot transition from draft to active/)
  assert.throws(() => transitionNode(plan.nodes[0], 'done'), /cannot transition from planned to done/)
  const awaiting = transitionPlan(plan, 'awaitingApproval')
  const active = approvePlan(awaiting)
  assert.equal(active.status, 'active')
  assert.equal(active.nodes[0].status, 'ready')
  assert.equal(transitionNode(active.nodes[0], 'queued').status, 'queued')
})

test('replays approval, dispatch, progress and passing gate into the next ready node', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  append('plan.created', { plan: createPlan(planInput()) })
  append('plan.approval.requested', { planId: 'plan-demo' })
  append('plan.approved', { planId: 'plan-demo' })
  append('node.status.changed', { planId: 'plan-demo', nodeId: 'plan-step', status: 'queued' })
  append('node.dispatched', { planId: 'plan-demo', nodeId: 'plan-step', taskId: 'collab-1', workerSessionId: 'session-planner', attempt: 1 })
  append('node.progress', { planId: 'plan-demo', nodeId: 'plan-step', at: new Date().toISOString(), phase: 'check', summary: '契约已整理' })
  append('node.result', { planId: 'plan-demo', nodeId: 'plan-step', result: { summary: '契约完成', changedFiles: [], openIssues: [] } })
  append('node.gate.result', { planId: 'plan-demo', nodeId: 'plan-step', gateId: 'plan-human', status: 'approved', evidence: '人工确认' })
  const plan = state.plans[0]
  assert.equal(state.lastSeq, 8)
  assert.equal(plan.nodes[0].status, 'done')
  assert.equal(plan.nodes[0].collabTaskId, 'collab-1')
  assert.equal(plan.nodes[0].progress.length, 1)
  assert.equal(plan.nodes[1].status, 'ready')
  assert.deepEqual(readyNodeIds(plan), ['implement-step'])
})

test('persists planning request ownership and links a submitted plan idempotently', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  const request = {
    requestId: 'planning-request-1', ownerSessionId: 'session-owner',
    repoPath: process.cwd(), goal: '完成经纬节点', routerSessionId: 'session-router', requireFinalApproval: true,
  }

  append('planning.requested', request)
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'planning.requested', {
    ...request, ownerSessionId: 'session-other',
  })), /owner|conflict/i)
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'planning.requested', {
    ...request, requireFinalApproval: false,
  })), /conflict/i)
  const submitted = {
    requestId: request.requestId,
    ownerSessionId: request.ownerSessionId,
    plan: { ...createPlan(planInput({ id: 'plan-request-1' })), requireFinalApproval: false },
  }
  append('planning.submitted', submitted)
  append('planning.submitted', submitted)
  append('planning.task.linked', { requestId: request.requestId, taskId: 'collab-planning-1' })

  assert.equal(state.planningRequests.length, 1)
  assert.equal(state.planningRequests[0].ownerSessionId, 'session-owner')
  assert.equal(state.planningRequests[0].requireFinalApproval, true)
  assert.equal(state.planningRequests[0].taskId, 'collab-planning-1')
  assert.equal(state.planningRequests[0].planId, 'plan-request-1')
  assert.equal(state.plans.length, 1)
  assert.equal(state.plans[0].requestId, request.requestId)
  assert.equal(state.plans[0].requireFinalApproval, true)
  assert.equal(state.plans[0].baseTaskId, 'collab-planning-1')

  const legacyRequest = {
    requestId: 'legacy-request', ownerSessionId: 'session-owner', repoPath: process.cwd(), goal: '旧请求', routerSessionId: '',
    status: 'planning', createdAt: event(1, 'legacy', {}).at, taskId: 'legacy-task', planId: '',
  }
  const legacyState = { ...createInitialState(), lastSeq: 1, planningRequests: [legacyRequest] }
  const migrated = reduceJingweiEvent(legacyState, event(2, 'planning.requested', {
    requestId: legacyRequest.requestId, ownerSessionId: legacyRequest.ownerSessionId,
    repoPath: legacyRequest.repoPath, goal: legacyRequest.goal,
  }))
  assert.equal(migrated.planningRequests[0].requireFinalApproval, false)

  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'planning.submitted', {
    ...submitted, ownerSessionId: 'session-other',
  })), /owner|conflict/i)
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'planning.submitted', {
    ...submitted, plan: createPlan(planInput({ id: 'plan-request-1', title: '冲突计划' })),
  })), /conflict|already/i)
})

test('planning submissions compare repositories with native platform path identity', () => {
  const repoPath = path.join(path.parse(process.cwd()).root, 'JingweiCaseRepo')
  const request = { requestId: 'case-request', ownerSessionId: 'session-owner', repoPath, goal: '路径一致性' }
  const initial = reduceJingweiEvent(createInitialState(), event(1, 'planning.requested', request))
  const submit = candidate => reduceJingweiEvent(initial, event(2, 'planning.submitted', {
    requestId: request.requestId,
    ownerSessionId: request.ownerSessionId,
    plan: planInput({ repoPath: candidate }),
  }))

  const equivalent = `${repoPath}${path.sep}child${path.sep}..${path.sep}`
  assert.equal(submit(equivalent).planningRequests[0].status, 'submitted')
  if (process.platform === 'win32') {
    assert.equal(submit(repoPath.toLowerCase()).planningRequests[0].status, 'submitted')
  } else {
    assert.throws(() => submit(repoPath.toLowerCase()), /repository conflict/)
  }
  assert.throws(() => submit(`${repoPath}-other`), /repository conflict/)
  assert.deepEqual(initial.plans, [], 'rejected or speculative reductions must not mutate the input state')
})

test('persists dispatch attempt and request ID before linking the base task', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  append('plan.created', { plan: createPlan(planInput()) })
  append('plan.approval.requested', { planId: 'plan-demo' })
  append('plan.approved', { planId: 'plan-demo' })
  const intent = {
    planId: 'plan-demo', nodeId: 'plan-step', attempt: 1,
    requestId: 'jingwei-request-1', workerSessionId: 'session-planner',
  }
  append('node.dispatch.intent', intent)
  append('node.dispatch.intent', intent)

  const node = state.plans[0].nodes[0]
  assert.equal(node.status, 'queued')
  assert.equal(node.attempt, 1)
  assert.deepEqual(node.dispatchIntent, {
    attempt: 1, requestId: 'jingwei-request-1', workerSessionId: 'session-planner', at: event(seq - 1, 'ignored', {}).at,
  })
  append('node.task.linked', {
    planId: 'plan-demo', nodeId: 'plan-step', attempt: 1,
    requestId: 'jingwei-request-1', taskId: 'collab-task-1',
  })
  assert.equal(state.plans[0].nodes[0].status, 'running')
  assert.equal(state.plans[0].nodes[0].collabTaskId, 'collab-task-1')
})

test('advances one global task event cursor and ignores duplicate source sequences', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  append('plan.created', { plan: createPlan(planInput()) })
  append('plan.approval.requested', { planId: 'plan-demo' })
  append('plan.approved', { planId: 'plan-demo' })
  append('node.dispatch.intent', {
    planId: 'plan-demo', nodeId: 'plan-step', attempt: 1,
    requestId: 'jingwei-request-1', workerSessionId: 'session-planner',
  })
  append('node.task.linked', {
    planId: 'plan-demo', nodeId: 'plan-step', attempt: 1,
    requestId: 'jingwei-request-1', taskId: 'collab-task-1',
  })
  const progress = {
    seq: 1, taskId: 'collab-task-1', type: 'task.progress',
    at: '2026-12-16T12:00:00.000Z', data: { phase: 'check', summary: '检查中' },
  }
  append('task.event.applied', { sourceSeq: 1, taskEvent: progress })
  append('task.event.applied', { sourceSeq: 1, taskEvent: { ...progress, type: 'task.completed' } })
  append('task.event.skipped', { sourceSeq: 2, taskId: 'collab-untracked', reason: 'unlinked task' })
  append('task.event.skipped', { sourceSeq: 2, taskId: 'collab-untracked', reason: 'duplicate replay' })

  assert.equal(state.taskEventCursor, 2)
  assert.equal(state.plans[0].nodes[0].progress.length, 1)
  assert.equal(state.plans[0].nodes[0].status, 'running')
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'task.event.skipped', {
    sourceSeq: 4, taskId: 'collab-untracked', reason: 'cursor gap',
  })), /sourceSeq|cursor|sequence/i)
})

test('normalizes v1 completed results with metadata artifacts and structured checks', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  append('plan.created', { plan: createPlan(planInput()) })
  append('plan.approval.requested', { planId: 'plan-demo' })
  append('plan.approved', { planId: 'plan-demo' })
  append('node.dispatch.intent', {
    planId: 'plan-demo', nodeId: 'plan-step', attempt: 1,
    requestId: 'jingwei-request-1', workerSessionId: 'session-planner',
  })
  append('node.task.linked', {
    planId: 'plan-demo', nodeId: 'plan-step', attempt: 1,
    requestId: 'jingwei-request-1', taskId: 'collab-task-1',
  })
  append('task.event.applied', {
    sourceSeq: 1,
    taskEvent: {
      seq: 1, taskId: 'collab-task-1', type: 'task.completed',
      at: '2026-12-16T12:00:00.000Z', data: { status: 'completed' },
    },
    taskResult: {
      summary: '结果已保存', changedFiles: ['src/feature.js'], openIssues: [],
      artifacts: [
        { kind: 'file', title: '实现文件', path: 'src/feature.js', metadata: { bytes: 12 } },
        { kind: 'note', description: '实现说明' },
        { kind: 'poc', title: '通用证据' },
      ],
      checks: [{ name: 'node --test', status: 'passed', command: 'node --test', exitCode: 0, durationMs: 25, summary: '通过', output: 'ok' }],
    },
  })

  const result = state.plans[0].nodes[0].result
  assert.equal(state.plans[0].nodes[0].status, 'awaitingGate')
  assert.equal(result.artifacts[0].id, 'plan-step-artifact-1')
  assert.equal(result.artifacts[0].kind, 'file')
  assert.deepEqual(result.artifacts[0].metadata, { bytes: 12 })
  assert.equal(result.artifacts[1].kind, 'note')
  assert.equal(result.artifacts[2].kind, 'poc')
  assert.deepEqual(result.checks[0], {
    name: 'node --test', status: 'passed', command: 'node --test',
    exitCode: 0, durationMs: 25, summary: '通过', output: 'ok',
  })
})

test('records owner-bound plan decisions idempotently', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  append('plan.created', { plan: createPlan(planInput({ requestOwnerSessionId: 'session-owner' })) })
  append('plan.approval.requested', { planId: 'plan-demo' })
  const approval = {
    planId: 'plan-demo', decision: 'approve', actorSessionId: 'session-owner',
    decisionId: 'decision-owner-1', reason: '验收范围已确认',
  }
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'plan.approval.decided', {
    ...approval, actorSessionId: 'session-other',
  })), /owner/)
  append('plan.approval.decided', approval)
  append('plan.approval.decided', approval)
  assert.equal(state.plans[0].status, 'active')
  assert.equal(state.approvalDecisions.length, 1)
  assert.equal(state.approvalDecisions[0].actorSessionId, 'session-owner')
  assert.deepEqual(readyNodeIds(state.plans[0]), ['plan-step'])
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'plan.approval.decided', {
    ...approval, decision: 'reject',
  })), /conflict/)

  append('plan.created', { plan: createPlan(planInput({ id: 'plan-rejected', requestOwnerSessionId: 'session-owner' })) })
  append('plan.approval.requested', { planId: 'plan-rejected' })
  append('plan.approval.decided', {
    planId: 'plan-rejected', decision: 'reject', actorSessionId: 'session-owner',
    decisionId: 'decision-owner-2', reason: '请先缩小变更范围',
  })
  assert.equal(state.plans[1].status, 'cancelled')
})

test('completes a finished node with no gates and refreshes DAG readiness', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  const plan = createPlan(planInput({ nodes: [
    { id: 'first', title: '首个节点', roleId: 'planner', acceptance: ['完成'], gates: [] },
    { id: 'second', title: '后续节点', roleId: 'implementer', dependsOn: ['first'], acceptance: ['完成'], gates: [] },
  ] }))
  append('plan.created', { plan })
  append('plan.approval.requested', { planId: plan.id })
  append('plan.approved', { planId: plan.id })
  append('node.dispatch.intent', {
    planId: plan.id, nodeId: 'first', attempt: 1,
    requestId: 'request-first-1', workerSessionId: 'session-planner',
  })
  append('node.task.linked', {
    planId: plan.id, nodeId: 'first', attempt: 1,
    requestId: 'request-first-1', taskId: 'collab-first-1',
  })
  append('task.event.applied', {
    sourceSeq: 1,
    taskEvent: { seq: 1, taskId: 'collab-first-1', type: 'task.completed', at: '2026-12-16T12:00:00.000Z', data: {} },
    taskResult: { summary: '已完成', changedFiles: [], openIssues: [], artifacts: [], checks: [] },
  })
  assert.equal(state.plans[0].nodes[0].status, 'done')
  assert.equal(state.plans[0].nodes[1].status, 'ready')
  assert.deepEqual(readyNodeIds(state.plans[0]), ['second'])
  append('node.dispatch.intent', {
    planId: plan.id, nodeId: 'second', attempt: 1,
    requestId: 'request-second-1', workerSessionId: 'session-implementer',
  })
  append('node.task.linked', {
    planId: plan.id, nodeId: 'second', attempt: 1,
    requestId: 'request-second-1', taskId: 'collab-second-1',
  })
  append('node.result', {
    planId: plan.id, nodeId: 'second',
    result: { summary: '已完成', changedFiles: [], openIssues: [], artifacts: [], checks: [] },
  })
  assert.equal(state.plans[0].nodes[1].status, 'done')
  assert.equal(state.plans[0].status, 'completed')
})

test('holds a completed DAG for owner-bound final approval and replays the decision idempotently', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  const plan = createPlan(planInput({
    requireFinalApproval: true,
    requestOwnerSessionId: 'session-owner',
    nodes: [{ id: 'final-node', title: '最终节点', roleId: 'implementer', acceptance: ['完成'], gates: [] }],
  }))
  append('plan.created', { plan })
  append('plan.approval.requested', { planId: plan.id })
  append('plan.approval.decided', {
    planId: plan.id, decision: 'approve', actorSessionId: 'session-owner', decisionId: 'plan-approval-1',
  })
  append('node.dispatch.intent', {
    planId: plan.id, nodeId: 'final-node', attempt: 1, requestId: 'request-final-1', workerSessionId: 'session-implementer',
  })
  append('node.task.linked', {
    planId: plan.id, nodeId: 'final-node', attempt: 1, requestId: 'request-final-1', taskId: 'collab-final-1',
  })
  append('node.result', {
    planId: plan.id, nodeId: 'final-node', result: { summary: '已完成', changedFiles: [], openIssues: [], artifacts: [], checks: [] },
  })
  assert.equal(state.plans[0].status, 'awaitingFinalApproval')
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'plan.final.approval.decided', {
    planId: plan.id, decision: 'approve', actorSessionId: 'session-other', decisionId: 'final-approval-1',
  })), /owner/)
  append('plan.final.approval.decided', {
    planId: plan.id, decision: 'approve', actorSessionId: 'session-owner', decisionId: 'final-approval-1',
  })
  append('plan.final.approval.decided', {
    planId: plan.id, decision: 'approve', actorSessionId: 'session-owner', decisionId: 'final-approval-1',
  })
  assert.equal(state.plans[0].status, 'completed')
  assert.equal(state.finalApprovalDecisions.length, 1)

  const rejected = createPlan(planInput({ id: 'plan-final-rejected', requestOwnerSessionId: 'session-owner', requireFinalApproval: true, nodes: [{ id: 'final-node-2', title: '最终节点', roleId: 'tester', acceptance: ['完成'], gates: [] }] }))
  append('plan.created', { plan: rejected })
  append('plan.approval.requested', { planId: rejected.id })
  append('plan.approval.decided', {
    planId: rejected.id, decision: 'approve', actorSessionId: 'session-owner', decisionId: 'plan-approval-2',
  })
  append('node.dispatch.intent', {
    planId: rejected.id, nodeId: 'final-node-2', attempt: 1, requestId: 'request-final-2', workerSessionId: 'session-tester',
  })
  append('node.task.linked', {
    planId: rejected.id, nodeId: 'final-node-2', attempt: 1, requestId: 'request-final-2', taskId: 'collab-final-2',
  })
  append('node.result', {
    planId: rejected.id, nodeId: 'final-node-2', result: { summary: '已完成', changedFiles: [], openIssues: [], artifacts: [], checks: [] },
  })
  assert.throws(() => reduceJingweiEvent(state, event(seq + 1, 'plan.final.approval.decided', {
    planId: rejected.id, decision: 'reject', actorSessionId: 'session-owner', decisionId: 'plan-approval-2', reason: '等待补充材料',
  })), /conflicts across stages/)
  append('plan.final.approval.decided', {
    planId: rejected.id, decision: 'reject', actorSessionId: 'session-owner', decisionId: 'final-approval-2', reason: '等待补充材料',
  })
  assert.equal(state.plans[1].status, 'cancelled')
  const legacyState = { ...createInitialState(), finalApprovalDecisions: undefined }
  const migratedState = reduceJingweiEvent(legacyState, event(1, 'task.event.skipped', { sourceSeq: 1 }))
  assert.deepEqual(migratedState.finalApprovalDecisions, [])
})
test('waits for every gate result before deciding rework', () => {
  let state = createInitialState()
  let seq = 0
  const append = (type, data) => { state = reduceJingweiEvent(state, event(++seq, type, data)) }
  const plan = createPlan(planInput({ nodes: [{
    id: 'gated', title: '多门禁节点', roleId: 'tester', acceptance: ['记录两个门禁'],
    gates: [
      { id: 'command-gate', type: 'command', required: true },
      { id: 'human-gate', type: 'human', required: true },
    ],
  }] }))
  append('plan.created', { plan })
  append('plan.approval.requested', { planId: plan.id })
  append('plan.approved', { planId: plan.id })
  append('node.dispatch.intent', {
    planId: plan.id, nodeId: 'gated', attempt: 1,
    requestId: 'request-gated-1', workerSessionId: 'session-tester',
  })
  append('node.task.linked', {
    planId: plan.id, nodeId: 'gated', attempt: 1,
    requestId: 'request-gated-1', taskId: 'collab-gated-1',
  })
  append('task.event.applied', {
    sourceSeq: 1,
    taskEvent: { seq: 1, taskId: 'collab-gated-1', type: 'task.completed', at: '2026-12-16T12:00:00.000Z', data: {} },
    taskResult: { summary: '已完成', changedFiles: [], openIssues: [], artifacts: [], checks: [] },
  })
  append('node.gate.result', {
    planId: plan.id, nodeId: 'gated', gateId: 'command-gate', status: 'failed', evidence: '断言失败', retryAllowed: true,
  })
  assert.equal(state.plans[0].nodes[0].status, 'awaitingGate')
  append('node.gate.result', {
    planId: plan.id, nodeId: 'gated', gateId: 'human-gate', status: 'approved', evidence: '已核对', retryAllowed: true,
  })
  assert.equal(state.plans[0].nodes[0].status, 'rework')
  assert.equal(state.plans[0].nodes[0].gates[0].status, 'failed')
  assert.equal(state.plans[0].nodes[0].gates[1].status, 'approved')
})

test('preserves configured gate names for task text and UI', () => {
  const plan = createPlan(planInput({ nodes: [{
    id: 'named-gate-node', title: '带名称的门禁', roleId: 'tester', acceptance: ['记录结果'],
    gates: [{ id: 'unit-check', name: '单元测试', type: 'command', required: true, config: { checkId: 'unit' } }],
  }] }))
  assert.equal(plan.nodes[0].gates[0].name, '单元测试')
  assert.equal(plan.nodes[0].gates[0].config.checkId, 'unit')
})
