import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  defaultSettings,
  loadSettings,
  normalizeSettings,
  resolveSettingsFile,
  saveSettings,
  createWorkflowSnapshot,
  normalizeWorkflowSnapshot,
} from '../settings.js'
import { instantiateWorkflowRoles } from '../role-presets/index.js'

const legacyRoleIds = ['planner', 'implementer', 'tester']
const softwareRoleIds = ['planner', 'architect', 'implementer', 'reviewer', 'tester', 'release-manager']

async function withTemp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-settings-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('defaults use the complete software-it workflow and schema v2', () => {
  const value = normalizeSettings(defaultSettings())
  assert.equal(value.schemaVersion, 2)
  assert.equal(value.workflowPresetId, 'software-it')
  assert.equal(value.router.id, 'router')
  assert.equal(value.router.accessMode, 'read')
  assert.deepEqual(value.router.writeScopes, [])
  assert.deepEqual(value.roles.map(role => role.id), softwareRoleIds)
  assert.ok(value.roles.every(role => role.maxConcurrency === 1 && role.presetId === 'dsh-stack'))
})

test('migrates v1 and unversioned legacy profiles without losing user fields', () => {
  const defaults = defaultSettings()
  const old = {
    ...defaults, schemaVersion: 1, workflowPresetId: undefined,
    roles: defaults.roles.filter(role => legacyRoleIds.includes(role.id)).map(role => ({
      ...role,
      provider: role.id === 'planner' ? 'local' : '',
      model: role.id === 'planner' ? 'model-x' : '',
      presetId: 'custom-session',
      systemPrompt: `${role.systemPrompt} 用户扩展`,
      rules: ['保留规则'], skills: ['保留技能'], writeScopes: [],
    })),
  }
  const migrated = normalizeSettings(old)
  assert.equal(migrated.schemaVersion, 2)
  assert.equal(migrated.workflowPresetId, 'software-it')
  assert.deepEqual(migrated.roles.map(role => role.id), softwareRoleIds)
  assert.equal(migrated.roles[0].provider, 'local')
  assert.equal(migrated.roles[0].model, 'model-x')
  assert.equal(migrated.roles[0].presetId, 'custom-session')
  assert.match(migrated.roles[0].systemPrompt, /用户扩展/)
  assert.deepEqual(migrated.roles[0].rules, ['保留规则'])
  assert.deepEqual(migrated.roles[0].skills, ['保留技能'])
  assert.deepEqual(normalizeSettings(migrated), migrated)
  assert.equal(normalizeSettings({ ...old, schemaVersion: undefined }).roles.length, 6)
  assert.equal(normalizeSettings({ schemaVersion: 1 }).roles.length, 6)
})

test('schema v2 requires exactly selected preset roles and rejects malformed configs', () => {
  const defaults = defaultSettings()
  assert.throws(() => normalizeSettings({ ...defaults, workflowPresetId: 'missing' }), /unknown|preset/i)
  assert.throws(() => normalizeSettings({ ...defaults, roles: defaults.roles.slice(1) }), /roles|role/i)
  assert.throws(() => normalizeSettings({ ...defaults, roles: [...defaults.roles, defaults.roles[0]] }), /unique|duplicate|roles/i)
  assert.throws(() => normalizeSettings({ ...defaults, roles: [...defaults.roles, { ...defaults.roles[0], id: 'router' }] }), /roles|router|unknown/i)
  assert.throws(() => normalizeSettings({ ...defaults, workflowPresetId: 'game-development' }), /roles|role/i)
  const game = normalizeSettings({ ...defaults, workflowPresetId: 'game-development', roles: instantiateWorkflowRoles('game-development') })
  assert.equal(game.workflowPresetId, 'game-development')
})

