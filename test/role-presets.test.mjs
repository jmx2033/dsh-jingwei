import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_WORKFLOW_PRESET_ID,
  allWorkerRoleIds,
  getWorkflowPreset,
  instantiateWorkflowRoles,
  listWorkflowPresets,
} from '../role-presets/index.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const profileKeys = [
  'id', 'name', 'responsibility', 'presetId', 'provider', 'model', 'systemPrompt',
  'rules', 'skills', 'accessMode', 'writeScopes', 'maxConcurrency', 'enabled',
].sort()
const presetIds = [
  'software-it', 'game-development', 'video-editing',
  'teaching-learning', 'reverse-engineering', 'cybersecurity',
]

function assertProfile(profile) {
  assert.deepEqual(Object.keys(profile).sort(), profileKeys)
  assert.match(profile.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  assert.notEqual(profile.id, 'router')
  assert.ok(profile.name.length > 0)
  assert.ok(profile.responsibility.length > 0)
  assert.ok(profile.systemPrompt.length > 0)
  assert.ok(profile.rules.length > 0)
  assert.equal(profile.presetId, 'dsh-stack')
  assert.equal(profile.provider, '')
  assert.equal(profile.model, '')
  assert.equal(profile.accessMode, 'read')
  assert.deepEqual(profile.writeScopes, [])
  assert.equal(profile.maxConcurrency, 1)
  assert.equal(profile.enabled, true)
  assert.deepEqual(profile.skills, [])
}

function assertAcyclicPreset(preset) {
  const phases = preset.phases
  const phaseById = new Map(phases.map(phase => [phase.id, phase]))
  assert.equal(phaseById.size, phases.length, `${preset.id}: phase IDs must be unique`)
  assert.ok(phases.length >= preset.roles.length, `${preset.id}: every role needs a phase`)
  const roleIds = new Set(preset.roles.map(role => role.id))
  const colors = new Map()

  for (const phase of phases) {
    assert.deepEqual(Object.keys(phase).sort(), ['acceptance', 'dependsOn', 'deliverables', 'gates', 'id', 'roleId', 'title'].sort())
    assert.ok(roleIds.has(phase.roleId), `${preset.id}/${phase.id}: unknown role`)
    assert.ok(phase.title && phase.deliverables.length && phase.acceptance.length)
    assert.ok(Array.isArray(phase.dependsOn))
    assert.equal(new Set(phase.dependsOn).size, phase.dependsOn.length)
    assert.ok(!phase.dependsOn.includes(phase.id), `${preset.id}/${phase.id}: self dependency`)
    assert.ok(phase.dependsOn.every(id => phaseById.has(id)), `${preset.id}/${phase.id}: missing dependency`)
    for (const gate of phase.gates) {
      assert.deepEqual(Object.keys(gate).sort(), ['config', 'id', 'name', 'required', 'type'].sort())
      assert.ok(gate.id && gate.name)
      assert.ok(['command', 'review', 'human'].includes(gate.type))
      assert.equal(typeof gate.required, 'boolean')
      assert.equal(typeof gate.config, 'object')
      assert.ok(!Array.isArray(gate.config))
    }
  }

  function visit(id) {
    assert.notEqual(colors.get(id), 1, `${preset.id}: dependency cycle through ${id}`)
    if (colors.get(id) === 2) return
    colors.set(id, 1)
    for (const dependency of phaseById.get(id).dependsOn) visit(dependency)
    colors.set(id, 2)
  }
  for (const phase of phases) visit(phase.id)
  assert.ok(phases.some(phase => phase.dependsOn.length > 0), `${preset.id}: phases need real dependencies`)
  for (const roleId of roleIds) {
    assert.ok(phases.some(phase => phase.roleId === roleId), `${preset.id}: ${roleId} has no phase`)
  }
}

test('provides the versioned six-preset directory and complete role profiles', async () => {
  const entries = await readdir(path.join(root, 'role-presets'))
  assert.deepEqual(entries.filter(name => name.endsWith('.js')).sort(), ['index.js'])
  assert.equal(DEFAULT_WORKFLOW_PRESET_ID, 'software-it')
  const presets = listWorkflowPresets()
  assert.deepEqual(presets.map(preset => preset.id), presetIds)
  for (const preset of presets) {
    assert.deepEqual(Object.keys(preset).sort(), ['description', 'id', 'label', 'phases', 'roles', 'version'].sort())
    assert.equal(preset.version, 1)
    assert.ok(preset.label && preset.description)
    assert.ok(preset.roles.length >= 5 && preset.roles.length <= 6)
    for (const role of preset.roles) assertProfile(role)
    assertAcyclicPreset(preset)
    assert.deepEqual(instantiateWorkflowRoles(preset.id), preset.roles)
  }
})

test('keeps stable globally unique worker IDs and legacy software roles', () => {
  const expected = listWorkflowPresets().flatMap(preset => preset.roles.map(role => role.id))
  const roleIds = allWorkerRoleIds()
  assert.deepEqual(roleIds, expected)
  assert.equal(new Set(roleIds).size, roleIds.length)
  assert.ok(!roleIds.includes('router'))
  for (const id of ['planner', 'implementer', 'tester', 'architect', 'reviewer', 'release-manager']) {
    assert.ok(roleIds.includes(id), `missing software-it worker ${id}`)
  }
})

test('returns isolated deep copies from every directory API', () => {
  const listed = listWorkflowPresets()
  const fetched = getWorkflowPreset('software-it')
  const roles = instantiateWorkflowRoles('software-it')
  listed[0].roles[0].rules.push('外部变更')
  listed[0].phases[0].gates[0].config.changed = true
  fetched.phases[0].acceptance.push('外部变更')
  roles[0].writeScopes.push('outside-scope')
  roles[0].skills.push('outside-skill')
  assert.equal(getWorkflowPreset('software-it').roles[0].rules.includes('外部变更'), false)
  assert.equal(getWorkflowPreset('software-it').phases[0].acceptance.includes('外部变更'), false)
  assert.deepEqual(instantiateWorkflowRoles('software-it')[0].writeScopes, [])
  assert.deepEqual(instantiateWorkflowRoles('software-it')[0].skills, [])
  assert.equal(listWorkflowPresets()[0].phases[0].gates[0].config.changed, undefined)
  const ids = allWorkerRoleIds()
  ids.push('external-role')
  assert.equal(allWorkerRoleIds().includes('external-role'), false)
})

test('retains only same-ID provider, model, and DSH preset preferences', () => {
  const currentRoles = [
    {
      ...getWorkflowPreset('software-it').roles[0],
      provider: 'local-provider', model: 'local-model', presetId: 'custom-session',
      name: '用户改名', responsibility: '用户职责', systemPrompt: '用户提示词', rules: ['用户规则'],
      skills: ['用户技能'], accessMode: 'write', writeScopes: ['src'], maxConcurrency: 9, enabled: false,
    },
    { id: 'removed-role', provider: 'ignored-provider', model: 'ignored-model', presetId: 'ignored-preset' },
  ]
  const instantiated = instantiateWorkflowRoles('software-it', currentRoles)
  const original = getWorkflowPreset('software-it').roles[0]
  assert.deepEqual(instantiated[0], {
    ...original, provider: 'local-provider', model: 'local-model', presetId: 'custom-session',
  })
  assert.equal(instantiated.length, getWorkflowPreset('software-it').roles.length)
  assert.equal(instantiated.some(role => role.id === 'removed-role'), false)
})

test('rejects unknown workflow preset IDs and unsupported versions', () => {
  assert.throws(() => getWorkflowPreset('missing-workflow'), /unknown|not found/i)
  assert.throws(() => getWorkflowPreset('software-it', 2), /version|unsupported/i)
  assert.throws(() => instantiateWorkflowRoles('missing-workflow'), /unknown|not found/i)
})
