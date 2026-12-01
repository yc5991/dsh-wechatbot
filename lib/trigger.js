/**
 * Wake a DSH session from outside any agent turn.
 *
 * A plugin cannot "call the model" directly: a model turn needs an Agent, and an
 * ordinary Agent only runs while a session is being driven. Two mechanisms were
 * tried in this project:
 *
 *   subagents.startActivation  creates a child, but requires a *live parent*
 *                              Agent. When DSH sits idle there is none, so the
 *                              bot could not start itself.
 *   sessionController          the same service the Web GUI uses for "new
 *                              session" and "send message". It can create an
 *                              ordinary session and admit a prompt into it,
 *                              which is exactly "wake the bot with this text".
 *
 * The session is a real DSH session: it shows up in the sidebar under the bot
 * workspace, its transcript is durable, and it can be archived and restored like
 * any other session. That is what makes "one conversation window = one session"
 * possible without inventing a second session model inside the plugin.
 */

import { randomUUID } from 'node:crypto'

const normalizePath = (path) => String(path || '').replace(/[\\/]+$/, '')

export class SessionTrigger {
  /**
   * @param {object} options
   * @param {object} options.ctx              plugin context, for service lookup
   * @param {string} options.workspacePath    default workspace path of the bot sessions
   * @param {string} [options.agentPreset]    preset used for bot sessions
   * @param {string} [options.workspaceTitle] title when the workspace is created
   */
  constructor(options) {
    this.ctx = options.ctx
    this.workspacePath = options.workspacePath
    this.agentPreset = options.agentPreset || 'standard'
    this.workspaceTitle = options.workspaceTitle || 'dsh-wechatbot'

    this.lastError = null
    this.lastSessionId = null
    this.lastPromptAt = null
    this.lastWake = null
    this.sequence = 0
  }

  /** The DSH service behind `ctx.remote.session`, or null when the profile lacks it. */
  get controller() {
    return this.ctx.get('sessionController') ?? null
  }

  get registry() {
    return this.ctx.get('workspaceRegistry') ?? null
  }

  /** Whether waking is possible at all in this composition. */
  get available() {
    return Boolean(this.controller)
  }

  /**
   * Ensure the bot workspace exists, so its sessions are grouped in the sidebar
   * instead of disappearing into "no workspace".
   */
  async ensureWorkspace(targetPath = this.workspacePath) {
    const registry = this.registry
    if (!registry) return null
    const path = normalizePath(targetPath) || normalizePath(this.workspacePath)
    const title = path === normalizePath(this.workspacePath) ? this.workspaceTitle : undefined
    try {
      const found = await registry.resolveByPath?.(path)
      if (found) {
        if (title && found.title !== title) await found.setTitle?.(title)
        return found
      }
    } catch (error) {
      this.lastError = `workspace lookup: ${error.message}`
    }
    try {
      return await registry.create(path, title)
    } catch (error) {
      // A concurrent creation (or a path race) is not fatal: resolve again.
      this.lastError = `workspace create: ${error.message}`
      try {
        return (await registry.resolveByPath?.(path)) ?? null
      } catch {
        return null
      }
    }
  }

  /** List known DSH workspaces for remote `/ws` switching. */
  listWorkspaces() {
    const registry = this.registry
    if (!registry?.list) return []
    try {
      return registry.list().map((w) => ({
        id: w.id,
        path: normalizePath(w.path),
        title: w.title || normalizePath(w.path),
      }))
    } catch {
      return []
    }
  }

  async cancelSession(sessionId) {
    if (!this.controller?.cancel) throw new Error('当前 DSH 宿主不支持中止会话')
    await this.controller.cancel({ sessionId })
  }

  async command(sessionId, line) {
    if (!this.canReuse(sessionId)) throw new Error('会话已归档或移除')
    const commands = this.ctx.get('commands')
    const agent = this.ctx.get('agents')?.get(sessionId)
    if (!commands?.execute || !agent) throw new Error('当前 DSH 会话无法执行原生斜杠命令')
    const execution = await commands.execute(agent, line, [], new AbortController().signal)
    if (!execution) throw new Error('当前 DSH 会话没有注册这条命令')
    if (execution.result?.kind !== 'success') throw new Error(execution.result?.text || 'DSH 命令执行失败')
    return execution.result
  }

  /** Create a fresh ordinary session for a new conversation window. */
  async createSession({ title, agentPreset = this.agentPreset, workspacePath = '' } = {}) {
    const controller = this.controller
    if (!controller) throw new Error('sessionController 不可用：这个 profile 没有装载 DSH Web 会话 API')
    const targetPath = normalizePath(workspacePath) || normalizePath(this.workspacePath)
    const workspace = await this.ensureWorkspace(targetPath)
    this.sequence += 1
    const value = await controller.create(workspace
      ? { workspaceId: workspace.id, agentPreset }
      : { cwd: targetPath, agentPreset })
    this.lastSessionId = value.sessionId
    return { ...value, title: title || `微信窗口 ${this.sequence}`, workspacePath: targetPath }
  }

