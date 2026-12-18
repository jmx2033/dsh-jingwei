import path from 'node:path'
import { createPlan } from '../domain.js'
import { createWorkflowSnapshot, defaultSettings, normalizeSettings } from '../settings.js'
import { instantiateWorkflowRoles, listWorkflowPresets } from '../role-presets/index.js'

const argumentIndex = process.argv.indexOf('--scenario')
const scenario = argumentIndex >= 0 ? process.argv[argumentIndex + 1] : 'all'
const presets = listWorkflowPresets()
const selected = scenario === 'all'
  ? presets
  : presets.filter(preset => preset.id === scenario)

if (!selected.length) {
  console.error(`未知工作流：${scenario}`)
  console.error(`可用值：all, ${presets.map(preset => preset.id).join(', ')}`)
  process.exitCode = 2
} else {
  const repoPath = path.resolve(process.cwd(), '.jingwei-demo-workspace')
  const plans = selected.map(preset => {
    const settings = normalizeSettings({
      ...defaultSettings(),
      workflowPresetId: preset.id,
      repoPath,
      roles: instantiateWorkflowRoles(preset.id),
    })
    const workflowSnapshot = createWorkflowSnapshot(settings)
    const roleNames = new Map(workflowSnapshot.roles.map(role => [role.id, role.name]))
    const plan = createPlan({
      id: `demo-${preset.id}`,
      title: `${preset.label} · 演示计划`,
      goal: `展示 ${preset.label} 的阶段、角色分工、依赖、验收和门禁。此计划仅供预览，不会执行。`,
      repoPath,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      workflowSnapshot,
      nodes: workflowSnapshot.phases.map(phase => ({
        id: phase.id,
        title: phase.title,
        description: phase.deliverables.join('；'),
        roleId: phase.roleId,
        dependsOn: phase.dependsOn,
        acceptance: phase.acceptance,
        outputContract: `预期产物：${phase.deliverables.join('；')}`,
        gates: phase.gates.map(gate => ({ ...gate, config: { ...gate.config } })),
      })),
    })
    return {
      workflow: {
        id: preset.id,
        version: preset.version,
        label: preset.label,
      },
      previewOnly: true,
      plan: {
        id: plan.id,
        status: plan.status,
        goal: plan.goal,
        nodes: plan.nodes.map(node => ({
          id: node.id,
          title: node.title,
          role: roleNames.get(node.roleId) || node.roleId,
          roleId: node.roleId,
          dependsOn: node.dependsOn,
          acceptance: node.acceptance,
          expectedDeliverables: node.description.split('；'),
          gates: node.gates.map(gate => ({ id: gate.id, name: gate.name, type: gate.type, status: gate.status })),
        })),
      },
    }
  })
  process.stdout.write(`${JSON.stringify({ mode: 'deterministic-plan-preview', plans }, null, 2)}\n`)
}
