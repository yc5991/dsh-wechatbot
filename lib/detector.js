/**
 * Detector service — long-lived, owned by the plugin.
 *
 * Why a service instead of an in-process watcher: the plugin can read the
 * notification store inside DSH, but nothing inside DSH can *wake a model turn*
 * on its own. So the detection half runs as a process that is always listening,
 * and the agent half polls it. The service is started and stopped by the plugin,
 * so it is not a separate thing for the user to manage.
 *
 * Responsibilities
 *   watch   poll the notification store; a new record is queued immediately
 *   scan    every `intervalMinutes`, also read the screen (catches muted chats)
 *   serve   expose the queue over a loopback HTTP API
 *
 * The queue is persisted, so a restart does not lose unread messages.
 */

import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MessageNotifier } from './notifier.js'
import { MessageDedupe, shouldReply } from './dedupe.js'
import { contentKey } from './dedupe.js'
import { chatName } from './targets.js'

const QUEUE_VERSION = 1
const ilinkReceipt = (msg) => msg.source === 'ilink' && msg.targetId && msg.messageId
  ? JSON.stringify([msg.targetId, msg.messageId]) : null

export class DetectorService {
  /**
   * @param {object} options
   * @param {string} options.stateDir       where the queue and token live
   * @param {(reason: string) => Promise<object>} options.readScreen  screen fallback reader
   * @param {object} options.policy         atKeywords / jargonKeywords / probability
   * @param {string} options.expectedGroup
   * @param {number} [options.port]         0 = ephemeral
   * @param {number} [options.scanIntervalMinutes]
   */
  constructor(options) {
    this.stateDir = options.stateDir
    this.readScreen = options.readScreen
    this.policy = options.policy || {}
    this.expectedGroup = options.expectedGroup || ''
    this.targets = options.targets ?? null
    this.onReceived = options.onReceived
    this.port = options.port ?? 0
    this.notificationEnabled = options.notificationEnabled !== false
    this.scanEnabled = options.scanEnabled !== false
    this.notificationsOnly = options.notificationsOnly === true
    this.scanIntervalMinutes = Math.max(1, options.scanIntervalMinutes ?? 5)

    this.queuePath = join(this.stateDir, 'queue.json')
    this.metaPath = join(this.stateDir, 'detector.json')

    this.notifier = new MessageNotifier()
    this.dedupe = new MessageDedupe()
    this.server = null
    this.scanTimer = null
    this.unsubscribeNotifications = null
    this.sourceRevision = 0
    this.startedAt = null
    this.stats = { queued: 0, scanned: 0, served: 0, lastError: null, lastEventAt: null }
    // Called with the messages just queued, so the plugin can start a turn.
    this.onQueued = null
    // The first sweep after start records what already exists; it must not fire
    // a turn, or starting the service replays the whole backlog at once.
    this.baselineDone = false
    this.columns = { notifications: 0, screen: 0, ilink: 0 }

    mkdirSync(this.stateDir, { recursive: true })
    this.receipts = new Set()
    this.queue = this.loadQueue()
    // Seed the dedupe set from the persisted queue. Without this a restart
    // re-queues everything already waiting: the watcher is fresh, so the first
    // scan sees the same messages as new and the queue grows on every restart.
    if (this.queue.length > 0) {
      this.dedupe.seed(this.queue)
      // Keep the per-column counts meaningful across restarts.
      for (const m of this.queue) {
        if (m.source === 'scan') this.columns.screen += 1
        else if (m.source === 'ilink') this.columns.ilink += 1
        else this.columns.notifications += 1
      }
    }
  }

  // ------------------------------------------------------------ persistence

  loadQueue() {
    try {
      if (!existsSync(this.queuePath)) return []
      const data = JSON.parse(readFileSync(this.queuePath, 'utf8'))
      if (data.version !== QUEUE_VERSION) return []
      this.receipts = new Set((Array.isArray(data.receipts) ? data.receipts : []).filter((value) => typeof value === 'string').slice(-4096))
      return Array.isArray(data.messages) ? data.messages.flatMap((message) => {
        if (!this.targets) return [message]
        const resolved = this.targetFor(message)
        return resolved ? [{ ...message, targetId: resolved.id }] : []
      }) : []
    } catch {
      return []
    }
  }

  saveQueue(strict = false) {
    const temp = this.queuePath + '.tmp'
    try {
      const persisted = this.queue.map(({ inboundImage, inboundImages, ...rest }) => rest.source === 'ilink'
        ? { ...rest, inboundImage, inboundImages } : rest)
      writeFileSync(temp, JSON.stringify({ version: QUEUE_VERSION, messages: persisted, receipts: [...this.receipts] }), { mode: 0o600 })
      renameSync(temp, this.queuePath)
    } catch (error) {
      this.stats.lastError = `queue save: ${error.message}`
      if (strict) throw error
    } finally { try { rmSync(temp, { force: true }) } catch { /* best effort */ } }
  }

