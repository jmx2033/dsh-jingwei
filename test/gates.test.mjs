import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { defaultSettings, normalizeSettings } from '../settings.js'
import { GATE_OUTPUT_LIMIT_BYTES, runCommandGate } from '../gates.js'

async function withRepo(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-gate-'))
  await mkdir(path.join(root, 'src'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

function configured(repoPath, overrides = {}) {
  const check = {
    id: 'node-check', name: 'Node check', executable: process.execPath,
    args: ['-e', 'process.stdout.write("ok")'], workingDirectory: '.', timeoutMs: 3000, required: true,
    ...overrides,
  }
  return normalizeSettings({ ...defaultSettings(), repoPath, commandChecks: [check] })
}

function gate(checkId = 'node-check') {
  return { id: 'gate-tests', type: 'command', required: true, config: { checkId } }
}

test('runs an allowlisted executable with literal argv and captures bounded output', async t => {
  const repo = await withRepo(t)
  const settings = configured(repo, { args: ['-e', 'process.stdout.write(process.argv[1])', 'literal; exit 42'] })
  const result = await runCommandGate(settings, gate(), repo)
  assert.equal(result.status, 'passed')
  assert.equal(result.exitCode, 0)
  assert.match(result.output, /literal; exit 42/)
  assert.ok(Buffer.byteLength(result.output, 'utf8') <= GATE_OUTPUT_LIMIT_BYTES)
})

test('runs a command from a native repo-relative directory containing spaces and Unicode', async t => {
  const repo = await withRepo(t)
  const relativeDirectory = path.join('src', '路径 with spaces')
  const directory = path.join(repo, relativeDirectory)
  await mkdir(directory)
  const settings = configured(repo, { workingDirectory: relativeDirectory, args: ['-e', 'process.stdout.write(process.cwd())'] })
  const result = await runCommandGate(settings, gate(), repo)
  assert.equal(result.status, 'passed')
  assert.equal(result.exitCode, 0)
  assert.equal(path.relative(directory, result.output), '')
})

test('reports nonzero exit codes as failed checks', async t => {
  const repo = await withRepo(t)
  const settings = configured(repo, { args: ['-e', 'process.stderr.write("bad"); process.exit(7)'] })
  const result = await runCommandGate(settings, gate(), repo)
  assert.equal(result.status, 'failed')
  assert.equal(result.exitCode, 7)
  assert.match(result.output, /bad/)
})

test('rejects commands that are not in the configured allowlist', async t => {
  const repo = await withRepo(t)
  await assert.rejects(() => runCommandGate(configured(repo), gate('unlisted'), repo), /not allowlisted/)
})

test('rejects cwd traversal and non-existent repo-relative directories', async t => {
  const repo = await withRepo(t)
  const escaped = { ...defaultSettings(), repoPath: repo, commandChecks: [{
    id: 'escape', name: 'escape', executable: process.execPath, args: ['-e', 'process.exit(0)'],
    workingDirectory: '../outside', timeoutMs: 1000,
  }] }
  await assert.rejects(() => runCommandGate(escaped, { ...gate('escape'), config: { checkId: 'escape' } }, repo), /stay within repoPath/)
  await assert.rejects(() => runCommandGate(configured(repo, { workingDirectory: 'missing' }), gate(), repo), /working directory/)
})

test('kills timed out and output-heavy commands', async t => {
  const repo = await withRepo(t)
  const timeoutSettings = configured(repo, {
    args: ['-e', 'setTimeout(() => process.exit(0), 5000)'], timeoutMs: 1000,
  })
  const timed = await runCommandGate(timeoutSettings, gate(), repo)
  assert.equal(timed.status, 'failed')
  assert.equal(timed.exitCode, null)
  assert.match(timed.summary, /exceeded 1000 ms/)

  const noisySettings = configured(repo, { args: ['-e', 'process.stdout.write("x".repeat(2_000_000))'], timeoutMs: 3000 })
  const noisy = await runCommandGate(noisySettings, gate(), repo)
  assert.equal(noisy.status, 'failed')
  assert.match(noisy.summary, /output exceeded 32768 bytes/)
  assert.ok(Buffer.byteLength(noisy.output, 'utf8') <= GATE_OUTPUT_LIMIT_BYTES)
})