  /**
   * Admit prompt text into a session.
   *
   * `queue` delivers at the next turn, which is what a burst of chat messages
   * wants: several messages that arrive while the bot is thinking become one
   * more turn instead of interrupting the reply in progress.
   */
  async wake(sessionId, text, {
    mode = 'queue', image = null, images = [], requireMembership = false,
    requestId = randomUUID(), signal = new AbortController().signal,
  } = {}) {
    const controller = this.controller
    if (!controller) throw new Error('sessionController 不可用：这个 profile 没有装载 DSH Web 会话 API')
    const body = String(text || '').trim()
    if (!body) throw new Error('没有可注入的内容')
    if (this.isArchived(sessionId) || (requireMembership && !this.canReuse(sessionId))) {
      throw new Error('会话已归档或移除')
    }
    const content = [{ type: 'text', text: body }]
    // The model can look at the chat itself: a sticker, a meme or a screenshot of
    // an error is information OCR cannot carry.
    for (const attachment of [image, ...images]) {
      if (!attachment?.data) continue
      if (attachment.label) content.push({ type: 'text', text: attachment.label })
      content.push({
        type: 'image',
        mediaType: attachment.mediaType || 'image/png',
        data: attachment.data,
        ...(attachment.name ? { name: attachment.name } : {}),
      })
    }
    try {
      // The Host API methods take an explicit AbortSignal, like the browser does.
      await controller.prompt({ sessionId, mode, requestId, content }, signal)
    } catch (error) {
      this.lastError = error.message
      throw error
    }
    this.lastPromptAt = Date.now()
    this.lastWake = { sessionId, requestId, mode, chars: body.length, withImage: content.some((block) => block.type === 'image'), at: this.lastPromptAt }
    return this.lastWake
  }

  /**
   * Rename the session.
   *
   * The sidebar title otherwise stays a generic "new session" string, which
   * makes a workspace full of bot conversations impossible to browse. Renaming
   * is best-effort: a failure here never blocks the turn.
   */
  async rename(sessionId, title) {
    const controller = this.controller
    if (!controller?.rename) return false
    try {
      await controller.rename({ sessionId, title: String(title || '').slice(0, 60) })
      return true
    } catch (error) {
      this.lastError = `rename: ${error.message}`
      return false
    }
  }

  /** Passive state: `running` tells whether the bot is mid-turn. */
  async state(sessionId) {
    const controller = this.controller
    if (!controller) return null
    try {
      return await controller.state({ sessionId }, new AbortController().signal)
    } catch (error) {
      this.lastError = `state: ${error.message}`
      return null
    }
  }

  async conversationPage(sessionId, beforeSeq) {
    const controller = this.controller
    if (!controller?.events) throw new Error('当前 DSH 无法预览会话')
    const page = await controller.events({ address: { kind: 'session', sessionId },
      ...(beforeSeq === undefined ? {} : { beforeSeq }), maxMessages: 40 }, new AbortController().signal)
    const records = (page.records || []).map((row) => row.event ?? row)
    const messages = records.flatMap((event) => {
      const type = event.type
      if (!['user/message', 'assistant/message'].includes(type)) return []
      const message = event.data?.message ?? event.data
      const source = event.data?.source ?? message?.source
      if (type === 'user/message' && source && source.kind !== 'user' && !source.rpcId) return []
      const blocks = Array.isArray(message?.content) ? message.content : []
      const body = blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
      const injection = type === 'user/message' && /(?:^|\n)# 收到的消息[^\n]*\n\n([\s\S]*?)(?:\n\n---|$)/u.exec(body)
      const text = (injection ? injection[1] : body).slice(0, 8000)
      return text ? [{ seq: event.seq, role: type === 'user/message' ? 'user' : 'assistant', text }] : []
    }).sort((a, b) => a.seq - b.seq)
    const sequences = records.map((event) => event.seq).filter(Number.isSafeInteger)
    const oldest = sequences.length ? Math.min(...sequences) : undefined
    return { messages, ...(page.hasMore && oldest !== undefined && oldest !== beforeSeq ? { beforeSeq: oldest } : {}) }
  }

