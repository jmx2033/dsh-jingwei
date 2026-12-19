import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

import {
  DEFAULT_WORKFLOW_PRESET_ID,
  allWorkerRoleIds,
  getWorkflowPreset,
  instantiateWorkflowRoles,
} from './role-presets/index.js'

export const SETTINGS_VERSION = 2
// Backward-compatible export. Runtime validation uses the selected workflow catalog.
export const WORKER_ROLE_IDS = Object.freeze(['planner', 'implementer', 'tester'])
export const ROLE_PRESET_DEFAULT = 'dsh-stack'
export const ROLE_PRESET_FALLBACK = 'standard'

const DEFAULT_ROUTER = Object.freeze({
  id: 'router', name: '经纬', responsibility: '拆解目标、排依赖、派活、汇总并申请审批。',
  presetId: ROLE_PRESET_DEFAULT, provider: '', model: '',
  systemPrompt: '你是经纬 Router，只负责拆解、排依赖、派活、汇总和申请审批；不得修改代码或文件。',
  rules: ['始终通过经纬图提交计划，不在仓库中直接写入。', '任何合并、部署或高风险动作先请求人工审批。'],
  skills: [], accessMode: 'read', writeScopes: [], maxConcurrency: 1, enabled: true,
})

export function defaultSettings() {
  return {
    schemaVersion: SETTINGS_VERSION,
    revision: 1,
    workflowPresetId: DEFAULT_WORKFLOW_PRESET_ID,
    repoPath: '',
    pollIntervalMs: 2000,
    maxAttempts: 3,
    requirePlanApproval: true,
    requireFinalApproval: true,
    router: clone(DEFAULT_ROUTER),
    roles: instantiateWorkflowRoles(DEFAULT_WORKFLOW_PRESET_ID),
    commandChecks: [],
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain object`)
  }
  return value
}

function text(value, label, max, fallback = '') {
  if (value === undefined) value = fallback
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) {
    throw new TypeError(`${label} must be text of at most ${max} characters`)
  }
  return value.trim()
}

function textList(value, label, maxItems, maxLength) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > maxItems) throw new TypeError(`${label} must be a bounded string array`)
  return value.map((item, index) => {
    const result = text(item, `${label}[${index}]`, maxLength)
    if (!result) throw new TypeError(`${label}[${index}] must not be empty`)
    return result
  })
}

function scopes(value, accessMode, label) {
  const list = textList(value, label, 50, 1024)
  const normalized = [...new Set(list.map(scope => scope.replaceAll('\\', '/').replace(/\/$/, '')))].sort()
  for (const scope of normalized) {
    const parts = scope.split('/')
    if (!scope || scope.startsWith('/') || /^[a-z]:/i.test(scope)
      || parts.some(part => !part || part === '.' || part === '..')
      || /[*?\[\]{}]/.test(scope)) {
      throw new TypeError(`${label} entries must be relative literal paths`)
    }
  }
  if (accessMode === 'read' && normalized.length) throw new TypeError(`${label} must be empty for read access`)
  if (accessMode === 'write' && !normalized.length) throw new TypeError(`${label} needs at least one path for write access`)
  return normalized
}

const PROFILE_FIELDS = new Set([
  'id', 'name', 'responsibility', 'presetId', 'provider', 'model', 'systemPrompt',
  'rules', 'skills', 'accessMode', 'writeScopes', 'maxConcurrency', 'enabled',
])

function normalizeProfile(input, expectedId, defaults, { router = false } = {}) {
  const value = object(input, `${expectedId} profile`)
  for (const key of Object.keys(value)) if (!PROFILE_FIELDS.has(key)) throw new TypeError(`unknown ${expectedId} profile field: ${key}`)
  if (value.id !== undefined && value.id !== expectedId) throw new TypeError(`${expectedId} profile id is immutable`)
  const accessMode = value.accessMode ?? defaults.accessMode ?? 'read'
  if (accessMode !== 'read' && accessMode !== 'write') throw new TypeError(`${expectedId}.accessMode must be read or write`)
  const writeScopes = scopes(value.writeScopes ?? defaults.writeScopes, accessMode, `${expectedId}.writeScopes`)
  if (router && (accessMode !== 'read' || writeScopes.length)) throw new TypeError('Router must remain read-only with no writeScopes')
  const provider = text(value.provider, `${expectedId}.provider`, 128, defaults.provider)
  const model = text(value.model, `${expectedId}.model`, 160, defaults.model)
  if (Boolean(provider) !== Boolean(model)) throw new TypeError(`${expectedId}.provider and model must be set together`)
  const maxConcurrency = value.maxConcurrency ?? defaults.maxConcurrency ?? 1
  if (maxConcurrency !== 1) throw new TypeError(`${expectedId}.maxConcurrency is fixed at 1 in the MVP`)
  const enabled = value.enabled ?? defaults.enabled ?? true
  if (typeof enabled !== 'boolean') throw new TypeError(`${expectedId}.enabled must be boolean`)
  const presetId = text(value.presetId, `${expectedId}.presetId`, 64, defaults.presetId ?? ROLE_PRESET_DEFAULT)
  if (!presetId) throw new TypeError(`${expectedId}.presetId must not be empty`)
  return {
    id: expectedId,
    name: text(value.name, `${expectedId}.name`, 120, defaults.name),
    responsibility: text(value.responsibility, `${expectedId}.responsibility`, 2000, defaults.responsibility),
    presetId,
    provider,
    model,
    systemPrompt: text(value.systemPrompt, `${expectedId}.systemPrompt`, 8000, defaults.systemPrompt),
    rules: textList(value.rules ?? defaults.rules, `${expectedId}.rules`, 50, 2000),
    skills: [...new Set(textList(value.skills ?? defaults.skills, `${expectedId}.skills`, 50, 128))],
    accessMode,
    writeScopes,
    maxConcurrency,
    enabled,
  }
}

function normalizeCommandCheck(input, index) {
  const value = object(input, `commandChecks[${index}]`)
  const allowed = new Set(['id', 'name', 'executable', 'args', 'workingDirectory', 'timeoutMs', 'required'])
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new TypeError(`unknown commandChecks[${index}] field: ${key}`)
  const id = text(value.id, `commandChecks[${index}].id`, 80)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(id)) throw new TypeError(`commandChecks[${index}].id is invalid`)
  const executable = text(value.executable, `commandChecks[${index}].executable`, 512)
  if (!executable || /[\r\n\0]/.test(executable)) throw new TypeError(`commandChecks[${index}].executable is invalid`)
  const args = textList(value.args, `commandChecks[${index}].args`, 64, 1000)
  const workingDirectory = text(value.workingDirectory, `commandChecks[${index}].workingDirectory`, 512, '.')
  const cwdParts = workingDirectory.replaceAll('\\', '/').split('/')
  if (!workingDirectory || cwdParts[0] === '' || /^[a-z]:/i.test(workingDirectory) || cwdParts.includes('..')) {
    throw new TypeError(`commandChecks[${index}].workingDirectory must stay within repoPath`)
  }
  const timeoutMs = value.timeoutMs ?? 120_000
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 3_600_000) {
    throw new TypeError(`commandChecks[${index}].timeoutMs must be from 1000 to 3600000`)
  }
  const required = value.required ?? true
  if (typeof required !== 'boolean') throw new TypeError(`commandChecks[${index}].required must be boolean`)
  return { id, name: text(value.name, `commandChecks[${index}].name`, 160), executable, args, workingDirectory, timeoutMs, required }
}

export function normalizeSettings(input = {}) {
  const value = object(input, 'settings')
  const allowed = new Set([
    'schemaVersion', 'revision', 'workflowPresetId', 'repoPath', 'pollIntervalMs', 'maxAttempts',
    'requirePlanApproval', 'requireFinalApproval', 'router', 'roles', 'commandChecks',
  ])
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new TypeError(`unknown settings field: ${key}`)
  const defaults = defaultSettings()
  const sourceVersion = value.schemaVersion ?? (Array.isArray(value.roles) ? 1 : SETTINGS_VERSION)
  if (sourceVersion !== 1 && sourceVersion !== SETTINGS_VERSION) {
    throw new TypeError(`unsupported settings schemaVersion: ${sourceVersion}`)
  }
  const workflowPresetId = sourceVersion === 1
    ? DEFAULT_WORKFLOW_PRESET_ID
    : text(value.workflowPresetId, 'settings.workflowPresetId', 64, DEFAULT_WORKFLOW_PRESET_ID)
  const workflow = getWorkflowPreset(workflowPresetId)
  const revision = value.revision ?? defaults.revision
  if (!Number.isSafeInteger(revision) || revision < 1) throw new TypeError('settings.revision must be a positive safe integer')
  const repoPath = text(value.repoPath, 'settings.repoPath', 4096)
  if (repoPath && !path.isAbsolute(repoPath)) throw new TypeError('settings.repoPath must be absolute')
  const pollIntervalMs = value.pollIntervalMs ?? defaults.pollIntervalMs
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1000 || pollIntervalMs > 60_000) {
    throw new TypeError('settings.pollIntervalMs must be from 1000 to 60000')
  }
  const maxAttempts = value.maxAttempts ?? defaults.maxAttempts
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
    throw new TypeError('settings.maxAttempts must be from 1 to 10')
  }
  const requirePlanApproval = value.requirePlanApproval ?? defaults.requirePlanApproval
  const requireFinalApproval = value.requireFinalApproval ?? defaults.requireFinalApproval
  if (typeof requirePlanApproval !== 'boolean' || typeof requireFinalApproval !== 'boolean') {
    throw new TypeError('approval settings must be boolean')
  }
  const router = normalizeProfile(value.router ?? defaults.router, 'router', defaults.router, { router: true })
  const templateRoles = instantiateWorkflowRoles(workflowPresetId)
  const templateIds = templateRoles.map(role => role.id)
  const sourceRoles = value.roles ?? (sourceVersion === 1 ? templateRoles.filter(role => WORKER_ROLE_IDS.includes(role.id)) : defaults.roles)
  if (!Array.isArray(sourceRoles)) throw new TypeError('settings.roles must be an array')
  const byId = new Map()
  for (const role of sourceRoles) {
    if (!role || typeof role.id !== 'string') throw new TypeError('every Worker role must have an id')
    if (byId.has(role.id)) throw new TypeError(`duplicate Worker role id: ${role.id}`)
    byId.set(role.id, role)
  }
  const expectedIds = sourceVersion === 1 ? [...WORKER_ROLE_IDS] : templateIds
  if (byId.size !== expectedIds.length || expectedIds.some(id => !byId.has(id))) {
    throw new TypeError(`settings.roles must contain exactly the roles for ${workflowPresetId}`)
  }
  const sourceRolesById = new Map()
  if (sourceVersion === 1) {
    for (const role of templateRoles) {
      const oldRole = byId.get(role.id)
      sourceRolesById.set(role.id, oldRole ? { ...role, ...oldRole } : role)
    }
  } else {
    for (const role of templateRoles) sourceRolesById.set(role.id, byId.get(role.id))
  }
  const roles = templateRoles.map(template => normalizeProfile(
    sourceRolesById.get(template.id), template.id, template,
  ))
  const commandChecks = value.commandChecks ?? defaults.commandChecks
  if (!Array.isArray(commandChecks) || commandChecks.length > 50) throw new TypeError('settings.commandChecks must be a bounded array')
  const checks = commandChecks.map(normalizeCommandCheck)
  if (new Set(checks.map(item => item.id)).size !== checks.length) throw new TypeError('command check ids must be unique')
  return {
    schemaVersion: SETTINGS_VERSION, revision, workflowPresetId, repoPath, pollIntervalMs,
    maxAttempts, requirePlanApproval, requireFinalApproval, router, roles, commandChecks: checks,
  }
}

export function createWorkflowSnapshot(input) {
  const settings = normalizeSettings(input)
  const workflow = getWorkflowPreset(settings.workflowPresetId)
  return normalizeWorkflowSnapshot({
    workflowPresetId: workflow.id,
    workflowVersion: workflow.version,
    label: workflow.label,
    roles: settings.roles,
    phases: workflow.phases,
  })
}

function normalizePhaseGate(input, label) {
  const gate = object(input, label)
  const allowed = new Set(['id', 'name', 'type', 'required', 'config'])
  for (const key of Object.keys(gate)) if (!allowed.has(key)) throw new TypeError(`unknown ${label} field: ${key}`)
  const type = gate.type
  if (!['command', 'review', 'human'].includes(type)) throw new TypeError(`${label}.type is invalid`)
  if (gate.required !== undefined && typeof gate.required !== 'boolean') throw new TypeError(`${label}.required must be boolean`)
  const config = gate.config === undefined ? {} : object(gate.config, `${label}.config`)
  return {
    id: text(gate.id, `${label}.id`, 128),
    name: text(gate.name, `${label}.name`, 200, gate.id),
    type,
    required: gate.required ?? true,
    config: clone(config),
  }
}

export function normalizeWorkflowSnapshot(input) {
  const value = object(input, 'workflowSnapshot')
  const allowed = new Set(['workflowPresetId', 'workflowVersion', 'label', 'roles', 'phases'])
  for (const key of Object.keys(value)) if (!allowed.has(key)) throw new TypeError(`unknown workflowSnapshot field: ${key}`)
  const workflowPresetId = text(value.workflowPresetId, 'workflowSnapshot.workflowPresetId', 64)
  const workflowVersion = value.workflowVersion
  const template = getWorkflowPreset(workflowPresetId, workflowVersion)
  const label = text(value.label, 'workflowSnapshot.label', 120)
  if (!Array.isArray(value.roles) || !Array.isArray(value.phases) || value.phases.length < 1 || value.phases.length > 100) {
    throw new TypeError('workflowSnapshot roles and phases must be bounded arrays')
  }
  const templateRoles = instantiateWorkflowRoles(workflowPresetId)
  const byId = new Map()
  for (const role of value.roles) {
    if (!role || typeof role.id !== 'string') throw new TypeError('workflowSnapshot role id is required')
    if (byId.has(role.id)) throw new TypeError(`duplicate workflowSnapshot role ${role.id}`)
    byId.set(role.id, role)
  }
  if (byId.size !== templateRoles.length || templateRoles.some(role => !byId.has(role.id))) {
    throw new TypeError('workflowSnapshot roles do not match the workflow preset')
  }
  const roles = templateRoles.map(profile => normalizeProfile(byId.get(profile.id), profile.id, profile))
  const roleIds = new Set(roles.map(role => role.id))
  const phases = value.phases.map((inputPhase, index) => {
    const phase = object(inputPhase, `workflowSnapshot.phases[${index}]`)
    const phaseFields = new Set(['id', 'title', 'roleId', 'dependsOn', 'deliverables', 'acceptance', 'gates'])
    for (const key of Object.keys(phase)) if (!phaseFields.has(key)) throw new TypeError(`unknown workflow phase field: ${key}`)
    const phaseId = text(phase.id, `workflow phase ${index}.id`, 128)
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(phaseId)) throw new TypeError(`workflow phase ${phaseId} id is invalid`)
    const roleId = text(phase.roleId, `workflow phase ${phaseId}.roleId`, 128)
    if (!roleIds.has(roleId)) throw new TypeError(`workflow phase ${phaseId} references unknown role ${roleId}`)
    const gates = phase.gates ?? []
    if (!Array.isArray(gates) || gates.length > 50) throw new TypeError(`workflow phase ${phaseId}.gates is invalid`)
    const normalizedGates = gates.map((gate, gateIndex) => normalizePhaseGate(gate, `workflow phase ${phaseId}.gates[${gateIndex}]`))
    if (new Set(normalizedGates.map(gate => gate.id)).size !== normalizedGates.length) throw new TypeError(`workflow phase ${phaseId} has duplicate gates`)
    return {
      id: phaseId,
      title: text(phase.title, `workflow phase ${phaseId}.title`, 200),
      roleId,
      dependsOn: textList(phase.dependsOn, `workflow phase ${phaseId}.dependsOn`, 100, 128),
      deliverables: textList(phase.deliverables, `workflow phase ${phaseId}.deliverables`, 50, 1000),
      acceptance: textList(phase.acceptance, `workflow phase ${phaseId}.acceptance`, 50, 1000),
      gates: normalizedGates,
    }
  })
  const phaseIds = new Set(phases.map(phase => phase.id))
  if (phaseIds.size !== phases.length) throw new TypeError('workflow phase ids must be unique')
  const visiting = new Set()
  const visited = new Set()
  const byPhase = new Map(phases.map(phase => [phase.id, phase]))
  const visit = phaseId => {
    if (visiting.has(phaseId)) throw new TypeError(`workflow phase dependency cycle at ${phaseId}`)
    if (visited.has(phaseId)) return
    const phase = byPhase.get(phaseId)
    if (!phase) throw new TypeError(`workflow phase depends on missing phase ${phaseId}`)
    visiting.add(phaseId)
    for (const dependency of phase.dependsOn) visit(dependency)
    visiting.delete(phaseId)
    visited.add(phaseId)
  }
  for (const phase of phases) visit(phase.id)
  return { workflowPresetId, workflowVersion, label, roles, phases }
}


export function resolveSettingsFile(config = {}, env = process.env, home = os.homedir()) {
  const explicit = typeof config.settingsFile === 'string' ? config.settingsFile.trim() : ''
  if (explicit) {
    if (!path.isAbsolute(explicit)) throw new TypeError('settingsFile must be absolute')
    return path.resolve(explicit)
  }
  const base = env.DSH_HOME || env.USERPROFILE || home
  if (!base || !path.isAbsolute(base)) throw new TypeError('could not resolve the DSH data directory')
  return path.join(base, '.dsh', 'dsh-jingwei', 'settings.json')
}

const writeLocks = new Map()
function withFileLock(file, operation) {
  const previous = writeLocks.get(file) || Promise.resolve()
  const current = previous.then(operation, operation)
  writeLocks.set(file, current.then(() => undefined, () => undefined))
  return current
}

export async function loadSettings(file) {
  try {
    return normalizeSettings(JSON.parse(await readFile(file, 'utf8')))
  } catch (error) {
    if (error?.code === 'ENOENT') return defaultSettings()
    throw error
  }
}

export async function saveSettings(file, input) {
  const settings = normalizeSettings(input)
  return withFileLock(path.resolve(file), async () => {
    const target = path.resolve(file)
    const dir = path.dirname(target)
    await mkdir(dir, { recursive: true })
    const temporary = path.join(dir, `.${path.basename(target)}.${process.pid}.${randomUUID()}.tmp`)
    try {
      await writeFile(temporary, JSON.stringify(settings, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => {})
      throw error
    }
    return clone(settings)
  })
}