  saveMeta() {
    try {
      writeFileSync(this.metaPath, JSON.stringify({
        port: this.port,
        url: this.url,
        startedAt: this.startedAt,
        scanIntervalMinutes: this.scanIntervalMinutes,
        stats: this.stats,
        columns: this.columns,
      }, null, 2), 'utf8')
    } catch { /* best effort */ }
  }

  // ---------------------------------------------------------------- queue

  targetFor(message) {
    const name = chatName(message.groupName)
    return this.targets?.find((target) => (message.source === 'ilink' && message.targetId ? target.id === message.targetId : chatName(target.name) === name)
      && (!message.targetId || message.targetId === target.id)
      && (!message.source || (target.mode === 'clawbot' ? message.source === 'ilink'
        : message.source !== 'ilink' && (!this.notificationsOnly || message.source === 'notification'))))
  }

  hasPrivateMessage(targetId, messageId) {
    const receipt = ilinkReceipt({ source: 'ilink', targetId, messageId })
    return Boolean(receipt && (this.receipts.has(receipt) || this.queue.some((message) =>
      message.source === 'ilink' && message.targetId === targetId && message.messageId === messageId)))
  }

  /**
   * Queue messages that pass dedupe and relevance.
   *
   * Relevance means the configured group: a bot pointed at one chat must not
   * answer another, and the screen scan sees everything on display.
   */
  enqueue(messages, source) {
    const strict = source === 'ilink'
    const previous = strict ? this.queue.slice() : null
    const seen = strict ? new Map(this.dedupe.seen) : null
    const staged = []
    for (const raw of messages || []) {
      // The bot's own bubbles come back from a screen read; answering them would
      // be talking to itself.
      if (raw.own === true) continue
      const msg = { ...raw, source, queuedAt: Date.now() }
      const target = this.targetFor(msg)
      if (this.targets && !target) continue
      if (!this.targets && this.expectedGroup && chatName(this.expectedGroup) !== chatName(msg.groupName)) continue
      if (target) {
        msg.targetId = target.id
        msg.groupName = target.name
      }
      if (this.receipts.has(ilinkReceipt(msg)) || !this.dedupe.claim(msg)) continue
      const decision = shouldReply(msg, target
        ? {
            ...this.policy,
            privateChat: target.mode === 'private' || target.mode === 'clawbot',
            adminChat: target.role === 'admin',
          }
        : this.policy)
      const accepted = { ...msg, decision }
      this.queue.push(accepted)
      staged.push(accepted)
    }
    if (staged.length > 0) {
      // Bound the in-memory queue; the agent drains it, but a wedged consumer
      // must not grow the file without limit.
      while (this.queue.length > 500) {
        const discard = this.queue.findIndex((item) => item.source !== 'ilink')
        if (discard < 0) break
        this.queue.splice(discard, 1)
      }
      try {
        if (strict && this.queue.length > 500) throw new Error('待处理私聊消息过多，稍后重试')
        this.saveQueue(strict)
      } catch (error) {
        this.queue = previous
        this.dedupe.seen = seen
        throw error
      }
      const accepted = staged.filter((message) => this.queue.includes(message))
      const added = accepted.length
      this.stats.queued += added
      this.stats.lastEventAt = Date.now()
      if (this.baselineDone) this.onReceived?.(added)
      if (this.onQueued && this.baselineDone) {
        try {
          if (added) this.onQueued(accepted, source)
        } catch (error) {
          this.stats.lastError = `onQueued: ${error.message}`
        }
      }
      return added
    }
    return 0
  }

  /** Take the delivered batch, or the whole queue for the inbox drain API. */
  drain(batch = this.queue) {
    const delivered = new Set(batch)
    const out = this.queue.filter((message) => delivered.has(message))
    for (const message of out) {
      const receipt = ilinkReceipt(message)
      if (receipt) this.receipts.add(receipt)
    }
    if (this.receipts.size > 4096) this.receipts = new Set([...this.receipts].slice(-4096))
    this.queue = this.queue.filter((message) => !delivered.has(message))
    this.saveQueue()
    return out
  }

  // -------------------------------------------------------------- sources

  /** Notification half: a new record means a new message. */
  async pollNotifications() {
    if (!this.notificationEnabled) return
    const revision = this.sourceRevision
    const recent = await this.notifier.read({ limit: 30, sinceSeconds: 300 })
    if (revision !== this.sourceRevision) return
    this.columns.notifications += this.enqueue(recent, 'notification')
  }

  /** Scan half: read the screen on a fixed interval. */
  async scan(reason = 'scan') {
    if (this.notificationsOnly) return 0
    const revision = this.sourceRevision
    this.stats.scanned += 1
    try {
      const read = await this.readScreen(reason)
      if (revision !== this.sourceRevision) return 0
      const added = this.enqueue(read?.messages ?? [], 'scan')
      this.columns.screen += added
      this.saveMeta()
      return added
    } catch (error) {
      this.stats.lastError = `scan: ${error.message}`
      return 0
    }
  }

  // ----------------------------------------------------------------- http

