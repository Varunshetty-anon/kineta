// GroqCloud client (OpenAI-compatible). The API key lives only in IndexedDB kv 'ai' (typed by the user in the
// AI panel) — never in source, README or git. Requests go through the main process (window.kineta.request).
//
// Two roles:
//   fast  — cheap, high-volume jobs (track vibe tags)            -> llama-3.1-8b-instant / gpt-oss-20b
//   smart — show direction + daily evolution (needs real taste)    -> gpt-oss-120b / kimi-k2 / llama-3.3-70b
// Models are discovered from /models at connect time, so if Groq retires one the next in the list is used.
import { db } from '../core/db.js'
import { bus } from '../core/bus.js'
import { todayKey } from '../core/util.js'

const K = window.kineta
const BASE = 'https://api.groq.com/openai/v1'
export const PREFS = {
  fast: ['llama-3.1-8b-instant', 'openai/gpt-oss-20b', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.3-70b-versatile'],
  smart: ['openai/gpt-oss-120b', 'moonshotai/kimi-k2-instruct-0905', 'moonshotai/kimi-k2-instruct', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'openai/gpt-oss-20b']
}
// daily token budgets per role (free tier friendly; the engine just pauses when a budget is spent)
const BUDGET = { fast: 400000, smart: 180000 }
const MIN_GAP_MS = 2400 // ~25 requests / minute across both roles

export class Groq {
  constructor() {
    this.cfg = null // { key, models: { fast, smart }, enabled }
    this.usage = { day: todayKey(), fast: 0, smart: 0, calls: 0, errors: 0 }
    this.queue = Promise.resolve()
    this.lastAt = 0
    this.pausedUntil = 0
    this.status = 'off' // off | connecting | ready | error | budget
    this.error = ''
    this.base = BASE
  }

  async load() {
    this.cfg = (await db.get('kv', 'ai').catch(() => null)) || null
    const u = await db.get('kv', 'ai-usage').catch(() => null)
    if (u?.day === todayKey()) this.usage = u
    if (this.cfg?.base) this.base = this.cfg.base // only for tools/mock-groq.mjs during development
    this.setStatus(this.cfg?.key && this.cfg?.models?.smart ? 'ready' : 'off')
  }

  get ready() {
    return this.status === 'ready' && !!this.cfg?.key && this.cfg.enabled !== false
  }

  setStatus(s, error = '') {
    this.status = s
    this.error = error
    bus.emit('ai:status', { status: s, error, models: this.cfg?.models, usage: this.usage })
  }

  // validate the key and pick the models this account can use
  async connect(key, base = null) {
    this.setStatus('connecting')
    const b = base || BASE
    const res = await K?.request?.({ url: `${b}/models`, headers: { Authorization: `Bearer ${key}` }, timeoutMs: 15000 })
    if (!res?.ok) {
      const msg = res?.status === 401 ? 'Key rejected by GroqCloud' : `Could not reach GroqCloud (${res?.status || 'offline'})`
      this.setStatus('error', msg)
      return false
    }
    const ids = new Set((res.data?.data || []).filter((m) => m.active !== false).map((m) => m.id))
    const pick = (role) => PREFS[role].find((id) => ids.has(id)) || null
    const models = { fast: pick('fast'), smart: pick('smart') }
    if (!models.smart) models.smart = models.fast
    if (!models.fast) models.fast = models.smart
    if (!models.smart) {
      this.setStatus('error', 'No supported chat model on this key')
      return false
    }
    this.cfg = { key, models, enabled: true, ...(base ? { base } : {}) }
    this.base = b
    await db.put('kv', 'ai', this.cfg)
    this.setStatus('ready')
    return true
  }

  async disconnect() {
    this.cfg = null
    await db.del('kv', 'ai').catch(() => {})
    this.setStatus('off')
  }

  spent(role) {
    if (this.usage.day !== todayKey()) this.usage = { day: todayKey(), fast: 0, smart: 0, calls: 0, errors: 0 }
    return this.usage[role] || 0
  }

  canSpend(role) {
    return this.spent(role) < BUDGET[role]
  }

  // chat completion that must return a JSON object. Serialised + rate limited; retries 429/5xx with backoff.
  chatJSON(role, system, user, { maxTokens = 1800, temperature = 0.7 } = {}) {
    const run = async () => {
      if (!this.ready) throw new Error('AI not connected')
      if (!this.canSpend(role)) {
        this.setStatus('ready', `Daily ${role} budget used`)
        throw new Error('budget')
      }
      const model = this.cfg.models[role] || this.cfg.models.smart
      const reasoning = /gpt-oss/.test(model)
      const body = {
        model,
        temperature,
        max_completion_tokens: maxTokens + (reasoning ? 1200 : 0),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        ...(reasoning ? { reasoning_effort: 'low' } : {})
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        const wait = Math.max(this.lastAt + MIN_GAP_MS - Date.now(), this.pausedUntil - Date.now(), 0)
        if (wait) await new Promise((r) => setTimeout(r, wait))
        this.lastAt = Date.now()
        const res = await K.request({
          method: 'POST',
          url: `${this.base}/chat/completions`,
          headers: { Authorization: `Bearer ${this.cfg.key}`, 'Content-Type': 'application/json' },
          body,
          timeoutMs: 60000
        })
        if (res?.ok) {
          const used = res.data?.usage?.total_tokens || 0
          this.usage[role] = this.spent(role) + used
          this.usage.calls++
          db.put('kv', 'ai-usage', this.usage).catch(() => {})
          bus.emit('ai:usage', this.usage)
          const text = res.data?.choices?.[0]?.message?.content || ''
          const json = parseJSON(text)
          if (json) return json
          throw new Error('model did not return JSON')
        }
        this.usage.errors++
        if (res?.status === 400 && body.reasoning_effort) {
          delete body.reasoning_effort // older deployments reject the param
          continue
        }
        if (res?.status === 400 && body.response_format) {
          delete body.response_format // model without JSON mode: rely on the prompt + parser
          continue
        }
        if (res?.status === 401) {
          this.setStatus('error', 'Key rejected by GroqCloud')
          throw new Error('unauthorized')
        }
        if (res?.status === 429 || res?.status >= 500 || res?.status === 0) {
          this.pausedUntil = Date.now() + [8000, 20000, 60000, 120000][attempt]
          continue
        }
        throw new Error(`groq ${res?.status}: ${(res?.text || '').slice(0, 160)}`)
      }
      throw new Error('groq: gave up after retries')
    }
    // one at a time, in order
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => {})
    return p
  }
}

// tolerant JSON extraction (handles ```json fences or prose around the object)
export function parseJSON(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    const a = text.indexOf('{')
    const b = text.lastIndexOf('}')
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(text.slice(a, b + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

export const groq = new Groq()