  /**
   * Wait for the session to go idle and return its tail.
   *
   * Used by the manual wake tool; the detector path does not wait, because the
   * bot must stay responsive while a reply is being written.
   */
  async wait(sessionId, timeoutMs = 180_000, { afterSeq, signal = new AbortController().signal } = {}) {
    const controller = this.controller
    if (!controller) throw new Error('sessionController 不可用')
    return controller.wait({ sessionId, timeoutMs, maxMessages: 40, ...(afterSeq === undefined ? {} : { afterSeq }) }, signal)
  }

  async waitForReply(sessionId, { requestId, afterSeq, signal, timeoutMs = 300_000, strict = false }) {
    const result = await this.wait(sessionId, timeoutMs, { afterSeq, signal })
    if (result.reason !== 'idle') throw new Error(result.reason === 'input-required' ? 'DSH 会话正在等待输入' : '等待 DSH 回复超时')
    const outcome = await this.inspectReply(sessionId, { requestId, afterSeq, signal, throughSeq: result.state?.cursor })
    if (strict && outcome.state !== 'completed') {
      throw new Error(outcome.error || 'DSH 未确认该任务已完成')
    }
    return outcome.state === 'completed' ? outcome.result : ''
  }

  async inspectReply(sessionId, { requestId, afterSeq = -1, throughSeq, signal = new AbortController().signal }) {
    if (!requestId || !this.controller?.events) return { state: 'unknown', result: '', logs: [] }
    const sourceOf = (event) => event.data?.source ?? event.data?.message?.source
    const ownPrompt = (event) => event.type === 'user/message' && sourceOf(event)?.rpcId === requestId
    const events = new Map()
    let beforeSeq
    let truncated = false
    if (Number.isSafeInteger(throughSeq) && throughSeq <= afterSeq) return { state: 'not_started', result: '', logs: [] }
    for (let i = 0; i < 12; i += 1) {
      const page = await this.controller.events({
        address: { kind: 'session', sessionId },
        ...(Number.isSafeInteger(throughSeq) ? { throughSeq } : {}),
        ...(beforeSeq === undefined ? {} : { beforeSeq }),
        maxMessages: 80,
      }, signal)
      if (!Number.isSafeInteger(throughSeq)) throughSeq = page.cursor
      const rows = (page.records || []).map((item) => item.event ?? item)
      let oldest = Infinity
      for (const event of rows) {
        if (!Number.isSafeInteger(event.seq)) continue
        oldest = Math.min(oldest, event.seq)
        if (event.seq > afterSeq && (!Number.isSafeInteger(throughSeq) || event.seq <= throughSeq)) events.set(event.seq, event)
      }
      if (rows.some(ownPrompt) || oldest <= afterSeq + 1 || !page.hasMore) { truncated = false; break }
      truncated = true
      if (!Number.isSafeInteger(oldest) || oldest >= (beforeSeq ?? Infinity)) break
      beforeSeq = oldest
    }
    const sorted = [...events.values()].sort((a, b) => a.seq - b.seq)
    const at = sorted.findIndex(ownPrompt)
    if (at < 0) return { state: truncated ? 'unknown' : 'not_started', result: '', logs: [] }
    const following = sorted.slice(at + 1)
    // DSH emits runtime-context, tool context, and other internal user/message
    // events in the same turn. Only another actual user request ends this scope.
    const boundary = following.findIndex((event) => event.type === 'turn/end' || event.type === 'turn/start'
      || (event.type === 'user/message' && (sourceOf(event)?.kind === 'user' || sourceOf(event)?.rpcId)))
    const records = boundary < 0 ? following : following.slice(0, boundary)
    const end = following[boundary]
    const reason = end?.type === 'turn/end' ? end.data?.reason : null
    const result = assistantTextFromWait({ output: { records } }).slice(0, 48_000)
    const logs = records.filter((event) => ['tool/call', 'tool/result', 'approval/asked', 'approval/decided'].includes(event.type))
      .slice(-80).map((event) => {
        const data = event.data || {}
        const message = data.message || {}
        const content = message.content?.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
        return { seq: event.seq, type: event.type, ...(data.name ? { tool: data.name } : {}),
          ...(data.callId || message.toolCallId ? { callId: data.callId || message.toolCallId } : {}),
          ...(content ? { output: content.slice(0, 1000) } : {}), ...(message.isError ? { error: true } : {}) }
      })
    const state = reason?.kind === 'completed' && result ? 'completed'
      : reason && ['error', 'blocked'].includes(reason.kind) ? 'failed'
        : reason && ['aborted', 'cancelled'].includes(reason.kind) ? 'cancelled' : 'unknown'
    return { state, result, logs, settled: Boolean(reason),
      ...(state === 'failed' ? { error: String(reason.error?.message || 'DSH 执行失败').slice(0, 1200) } : {}) }
  }