test('workflow snapshots validate full roles and phase graph while preserving historical phase text', () => {
  const settings = defaultSettings()
  const snapshot = createWorkflowSnapshot(settings)
  assert.deepEqual(Object.keys(snapshot).sort(), ['label', 'phases', 'roles', 'workflowPresetId', 'workflowVersion'].sort())
  snapshot.phases[0].title = '历史阶段标题'
  snapshot.roles[0].provider = 'local'
  snapshot.roles[0].model = 'model-x'
  const normalized = normalizeWorkflowSnapshot(snapshot)
  assert.equal(normalized.phases[0].title, '历史阶段标题')
  assert.equal(normalized.roles[0].provider, 'local')
  assert.notEqual(normalized.roles, snapshot.roles)
  assert.throws(() => normalizeWorkflowSnapshot({ ...snapshot, unknown: true }), /unknown/)
  assert.throws(() => normalizeWorkflowSnapshot({ ...snapshot, workflowVersion: 2 }), /version|unsupported/i)
  assert.throws(() => normalizeWorkflowSnapshot({ ...snapshot, phases: [{ ...snapshot.phases[1], dependsOn: ['missing'] }, ...snapshot.phases.slice(1)] }), /depend|phase/i)
  assert.throws(() => normalizeWorkflowSnapshot({ ...snapshot, phases: snapshot.phases.map((phase, index) => index ? phase : { ...phase, roleId: 'router' }) }), /role|router/i)
})

test('profile validation rejects Router writes, empty write scopes and mutable concurrency', () => {
  const defaults = defaultSettings()
  assert.throws(() => normalizeSettings({ ...defaults, router: { ...defaults.router, accessMode: 'write', writeScopes: ['src'] } }), /Router must remain read-only/)
  assert.throws(() => normalizeSettings({ ...defaults, roles: defaults.roles.map(role => role.id === 'implementer' ? { ...role, accessMode: 'write' } : role) }), /needs at least one path/)
  assert.throws(() => normalizeSettings({ ...defaults, roles: defaults.roles.map(role => ({ ...role, maxConcurrency: 2 })) }), /fixed at 1/)
  assert.throws(() => normalizeSettings({ ...defaults, roles: defaults.roles.map(role => role.id === 'tester' ? { ...role, provider: 'local' } : role) }), /provider and model must be set together/)
})

test('command checks reject path escape, unknown fields and duplicate ids', () => {
  const defaults = defaultSettings()
  const check = { id: 'tests', name: '单测', executable: 'node', args: ['--test'], workingDirectory: '.' }
  assert.equal(normalizeSettings({ ...defaults, commandChecks: [check] }).commandChecks[0].timeoutMs, 120_000)
  assert.throws(() => normalizeSettings({ ...defaults, commandChecks: [{ ...check, workingDirectory: '../outside' }] }), /stay within repoPath/)
  assert.throws(() => normalizeSettings({ ...defaults, commandChecks: [{ ...check, shell: true }] }), /unknown commandChecks/)
  assert.throws(() => normalizeSettings({ ...defaults, commandChecks: [check, check] }), /ids must be unique/)
})

test('command working directories reject rooted and drive-qualified paths on every platform', () => {
  const defaults = defaultSettings()
  const check = { id: 'paths', executable: 'node', args: [], workingDirectory: '.' }
  const normalize = workingDirectory => normalizeSettings({ ...defaults, commandChecks: [{ ...check, workingDirectory }] })
  for (const directory of ['C:relative', 'C:', 'C:\\absolute', 'C:/absolute', '/absolute', '\\absolute', '\\\\server\\share', '//server/share', '../outside', '..\\outside', 'src/../outside', '']) {
    assert.throws(() => normalize(directory), /stay within repoPath/, `must reject ${JSON.stringify(directory)}`)
  }
  for (const directory of ['.', 'src', 'src/nested', 'src\\nested', '中文/测试目录']) {
    assert.equal(normalize(directory).commandChecks[0].workingDirectory, directory)
  }
})

test('settings resolve under DSH_HOME and save atomically for restart', async t => {
  const root = await withTemp(t)
  const data = path.join(root, 'data')
  const home = path.join(root, 'home')
  assert.equal(resolveSettingsFile({}, { DSH_HOME: data }, home), path.join(data, '.dsh', 'dsh-jingwei', 'settings.json'))
  if (process.platform === 'win32') {
    assert.equal(resolveSettingsFile({}, { DSH_HOME: 'E:\\dsh-data' }, 'C:\\home'), path.join('E:\\dsh-data', '.dsh', 'dsh-jingwei', 'settings.json'))
  }
  const file = path.join(root, 'state', 'settings.json')
  const input = defaultSettings()
  input.repoPath = path.join(root, 'sample', 'repo')
  const saved = await saveSettings(file, input)
  assert.equal(saved.repoPath, input.repoPath)
  assert.equal(JSON.parse(await readFile(file, 'utf8')).schemaVersion, 2)
  assert.deepEqual(await loadSettings(file), normalizeSettings(input))
})
