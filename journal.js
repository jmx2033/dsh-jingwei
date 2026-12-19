import { mkdir, open, readFile, truncate } from 'node:fs/promises'
import path from 'node:path'
import { createInitialState, JINGWEI_EVENT_TYPES, reduceJingweiEvent } from './domain.js'
import { resolveSettingsFile } from './settings.js'

export const JOURNAL_VERSION = 1
export const JOURNAL_MAX_LINE_BYTES = 1_048_576
export const JOURNAL_REPLAY_DEFAULT_LIMIT = 100
export const JOURNAL_REPLAY_MAX_LIMIT = 500

const writerTails = new Map()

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

function serialiseData(value) {
  object(value, 'event.data')
  let json
  try { json = JSON.stringify(value) } catch (error) { throw new TypeError(`event.data is not JSON-safe: ${error.message}`) }
  if (!json || Buffer.byteLength(json, 'utf8') > JOURNAL_MAX_LINE_BYTES) throw new RangeError('event.data exceeds the journal line limit')
  return JSON.parse(json)
}

function lock(file, operation) {
  const previous = writerTails.get(file) || Promise.resolve()
  const current = previous.then(operation, operation)
  writerTails.set(file, current.then(() => undefined, () => undefined))
  return current
}

function validateEvent(value, expectedSeq) {
  const event = object(value, 'journal event')
  const allowed = new Set(['schemaVersion', 'seq', 'type', 'at', 'data'])
  for (const key of Object.keys(event)) if (!allowed.has(key)) throw new TypeError(`unknown journal event field: ${key}`)
  if (event.schemaVersion !== JOURNAL_VERSION) throw new TypeError(`unsupported journal version: ${event.schemaVersion}`)
  if (!Number.isSafeInteger(event.seq) || event.seq !== expectedSeq) throw new TypeError(`journal sequence must be ${expectedSeq}`)
  if (typeof event.type !== 'string' || !JINGWEI_EVENT_TYPES.includes(event.type)) throw new TypeError(`unknown Jingwei event type: ${event.type}`)
  if (typeof event.at !== 'string' || !Number.isFinite(Date.parse(event.at))) throw new TypeError('journal event at must be an ISO date')
  const data = serialiseData(event.data)
  const normalized = { schemaVersion: JOURNAL_VERSION, seq: event.seq, type: event.type, at: event.at, data }
  if (Buffer.byteLength(JSON.stringify(normalized), 'utf8') > JOURNAL_MAX_LINE_BYTES) throw new RangeError('journal event exceeds the line limit')
  return normalized
}

export function resolveJournalFile(config = {}, env = process.env, home) {
  return path.join(path.dirname(resolveSettingsFile(config, env, home)), 'journal.jsonl')
}

export class JingweiJournal {
  #file
  #loaded = false
  #sequence = 0
  #events = []

  constructor(file) {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new TypeError('journal file must be an absolute path')
    this.#file = path.resolve(file)
  }

  get filePath() { return this.#file }
  get latestSeq() { return this.#sequence }

  async init() {
    return lock(this.#file, async () => {
      if (this.#loaded) return { latestSeq: this.#sequence, eventCount: this.#events.length }
      await mkdir(path.dirname(this.#file), { recursive: true })
      let content = ''
      try { content = await readFile(this.#file, 'utf8') } catch (error) {
        if (error?.code !== 'ENOENT') throw error
        const handle = await open(this.#file, 'a')
        await handle.close()
      }
      if (content && !content.endsWith('\n')) {
        const lastNewline = content.lastIndexOf('\n')
        const validPrefix = lastNewline < 0 ? '' : content.slice(0, lastNewline + 1)
        await truncate(this.#file, Buffer.byteLength(validPrefix, 'utf8'))
        content = validPrefix
      }
      const events = []
      const lines = content.split('\n').filter(Boolean)
      for (const line of lines) {
        if (Buffer.byteLength(line, 'utf8') > JOURNAL_MAX_LINE_BYTES) throw new RangeError('journal line exceeds the configured size limit')
        let parsed
        try { parsed = JSON.parse(line) } catch (error) { throw new TypeError(`journal contains invalid JSON at event ${events.length + 1}: ${error.message}`) }
        events.push(validateEvent(parsed, events.length + 1))
      }
      this.#events = events
      this.#sequence = events.length
      this.#loaded = true
      return { latestSeq: this.#sequence, eventCount: events.length }
    })
  }

  async append(type, data) {
    if (!this.#loaded) throw new Error('journal must be initialized before append')
    return lock(this.#file, async () => {
      const event = validateEvent({
        schemaVersion: JOURNAL_VERSION,
        seq: this.#sequence + 1,
        type,
        at: new Date().toISOString(),
        data: serialiseData(data),
      }, this.#sequence + 1)
      const line = JSON.stringify(event) + '\n'
      const handle = await open(this.#file, 'a')
      try {
        await handle.writeFile(line, 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      this.#events.push(event)
      this.#sequence = event.seq
      return clone(event)
    })
  }

  async readAfter(after = 0, limit = JOURNAL_REPLAY_DEFAULT_LIMIT) {
    if (!this.#loaded) throw new Error('journal must be initialized before reading')
    if (!Number.isSafeInteger(after) || after < 0) throw new TypeError('after must be a non-negative safe integer')
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > JOURNAL_REPLAY_MAX_LIMIT) {
      throw new RangeError(`limit must be from 1 to ${JOURNAL_REPLAY_MAX_LIMIT}`)
    }
    const start = Math.min(after, this.#sequence)
    const events = this.#events.slice(start, start + limit)
    const nextCursor = events.length ? events.at(-1).seq : this.#sequence
    const hasMore = nextCursor < this.#sequence
    return {
      version: JOURNAL_VERSION,
      events: clone(events),
      after,
      nextCursor,
      latestSeq: this.#sequence,
      hasMore,
    }
  }

  async replayState({ onEvent } = {}) {
    if (!this.#loaded) throw new Error('journal must be initialized before replay')
    if (onEvent !== undefined && typeof onEvent !== 'function') throw new TypeError('replay observer must be a function')
    let state = createInitialState()
    for (const event of this.#events) {
      state = reduceJingweiEvent(state, event)
      onEvent?.(event, state)
    }
    return state
  }
}
