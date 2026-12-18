import { createHash } from 'node:crypto'
import path from 'node:path'
import { allWorkerRoleIds } from './role-presets/index.js'

export const REQUIRED_SESSION_API_VERSION = 1
export const TASK_TEXT_LIMIT = 30_000

function roleProfiles(settings) {
  return [settings.router, ...settings.roles]
}

export function getSessionCollabApi(sessionCollab) {
  if (!sessionCollab || typeof sessionCollab !== 'object') throw new Error('sessionCollab service is unavailable')
  const api = sessionCollab.sessionApi
  if (!api || api.version !== REQUIRED_SESSION_API_VERSION) {
    throw new Error(`sessionCollab sessionApi v${REQUIRED_SESSION_API_VERSION} is required`)
  }
  if (typeof api.roleSessions?.ensure !== 'function' || typeof api.roleSessions?.restore !== 'function') {
    throw new Error('sessionCollab roleSessions ensure/restore API is unavailable')
  }
  if (typeof api.taskEvents?.replay !== 'function') throw new Error('sessionCollab taskEvents replay API is unavailable')
  if (typeof sessionCollab.tools?.delegate !== 'function') throw new Error('sessionCollab delegate tool is unavailable')
  return api
}

export function toRoleSnapshot(profile, repoPath) {
  if (typeof repoPath !== 'string' || !path.isAbsolute(repoPath)) throw new TypeError('repoPath must be absolute')
  if (!profile || typeof profile !== 'object' || typeof profile.id !== 'string') throw new TypeError('role profile is invalid')
  if (profile.id !== 'router' && !allWorkerRoleIds().includes(profile.id)) throw new TypeError(`unknown role id: ${profile.id}`)
  if (profile.id === 'router' && (profile.accessMode !== 'read' || profile.writeScopes.length)) {
    throw new TypeError('Router must remain read-only')
  }
  return {
    preset: profile.presetId,
    provider: profile.provider,
    model: profile.model,
    systemPrompt: profile.systemPrompt,
    rules: [...profile.rules],
    skills: [...profile.skills],
    repoPath: path.resolve(repoPath),
    accessMode: profile.accessMode,
    writeScopes: [...profile.writeScopes],
  }
}

export async function ensureRoleSessions(sessionCollab, settings) {
  getSessionCollabApi(sessionCollab)
  if (!settings?.repoPath || !path.isAbsolute(settings.repoPath)) throw new Error('configure an absolute repository path before starting roles')
  const profiles = roleProfiles(settings)
  const rows = await Promise.all(profiles.map(async profile => {
    const receipt = await sessionCollab.sessionApi.roleSessions.ensure({
      roleId: profile.id,
      config: toRoleSnapshot(profile, settings.repoPath),
    })
    if (!receipt || receipt.roleId !== profile.id || !/^session-/.test(receipt.sessionId)) {
      throw new Error(`sessionCollab returned an invalid receipt for role ${profile.id}`)
    }
    return [profile.id, receipt]
  }))
  return Object.fromEntries(rows)
}

export function taskRequestId(planId, nodeId, attempt) {
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new TypeError('attempt must be a positive integer')
  const digest = createHash('sha256').update(`${planId}\0${nodeId}\0${attempt}`).digest('hex').slice(0, 48)
  return `jingwei-${digest}`
}

function lineSafe(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim()
}

export function buildRoleTask(profile, plan, node) {
  const rules = profile.rules.map(rule => `- ${lineSafe(rule)}`).join('\n') || '- 无额外规则'
  const skills = profile.skills.map(skill => `- ${lineSafe(skill)}`).join('\n') || '- 无额外技能'
  const acceptance = node.acceptance.map(item => `- ${lineSafe(item)}`).join('\n')
  const gates = node.gates?.length
    ? node.gates.map(gate => `- ${lineSafe(gate.name)}（${lineSafe(gate.type)}，${gate.required ? '必需' : '可选'}）`).join('\n')
    : '- 无配置门禁'
  const inputArtifacts = node.inputArtifacts.length ? JSON.stringify(node.inputArtifacts, null, 2) : '[]'
  const task = [
    `# ${lineSafe(profile.name)}角色任务`,
    '',
    '## 角色指令',
    profile.systemPrompt,
    '',
    '## 角色规则',
    rules,
    '',
    '## 可用技能',
    skills,
    '',
    '## 交付目标',
    `计划：${lineSafe(plan.title)}（${plan.id}）`,
    `目标：${plan.goal}`,
    `节点：${lineSafe(node.title)}（${node.id}）`,
    `工作区：${plan.repoPath}`,
    `节点说明：${node.description || '无额外说明'}`,
    `交付契约：${node.outputContract || '按验收标准提供可核验结果'}`,
    '',
    '## 输入产物',
    inputArtifacts,
    '',
    '## 交付后门禁',
    gates,
    '',
    '## 验收标准',
    acceptance,
    '',
    '通过 collab_progress 记录可核验进展，完成后通过 collab_finish 回传 summary、changedFiles、openIssues、artifacts 与 checks。只执行本节点范围内的工作。',
  ].join('\n')
  if (task.length > TASK_TEXT_LIMIT) throw new RangeError(`composed Worker task exceeds ${TASK_TEXT_LIMIT} characters`)
  const acceptanceText = node.acceptance.map(item => `- ${lineSafe(item)}`).join('\n')
  if (acceptanceText.length > 4000) throw new RangeError('node acceptance exceeds the collaboration service limit')
  return { task, acceptance: acceptanceText }
}

export async function dispatchNode(sessionCollab, exec, settings, plan, node, roleReceipts, options = {}) {
  getSessionCollabApi(sessionCollab)
  if (node.roleId === 'router') throw new Error('Router cannot be dispatched as a Worker')
  if (!allWorkerRoleIds().includes(node.roleId)) throw new Error(`unknown Worker role ${node.roleId}`)
  const profiles = plan.workflowSnapshot === undefined ? settings.roles : plan.workflowSnapshot?.roles
  const profile = Array.isArray(profiles) ? profiles.find(role => role.id === node.roleId) : undefined
  if (!profile) throw new Error(`unknown Worker role ${node.roleId}`)
  if (!profile.enabled) throw new Error(`Worker role ${node.roleId} is disabled`)
  const receipt = roleReceipts?.[node.roleId]
  if (!receipt?.sessionId) throw new Error(`Worker role ${node.roleId} has not been initialized`)
  const composed = buildRoleTask(profile, plan, node)
  return sessionCollab.tools.delegate({
    targetSessionId: receipt.sessionId,
    repoPath: plan.repoPath,
    task: composed.task,
    acceptance: composed.acceptance,
    requestId: options.requestId === undefined
      ? taskRequestId(plan.id, node.id, node.attempt + 1)
      : options.requestId,
    accessMode: profile.accessMode,
    writeScopes: profile.writeScopes,
  }, exec)
}

export async function replayTaskEvents(sessionCollab, after = 0, limit = 100) {
  const api = getSessionCollabApi(sessionCollab)
  return api.taskEvents.replay({ after, limit })
}
