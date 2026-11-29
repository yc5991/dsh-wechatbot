import { randomUUID } from 'node:crypto'

export class AdminApproval {
  constructor(timeoutMs = 120_000) {
    this.timeoutMs = timeoutMs
    this.pending = new Map()
  }

  request({ binding, signal, validation, send }) {
    if (signal?.aborted) return Promise.resolve('cancelled')
    const id = randomUUID().slice(0, 8)
    return new Promise((resolve) => {
      const abort = () => this.finish(id, 'cancelled')
      const timer = setTimeout(() => this.finish(id, 'rejected'), this.timeoutMs)
      timer.unref?.()
      this.pending.set(id, { binding, signal, abort, timer, validation, resolve })
      signal?.addEventListener('abort', abort, { once: true })
      Promise.resolve().then(() => send(id, () => {
        if (!this.pending.has(id) || !validation()) throw new Error('审批已过期或会话已变化')
      })).catch(() => this.finish(id, 'unavailable'))
    })
  }

  consume(text, { targetId, accountId, peerId }) {
    const match = String(text).trim().match(/^(批|批准|拒|拒绝)\s+([a-f0-9]{8})$/i)
    if (!match) return false
    const id = match[2].toLowerCase()
    const entry = this.pending.get(id)
    if (!entry) return 'stale'
    const binding = entry.binding
    if (binding.targetId !== targetId || binding.accountId !== accountId || binding.peerId !== peerId) return 'stale'
    if (!entry.validation() || entry.signal?.aborted) {
      this.finish(id, 'cancelled')
      return 'stale'
    }
    const allowed = match[1].startsWith('批')
    this.finish(id, allowed ? 'allowed-once' : 'rejected')
    return allowed ? 'allowed' : 'rejected'
  }

  finish(id, result) {
    const entry = this.pending.get(id)
    if (!entry) return
    this.pending.delete(id)
    clearTimeout(entry.timer)
    entry.signal?.removeEventListener('abort', entry.abort)
    entry.resolve(result)
  }

  cancelAll() {
    for (const id of this.pending.keys()) this.finish(id, 'cancelled')
  }
}