  /**
   * Loopback-only API.
   *
   * The token exists so another local process cannot drain messages by guessing
   * the port; it is written next to the queue for the plugin to read.
   */
  async startServer() {
    this.token = randomToken()
    this.server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const send = (code, body) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(body))
      }

      if (url.pathname !== '/health' && req.headers['x-dsh-wechatbot'] !== this.token) {
        send(401, { ok: false, error: 'unauthorized' })
        return
      }

      if (url.pathname === '/health') {
        send(200, { ok: true, startedAt: this.startedAt, stats: this.stats, columns: this.columns })
        return
      }
      if (url.pathname === '/queue') {
        this.stats.served += 1
        if (req.method === 'POST' && url.searchParams.get('drain') === '1') {
          send(200, { ok: true, messages: this.drain() })
          return
        }
        send(200, { ok: true, count: this.queue.length, messages: this.queue })
        return
      }
      if (url.pathname === '/scan' && req.method === 'POST') {
        this.scan().then((added) => send(200, { ok: true, added, queued: this.queue.length }))
        return
      }
      send(404, { ok: false, error: 'not found' })
    })

    await new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.port, '127.0.0.1', () => {
        this.port = this.server.address().port
        this.url = `http://127.0.0.1:${this.port}`
        resolve()
      })
    })
    this.saveMeta()
  }

  // ------------------------------------------------------------ lifecycle

  async start() {
    if (this.startedAt) return { alreadyRunning: true, url: this.url }
    this.startedAt = Date.now()

    const revision = this.sourceRevision
    await this.startServer()
    if (revision === this.sourceRevision) await this.startDesktopSources(true)
    if (!this.startedAt) return { started: false }
    this.baselineDone = true
    this.saveMeta()
    return { started: true, url: this.url, scanIntervalMinutes: this.scanIntervalMinutes }
  }

  async updateDesktopSources({ targets, notificationEnabled, scanEnabled, notificationsOnly, scanIntervalMinutes }) {
    const desktopIds = (items) => (items || []).filter((item) => item.mode !== 'clawbot').map((item) => item.id).sort().join(',')
    const restart = notificationEnabled !== this.notificationEnabled || scanEnabled !== this.scanEnabled
      || notificationsOnly !== this.notificationsOnly || scanIntervalMinutes !== this.scanIntervalMinutes
      || desktopIds(targets) !== desktopIds(this.targets)
    if (restart) this.stopDesktopSources()
    Object.assign(this, { targets, notificationEnabled, scanEnabled, notificationsOnly, scanIntervalMinutes })
    const stale = this.queue.filter((message) => !this.targetFor(message))
    if (stale.length) this.drain(stale)
    if (restart && this.startedAt) await this.startDesktopSources(false)
    this.saveMeta()
  }

  async startDesktopSources(initial) {
    const revision = this.sourceRevision
    if (this.notificationEnabled) {
      await this.notifier.resolveAppId()
      if (revision !== this.sourceRevision) return
      if (!initial) {
        // The bridge was turned on during a running session. Existing notifications are history.
        const recent = await this.notifier.read({ limit: 200, sinceSeconds: 300 }).catch(() => [])
        if (revision !== this.sourceRevision) return
        this.dedupe.seed(recent.flatMap((message) => {
          const target = this.targetFor({ ...message, source: 'notification' })
          return target ? [{ ...message, targetId: target.id }] : []
        }))
      }
      this.unsubscribeNotifications = this.notifier.onMessage(() => {
        this.pollNotifications().catch((error) => { this.stats.lastError = error.message })
      })
      this.notifier.start()
      if (initial) await this.pollNotifications().catch(() => {})
    }
    if (revision !== this.sourceRevision) return
    if (this.scanEnabled) {
      // Seed the visible history before the first scheduled scan.
      try {
        const read = await this.readScreen('baseline')
        if (revision !== this.sourceRevision) return
        this.dedupe.seed(read?.messages ?? [])
      } catch (error) {
        this.stats.lastError = `baseline screen: ${error.message}`
      }
      if (revision !== this.sourceRevision) return
      this.scanTimer = setInterval(() => {
        this.scan().catch(() => {})
      }, this.scanIntervalMinutes * 60 * 1000)
      this.scanTimer.unref?.()
    }
  }

  stopDesktopSources() {
    this.sourceRevision += 1
    this.unsubscribeNotifications?.()
    this.unsubscribeNotifications = null
    this.notifier.stop()
    if (this.scanTimer) {
      clearInterval(this.scanTimer)
      this.scanTimer = null
    }
  }

  async stop() {
    this.stopDesktopSources()
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve))
      this.server = null
    }
    this.startedAt = null
    this.saveMeta()
    return { stopped: true }
  }

  status() {
    return {
      running: Boolean(this.startedAt),
      url: this.url,
      port: this.port,
      startedAt: this.startedAt,
      scanIntervalMinutes: this.scanIntervalMinutes,
      queued: this.queue.length,
      notificationMode: this.notificationEnabled ? this.notifier.mode : 'off',
      scanEnabled: this.scanEnabled,
      columns: this.columns,
      stats: this.stats,
    }
  }
}

function randomToken() {
  // Not a credential: it only separates this process from an unrelated local one.
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export { contentKey }