  /**
   * Whether the session is archived right now.
   *
   * The plugin's window table is in-memory and can drift from the registry — a
   * session archived from the sidebar, or by a previous plugin instance, is
   * still "open" here. A prompt admitted to an archived session is silently
   * dropped by the archived-session gate (the turn ends `blocked`), which looks
   * exactly like the bot going quiet, so callers must check this first.
   */
  isArchived(sessionId) {
    const registry = this.registry
    if (!registry) return false
    try {
      return (registry.archivedSessionIds ?? []).includes(sessionId)
    } catch {
      return false
    }
  }

  canReuse(sessionId, workspacePath) {
    const registry = this.registry
    if (!registry) return !workspacePath
    return !this.isArchived(sessionId) && this.ownsSession(sessionId, workspacePath)
  }

  ownsSession(sessionId, workspacePath) {
    try {
      return this.registry?.list().some((workspace) => (!workspacePath || normalizePath(workspace.path) === workspacePath)
          && workspace.sessionIds.includes(sessionId))
    } catch (error) {
      this.lastError = `workspace membership: ${error.message}`
      return false
    }
  }

  async archive(sessionId) {
    const registry = this.registry
    if (!registry) return { archived: false, error: 'workspaceRegistry 不可用' }
    await registry.archiveSession(sessionId, { stopActivity: true })
    return { archived: true }
  }

  async unarchive(sessionId) {
    const registry = this.registry
    if (!registry) return { archived: false, error: 'workspaceRegistry 不可用' }
    await registry.unarchiveSession(sessionId)
    return { archived: false }
  }

  /** Remove a bot session from DSH's active sidebar and workspace membership. */
  async removeSession(sessionId) {
    const registry = this.registry
    if (!registry) return { removed: false, error: 'workspaceRegistry 不可用' }
    const workspaces = () => registry.list().filter((workspace) => workspace.sessionIds.includes(sessionId))
    let stage = '归档会话'
    try {
      const state = await this.state(sessionId)
      if (state?.running) return { removed: false, error: '会话正在运行，等它这轮结束再移除' }

      await registry.archiveSession(sessionId, { stopActivity: true })
      if (!this.isArchived(sessionId)) throw new Error('DSH 尚未确认归档状态')
      stage = '从工作区解绑'
      for (const workspace of workspaces()) await workspace.detachSession(sessionId)
      if (workspaces().length) throw new Error('DSH 仍保留此会话的工作区关联')
      if (!this.isArchived(sessionId)) throw new Error('DSH 中的归档状态已变化')
      return { removed: true, sessionId, archived: true }
    } catch (error) {
      this.lastError = `${stage}失败：${error.message}`
      return { removed: false, sessionId, error: this.lastError }
    }
  }

  /**
   * Bot sessions, live and archived.
   *
   * The workspace registry is the only place that knows an archived session, so
   * the bot workspace's headers are the source of truth; `archivedSessionIds`
   * supplies the flag.
   */
  listBotSessions(routes = {}) {
    const registry = this.registry
    if (!registry) return []
    let archived = new Set()
    try {
      archived = new Set(registry.archivedSessionIds ?? [])
    } catch { /* optional */ }
    const rows = []
    for (const workspace of registry.list?.() ?? []) {
      for (const header of workspace.getSessionHeaders?.() ?? []) {
        if (!Object.hasOwn(routes, header.id)) continue
        const route = routes[header.id]
        if (rows.some((row) => row.sessionId === header.id)) continue
        rows.push({
          sessionId: header.id,
          createdAt: header.createdAt,
          title: header.title,
          cwd: header.cwd,
          archived: archived.has(header.id),
          ...route,
          workspacePath: route?.workspacePath || header.cwd || workspace.path,
        })
      }
    }
    rows.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    return rows
  }

  /** Compact report for `wechat_status`. */
  status() {
    return {
      available: this.available,
      workspace: normalizePath(this.workspacePath),
      workspaceTitle: this.workspaceTitle,
      agentPreset: this.agentPreset,
      lastSessionId: this.lastSessionId,
      lastPromptAt: this.lastPromptAt,
      lastError: this.lastError,
    }
  }
}

/** Pull assistant text out of `sessionController.wait` output records. */
export function assistantTextFromWait(value) {
  const records = value?.output?.records ?? []
  let latest = ''
  let latestSeq = -Infinity
  for (const record of records) {
    const event = record?.event ?? record
    if (event?.type !== 'assistant/message' || event.data?.interrupted === true) continue
    const seq = Number.isSafeInteger(event.seq) ? event.seq : 0
    if (seq <= latestSeq) continue
    const blocks = event?.data?.message?.content ?? event?.data?.content ?? []
    const text = blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n').trim()
    if (text) { latest = text; latestSeq = seq }
  }
  return latest
}
