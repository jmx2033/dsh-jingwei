import { spawn } from 'node:child_process'
import { mkdtemp, open, realpath, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { normalizeSettings } from './settings.js'

export const GATE_OUTPUT_LIMIT_BYTES = 32_768
const OUTPUT_POLL_INTERVAL_MS = 20
const SAFE_ENV_NAMES = new Set([
  'path', 'pathext', 'systemroot', 'windir', 'temp', 'tmp', 'userprofile', 'home', 'tmpdir',
])

function plainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain object`)
  }
  return value
}

function commandEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key, value]) => SAFE_ENV_NAMES.has(key.toLowerCase()) && value !== undefined))
}

async function fileSize(file) {
  try { return (await stat(file)).size } catch (error) {
    if (error?.code === 'ENOENT') return 0
    throw error
  }
}

async function readPrefix(file, maxBytes) {
  if (maxBytes <= 0) return Buffer.alloc(0)
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(maxBytes)
    let position = 0
    while (position < maxBytes) {
      const { bytesRead } = await handle.read(buffer, position, maxBytes - position, position)
      if (!bytesRead) break
      position += bytesRead
    }
    return buffer.subarray(0, position)
  } finally {
    await handle.close()
  }
}

function inside(root, candidate) {
  const relative = path.relative(root, candidate)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

async function resolveRepoDirectory(repoPath, relativeDirectory, configuredRepo) {
  if (typeof repoPath !== 'string' || !path.isAbsolute(repoPath)) throw new TypeError('repoPath must be absolute')
  const root = await realpath(repoPath)
  if (configuredRepo) {
    const configuredRoot = await realpath(configuredRepo)
    const left = process.platform === 'win32' ? root.toLowerCase() : root
    const right = process.platform === 'win32' ? configuredRoot.toLowerCase() : configuredRoot
    if (left !== right) throw new Error('command repoPath does not match the configured repository')
  }
  if (typeof relativeDirectory !== 'string' || !relativeDirectory.trim() || path.isAbsolute(relativeDirectory)) {
    throw new TypeError('command working directory must be relative to repoPath')
  }
  const candidate = path.resolve(root, relativeDirectory)
  let cwd
  try { cwd = await realpath(candidate) } catch (error) {
    throw new Error(`command working directory is unavailable: ${error?.message || error}`)
  }
  if (!inside(root, cwd)) throw new Error('command working directory escapes repoPath')
  return { root, cwd }
}

function resultRecord(check, status, started, details = {}) {
  const command = JSON.stringify([check.executable, ...check.args]).slice(0, 2000)
  return {
    checkId: check.id,
    name: check.name,
    status,
    required: check.required,
    command,
    exitCode: details.exitCode ?? null,
    signal: details.signal ?? null,
    durationMs: Math.max(0, Math.round(performance.now() - started)),
    output: details.output ?? '',
    outputBytes: details.outputBytes ?? 0,
    ...(details.summary ? { summary: details.summary.slice(0, 2000) } : {}),
  }
}

export async function runCommandGate(settingsInput, gateInput, repoPath) {
  const started = performance.now()
  const settings = normalizeSettings(settingsInput)
  const gate = plainObject(gateInput, 'command gate')
  const allowedGateFields = new Set(['id', 'type', 'required', 'config', 'status', 'evidence'])
  for (const key of Object.keys(gate)) if (!allowedGateFields.has(key)) throw new TypeError(`unknown command gate field: ${key}`)
  if (gate.type !== 'command') throw new TypeError('gate type must be command')
  const config = plainObject(gate.config, 'command gate config')
  if (Object.keys(config).some(key => key !== 'checkId')) throw new TypeError('command gate config only accepts checkId')
  if (typeof config.checkId !== 'string' || !config.checkId.trim()) throw new TypeError('command gate config needs checkId')
  const check = settings.commandChecks.find(item => item.id === config.checkId.trim())
  if (!check) throw new Error(`command check ${config.checkId} is not allowlisted`)
  if (!path.isAbsolute(check.executable) && /[\\/]/.test(check.executable)) {
    throw new TypeError('relative executable paths are not allowed; configure an absolute path or allowlisted command name')
  }
  const { cwd } = await resolveRepoDirectory(repoPath, check.workingDirectory, settings.repoPath)
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-jingwei-gate-'))
  const stdoutPath = path.join(tempDir, 'stdout.bin')
  const stderrPath = path.join(tempDir, 'stderr.bin')
  let stdoutHandle
  let stderrHandle
  try {
    stdoutHandle = await open(stdoutPath, 'w', 0o600)
    stderrHandle = await open(stderrPath, 'w', 0o600)
    let child
    try {
      child = spawn(check.executable, check.args, {
        cwd,
        shell: false,
        windowsHide: true,
        env: commandEnvironment(),
        stdio: ['ignore', stdoutHandle.fd, stderrHandle.fd],
      })
    } catch (error) {
      return resultRecord(check, 'failed', started, { summary: `command could not start: ${error?.message || error}` })
    }

    let spawnError
    let timedOut = false
    let outputExceeded = false
    let closed = false
    let monitorPromise = Promise.resolve()
    child.once('error', error => { spawnError = error })
    const monitor = setInterval(() => {
      monitorPromise = monitorPromise.then(async () => {
        if (closed || timedOut || outputExceeded) return
        const total = await fileSize(stdoutPath) + await fileSize(stderrPath)
        if (total > GATE_OUTPUT_LIMIT_BYTES) {
          outputExceeded = true
          child.kill()
        }
      }).catch(() => {})
    }, OUTPUT_POLL_INTERVAL_MS)
    const timeout = setTimeout(() => {
      if (closed) return
      timedOut = true
      child.kill()
    }, check.timeoutMs)
    const exit = await new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })))
    closed = true
    clearInterval(monitor)
    clearTimeout(timeout)
    await monitorPromise

    const stdoutSize = await fileSize(stdoutPath)
    const stderrSize = await fileSize(stderrPath)
    if (stdoutSize + stderrSize > GATE_OUTPUT_LIMIT_BYTES) outputExceeded = true
    const stdoutBytes = Math.min(stdoutSize, GATE_OUTPUT_LIMIT_BYTES)
    const stderrBytes = Math.min(stderrSize, GATE_OUTPUT_LIMIT_BYTES - stdoutBytes)
    const stdout = await readPrefix(stdoutPath, stdoutBytes)
    const stderr = await readPrefix(stderrPath, stderrBytes)
    const output = Buffer.concat([stdout, stderr]).toString('utf8')
    const details = {
      exitCode: exit.code,
      signal: exit.signal,
      output,
      outputBytes: stdout.length + stderr.length,
    }
    if (spawnError) return resultRecord(check, 'failed', started, { ...details, summary: `command could not start: ${spawnError.message}` })
    if (timedOut) return resultRecord(check, 'failed', started, { ...details, summary: `command exceeded ${check.timeoutMs} ms` })
    if (outputExceeded) return resultRecord(check, 'failed', started, { ...details, summary: `command output exceeded ${GATE_OUTPUT_LIMIT_BYTES} bytes` })
    if (exit.code !== 0) return resultRecord(check, 'failed', started, { ...details, summary: `command exited with code ${exit.code ?? 'unknown'}` })
    return resultRecord(check, 'passed', started, { ...details, summary: 'command exited with code 0' })
  } finally {
    await Promise.allSettled([stdoutHandle?.close(), stderrHandle?.close()])
    await rm(tempDir, { recursive: true, force: true })
  }
}
