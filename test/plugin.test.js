import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { apply, Config } from '../index.js'
import { configuredTargets } from '../lib/targets.js'
import { DetectorService } from '../lib/detector.js'
import { MessageNotifier } from '../lib/notifier.js'
import { MacOSWeChatClient } from '../lib/wechat-macos.js'
import { MemoryStore } from '../lib/memory.js'
import { QuotaTracker } from '../lib/quota.js'
import { SessionDeletion } from '../lib/session-deletion.js'
import { SessionManager } from '../lib/sessions.js'
import { SessionTrigger } from '../lib/trigger.js'
import { TaskArtifacts } from '../lib/task-artifacts.js'
import { ScheduleStore } from '../lib/schedules.js'
import { NativeStickerPicker } from '../lib/native-picker.js'
import { StickerLibrary, parseStickerLabels } from '../lib/stickers.js'
import { encryptAesEcb, IlinkBridge, IlinkStore } from '../lib/ilink.js'

function withTempHome(t, prefix = 'dsh-wb-') {
  const home = mkdtempSync(join(tmpdir(), prefix))
  const prevHome = process.env.HOME
  const prevProfile = process.env.USERPROFILE
  process.env.HOME = home
  process.env.USERPROFILE = home
  t.after(() => {
    if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome
    if (prevProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevProfile
    rmSync(home, { force: true, recursive: true })
  })
  return home
}

function createHarness(config, { withSystemPrompt = false, controllerOverrides = {}, extraWorkspaces = [], executeCommand } = {}) {
  const agentDir = config.agentDir
  const workspace = {
    id: 'ws-test',
    path: agentDir,
    sessionIds: [],
    getSessionHeaders() { return this.sessionIds.map((id) => ({ id })) },
    async detachSession(id) { this.sessionIds = this.sessionIds.filter((v) => v !== id) },
  }
  const workspaces = [workspace, ...extraWorkspaces.map((ws) => ({
    ...ws, sessionIds: [], getSessionHeaders() { return this.sessionIds.map((id) => ({ id, cwd: this.path })) },
  }))]
  let sessionCount = 0
  const registry = {
    archivedSessionIds: [],
    list: () => workspaces,
    resolveByPath: (path) => workspaces.find((ws) => ws.path === path),
    async create(path, title) {
      const ws = { id: `workspace-${workspaces.length + 1}`, path, title, sessionIds: [],
        getSessionHeaders() { return this.sessionIds.map((id) => ({ id, cwd: this.path })) } }
      workspaces.push(ws)
      return ws
    },
    async archiveSession(id) { this.archivedSessionIds.push(id) },
  }
  const prompts = []
  let onPrompt = null
  const controller = {
    async create(req) {
      const sessionId = `session-${++sessionCount}`
      const target = workspaces.find((ws) => ws.id === req.workspaceId) || workspace
      target.sessionIds.push(sessionId)
      controllerOverrides.onCreate?.(req, sessionId)
      return { sessionId }
    },
    async prompt(val) { prompts.push(val); onPrompt?.(val) },
    async rename() {},
    async state() { return { running: false } },
    async events() { return { records: [] } },
    ...controllerOverrides,
  }
  let savedConfig = config
  const editor = { entries: () => [{ options: { id: 'dsh-wechatbot' } }], edit: async (_e, fn) => { savedConfig = fn(savedConfig) } }
  const tools = new Map()
  const toolMeta = new Map()
  const listeners = new Map()
  const cleanup = []
  let panel
  const services = { workspaceRegistry: registry, sessionController: controller, configEditor: editor }
  if (executeCommand) {
    services.agents = { get: (id) => workspaces.some((ws) => ws.sessionIds.includes(id)) ? { id } : null }
    services.commands = { execute: executeCommand }
  }
  if (withSystemPrompt) services.systemPrompt = {}
  const ctx = {
    get: (k) => services[k],
    on: (ev, fn) => { listeners.set(ev, fn); return () => listeners.delete(ev) },
    effect: (fn) => { const end = fn(); if (typeof end === 'function') cleanup.push(end) },
    inject: (_k, fn) => fn(ctx),
    tools: { register: (tool, meta) => { tools.set(tool.name, tool); toolMeta.set(tool.name, meta) } },
    webServer: { register: (route) => { panel = route } },
  }
  apply(ctx, config)
  const request = async (path, body) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
      url: panel.path + path,
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json' },
    })
    let status = 200
    let data
    await panel.handler(req, { writeHead(c) { status = c }, end(raw) { data = JSON.parse(raw) } })
    return { status, data }
  }
  const callTool = async (name, args, sessionId) =>
    JSON.parse(await tools.get(name).execute(args, { agent: { id: sessionId } }))
  const toolVisible = (name, sessionId) => tools.has(name) && (toolMeta.get(name)?.when?.({ agent: { id: sessionId } }) ?? true)
  const waitNextPrompt = () => new Promise((resolve) => { onPrompt = resolve })
  const disposeAll = () => { for (const fn of cleanup) fn() }
  return { workspace, registry, prompts, listeners, request, callTool, toolVisible, waitNextPrompt, disposeAll }
}

test('targets config migration, memory per-chat scoping, and sticker catalog deduplication/labeling', async (t) => {
  const dir = withTempHome(t, 'dsh-core-')

  // Targets validation
  const old = Config({ expectedGroup: '原目标', chatMode: 'private' })
  assert.equal(configuredTargets(old)[0].mode, 'private')
  assert.deepEqual(configuredTargets(Config({ ...old, targets: [] })), [])
  assert.throws(() => configuredTargets({ targets: [{ name: '测试（12）', mode: 'group' }, { name: '测试', mode: 'private' }] }), /同名/)
  const ten = Array.from({ length: 10 }, (_, i) => ({ name: `会话 ${i}`, mode: 'group' }))
  assert.equal(configuredTargets({ targets: ten }).length, 10)
  assert.throws(() => configuredTargets({ targets: [...ten, { name: '溢出', mode: 'private' }] }), /10/)

  // Per-chat memory isolation
  const memDir = join(dir, 'mem')
  const now = Date.parse('2026-11-29T12:00:00Z')
  const memory = new MemoryStore({ agentDir: memDir, dataDir: dir, now: () => now })
  const [first, second] = configuredTargets({ targets: [{ name: '甲', mode: 'group' }, { name: '乙', mode: 'private' }] })
  mkdirSync(memDir, { recursive: true })
  writeFileSync(memory.path, '# 主记忆\n\n## 印象与经验\n- 原先导入的说明\n')
  memory.add(first.id, 'recent', '甲方历史摘要', { at: now - 9 * 86_400_000 })
  memory.add(second.id, 'recent', '乙方独立记忆')
  memory.add(first.id, 'recent', '甲方今日摘要')
  memory.add(first.id, 'main', '甲方的私人协作经验')
  memory.add(first.id, 'work', '甲方导入任务已完成', { key: 'task1', closed: true })
  memory.add(first.id, 'work', '甲方导入任务已验收', { key: 'task1', closed: true })
  const firstCtx = memory.contextForPrompt(first.id, '继续甲方导入')
  assert.match(firstCtx, /甲方导入任务已验收/)
  assert.doesNotMatch(firstCtx, /甲方历史摘要|任务已完成/)
  const bCtx = memory.contextForPrompt(second.id, '乙方独立记忆')
  assert.match(bCtx, /乙方独立记忆/)
  assert.match(bCtx, /原先导入的说明/)
  assert.doesNotMatch(bCtx, /甲方/)
  for (let i = 0; i < 10; i++) memory.add(first.id, 'work', '导入项目' + i + '细'.repeat(330), { closed: true })
  assert.ok(Buffer.byteLength(readFileSync(memory.chatPath(first.id))) <= 16 * 1024)
  assert.ok([...memory.contextForPrompt(first.id, '导入项目')].length <= 1200)

  // Legacy sticker migration and manual-over-AI priority.
  const legacyPath = join(dir, 'native-stickers.json')
  const catalogPath = join(dir, 'stickers', 'catalog.json')
  const imgA = Buffer.from('one image').toString('base64')
  const imgB = Buffer.from('two image').toString('base64')
  writeFileSync(legacyPath, JSON.stringify({
    version: 1,
    items: [
      { id: 'aaaaaaaa', image: imgA, source: 'ai', tags: ['开心'], description: '模型标注', revision: 1, available: true },
      { id: 'bbbbbbbb', image: imgA, source: 'manual', tags: ['应援'], description: '手动标注', revision: 1, available: true },
      { id: 'cccccccc', image: imgB, source: 'manual', tags: ['不同'], description: '另一张', revision: 1, available: true },
    ],
  }))
  const lib = new StickerLibrary(catalogPath, { legacyPath })
  await lib.ready()
  const [merged, distinct] = lib.load().items
  assert.equal(merged.description, '手动标注')
  assert.deepEqual(merged.tags, ['应援', '开心'])
  const ai = parseStickerLabels(JSON.stringify([{ id: merged.id, tags: ['覆盖失败'], description: 'x' }]))
  assert.equal(lib.applyLabels([merged], ai), 0)
  lib.remove(merged.id)
  lib.synchronize({ items: [{ image: imgA }, { image: distinct.image }], complete: true })
  assert.deepEqual(lib.load().items.map((i) => i.id), [distinct.id])

  const layout = { width: 600, height: 750, toolbar: { x: 35, y: 705 },
    favorites: { x: 140, y: 665 }, first: { x: 63, y: 279 } }
  assert.throws(() => lib.calibrate(layout, [distinct.id, distinct.id]), /只能绑定一个格子/)
  lib.calibrate(layout, [null, distinct.id])
  const [newTile, saved] = lib.load().items
  assert.equal(newTile.image, null)
  assert.deepEqual(saved.position, { x: 151, y: 279 })
  assert.equal(saved.description, '另一张')
})

test('desktop switch preserves iLink and capture-protected mode uses notifications only', async (t) => {
  const home = withTempHome(t, 'dsh-bridge-')
  t.mock.property(process, 'platform', 'darwin')
  let detector
  let resolveOutstandingRead
  let iLinkStarts = 0
  let iLinkStops = 0
  let notifierStarts = 0
  const desktopReads = t.mock.method(MacOSWeChatClient.prototype, 'readVisible', async () => {
    throw new Error('Unexpected desktop read')
  })
  t.mock.method(MacOSWeChatClient.prototype, 'isRunning', async () => false)
  t.mock.method(MessageNotifier.prototype, 'resolveAppId', async () => {})
  t.mock.method(MessageNotifier.prototype, 'start', () => { notifierStarts += 1 })
  t.mock.method(MessageNotifier.prototype, 'read', () => resolveOutstandingRead
    ? new Promise((resolve) => { resolveOutstandingRead = resolve }) : Promise.resolve([]))
  t.mock.method(IlinkBridge.prototype, 'start', async () => { iLinkStarts += 1 })
  t.mock.method(IlinkBridge.prototype, 'stop', async () => { iLinkStops += 1 })
  t.mock.method(DetectorService.prototype, 'startServer', async function () { detector = this })

  const desktopTarget = { name: '测试桌面聊天', mode: 'group' }
  const directTarget = { name: '测试绑定私聊', mode: 'clawbot', accountId: 'test-account', userId: 'test-user' }
  const harness = createHarness({ agentDir: join(home, 'agent'), targets: [desktopTarget, directTarget],
    desktopRpaEnabled: true, captureProtected: true, trigger: { onNotification: false } })
  try {
    assert.equal((await harness.request('/detector', { action: 'start' })).data.ok, true)
    assert.equal(detector.notificationEnabled, true)
    assert.equal(detector.scanEnabled, false)
    assert.equal(notifierStarts, 1)
    const message = { groupName: desktopTarget.name, sender: '测试', content: '测试通知', isAtMe: true }
    assert.equal(detector.enqueue([message], 'scan'), 0)
    assert.equal((await harness.request('/detector', { action: 'scan' })).data.ok, false)
    const nextPrompt = harness.waitNextPrompt()
    assert.equal(detector.enqueue([message], 'notification'), 1)
    const wake = await nextPrompt
    const read = await harness.callTool('wechat_read', {}, wake.sessionId)
    assert.equal(read.source, 'notification')
    assert.equal(read.messages[0].content, message.content)
    assert.equal(desktopReads.mock.callCount(), 0)

    resolveOutstandingRead = true
    const readBeforeDisable = detector.pollNotifications()
    assert.equal((await harness.request('/settings', { desktopRpaEnabled: false })).data.ok, true)
    resolveOutstandingRead([{ ...message, content: '关闭后的迟到通知' }])
    await readBeforeDisable
    resolveOutstandingRead = false
    const status = (await harness.request('/status')).data
    assert.deepEqual(status.targets.map((row) => row.mode), ['clawbot'])
    assert.equal(status.detector.running, true)
    assert.equal(status.configuredTargetCount, 2)
    assert.equal(detector.notificationEnabled, false)
    assert.equal(detector.enqueue([message], 'notification'), 0)
    assert.equal((await harness.callTool('wechat_read', {}, wake.sessionId)).ok, false)
    assert.equal((await harness.request('/screenshot', {})).status, 409)
    assert.equal((await harness.request('/stickers')).status, 400)
    assert.equal(iLinkStarts, 1)
    assert.equal(iLinkStops, 0)

    assert.equal((await harness.request('/settings', { desktopRpaEnabled: true })).data.ok, true)
    assert.equal((await harness.request('/status')).data.targets.length, 2)
    assert.equal(notifierStarts, 2)
    assert.equal(iLinkStarts, 1)
    assert.equal(iLinkStops, 0)

    await harness.request('/settings', { desktopRpaEnabled: false })
    const edited = { ...directTarget, name: '修改后的绑定私聊' }
    assert.equal((await harness.request('/settings', { targets: [edited] })).data.ok, true)
    await harness.request('/settings', { desktopRpaEnabled: true })
    assert.deepEqual((await harness.request('/status')).data.targets.map((row) => row.name).sort(),
      [desktopTarget.name, edited.name].sort())
  } finally {
    await harness.request('/detector', { action: 'stop' })
    harness.disposeAll()
  }
})

test('conversation memory previews only bot sessions and resets backed-up plugin data', async (t) => {
  const home = withTempHome(t, 'dsh-memory-panel-')
  const root = join(home, '.dsh', 'dsh-wechatbot')
  const agentDir = join(root, 'agent')
  const target = { name: '测试私聊', mode: 'clawbot', role: 'admin', accountId: 'old-test', userId: 'test-peer' }
  const [chat] = configuredTargets({ targets: [target] })
  const store = new IlinkStore(root)
  store.saveAccount({ accountId: target.accountId, userId: target.userId, token: 'test-token' })
  const harness = createHarness({ agentDir, targets: [target], desktopRpaEnabled: false }, { controllerOverrides: {
    async events() { return { records: [
      { event: { seq: 1, type: 'user/message', data: { source: { kind: 'runtime' }, content: [{ type: 'text', text: 'internal' }] } } },
      { event: { seq: 2, type: 'user/message', data: { source: { rpcId: 'test' }, content: [{ type: 'text', text: '# 记忆\n\nprivate\n\n---\n\n# 收到的消息\n\n展示这句' }] } } },
      { event: { seq: 3, type: 'assistant/message', data: { content: [{ type: 'text', text: '已收到' }] } } },
    ], hasMore: false } },
  } })
  try {
    const runtimeWorkspace = (await harness.request('/status')).data.workspacePath
    const botWorkspace = harness.registry.resolveByPath(runtimeWorkspace)
    botWorkspace.sessionIds.push('test-conversation')
    harness.workspace.sessionIds.push('unrelated-conversation')
    const routesPath = join(root, 'data', 'sessions', 'targets.json')
    mkdirSync(join(root, 'data', 'sessions'), { recursive: true })
    writeFileSync(routesPath, JSON.stringify({ 'test-conversation': { targetName: chat.name, targetId: chat.id, workspacePath: runtimeWorkspace } }))
    const memory = new MemoryStore({ agentDir, dataDir: join(root, 'data') })
    memory.add(chat.id, 'agreements', '本聊天约定')
    memory.add(chat.id, 'main', '总记忆示例')
    assert.deepEqual((await harness.request('/sessions')).data.chats, [{ id: chat.id, name: chat.name }])
    const preview = (await harness.request('/sessions/content?sessionId=test-conversation')).data
    assert.deepEqual(preview.messages.map((message) => message.text), ['展示这句', '已收到'])
    assert.equal((await harness.request('/sessions/content?sessionId=unrelated-conversation')).status, 400)
    assert.match((await harness.request('/sessions/memory?chatId=' + chat.id)).data.text, /本聊天约定/)
    assert.equal((await harness.request('/sessions/memory', { chatId: chat.id, confirm: true })).data.ok, true)
    assert.doesNotMatch(memory.chatDocument(chat.id), /本聊天约定/)
    assert.match(readFileSync(join(agentDir, 'MEMORY.md'), 'utf8'), /总记忆示例/)
    memory.add(chat.id, 'agreements', '重绑需要保留')

    await harness.request('/settings', { targets: [{ ...target, workspacePath: runtimeWorkspace }] })
    store.saveAccount({ accountId: 'new-test', userId: target.userId, token: 'test-token-rotated' })
    assert.equal((await harness.request('/settings', { targets: [{ ...target, accountId: 'new-test', name: '改名后的私聊' }] })).data.ok, true)
    const [rebound] = (await harness.request('/status')).data.targets
    assert.equal(rebound.id, chat.id)
    assert.equal(rebound.configuredWorkspacePath, runtimeWorkspace)
    assert.match((await harness.request('/sessions/memory?chatId=' + chat.id)).data.text, /重绑需要保留/)

    writeFileSync(join(runtimeWorkspace, 'keep.txt'), 'work')
    assert.equal((await harness.request('/data/reset', {})).status, 400)
    const reset = (await harness.request('/data/reset', { confirm: true })).data
    assert.equal(reset.ok, true)
    const backup = join(root, 'reset-backups', reset.backupId)
    assert.ok(existsSync(join(backup, 'ilink', 'accounts.json')))
    assert.match(readFileSync(join(backup, 'MEMORY.md'), 'utf8'), /总记忆示例/)
    assert.deepEqual((await harness.request('/status')).data.targets, [])
    assert.deepEqual((await harness.request('/sessions')).data.sessions, [])
    assert.deepEqual(harness.registry.archivedSessionIds, ['test-conversation'])
    assert.equal(readFileSync(join(runtimeWorkspace, 'keep.txt'), 'utf8'), 'work')
    assert.ok(existsSync(join(agentDir, 'AGENT.md')))
  } finally { harness.disposeAll() }
})

test('iLink retries a failed handoff before advancing its cursor and persists queue receipts', async (t) => {
  const home = withTempHome(t, 'dsh-cursor-')
  const signal = new AbortController()
  const cursors = []
  const persisted = []
  let attempts = 0
  const bridge = new IlinkBridge({
    store: { getSyncBuf: () => 'old', saveSyncBuf: (_id, cursor) => persisted.push(cursor) },
    fetchImpl: async (url, init) => {
      if (!String(url).includes('getupdates')) return Response.json({ ret: 0 })
      cursors.push(JSON.parse(init.body).get_updates_buf)
      if (cursors.length < 3) return Response.json({ ret: 0, get_updates_buf: 'next', msgs: [{ message_id: 1 }] })
      signal.abort()
      return Response.json({ ret: 0, msgs: [] })
    },
    sleepImpl: async () => {},
  })
  bridge.normalizeInboundMessage = async () => ({ content: 'hello' })
  await bridge.runAccountLoop({ account: { accountId: 'test', token: 'fixture' }, accountTargets: [{}], abortController: signal,
    onMessages: async () => { if (++attempts === 1) throw new Error('Local handoff failed') } })
  assert.deepEqual(cursors, ['old', 'old', 'next'])
  assert.deepEqual(persisted, ['next'])

  const target = { id: '123', name: 'mock', mode: 'clawbot' }
  const options = { stateDir: join(home, 'queue'), targets: [target] }
  const message = { targetId: target.id, groupName: target.name, messageId: '1', content: 'image', inboundImages: [{ data: 'fixture' }] }
  const initial = new DetectorService(options)
  assert.equal(initial.enqueue([message], 'ilink'), 1)
  const reopened = new DetectorService(options)
  assert.deepEqual(reopened.queue[0].inboundImages, message.inboundImages)
  assert.equal(reopened.hasPrivateMessage(target.id, '1'), true)
  reopened.drain()
  const consumed = new DetectorService(options)
  assert.equal(consumed.hasPrivateMessage(target.id, '1'), true)
  assert.equal(consumed.hasPrivateMessage('other-chat', '1'), false)
  assert.equal(consumed.enqueue([message], 'ilink'), 0)
})

test('auto-start waits for the next load and starts ready private channels independently of desktop WeChat', async (t) => {
  const home = withTempHome(t, 'dsh-startup-')
  t.mock.property(process, 'platform', 'darwin')
  t.mock.method(MacOSWeChatClient.prototype, 'isRunning', async () => false)
  const directStart = t.mock.method(IlinkBridge.prototype, 'start', async (targets) => {
    assert.deepEqual(targets.map((chat) => chat.accountId), ['bound-test'])
  })
  t.mock.method(IlinkBridge.prototype, 'isAccountReady', (id) => id === 'bound-test')
  t.mock.method(IlinkBridge.prototype, 'stop', async () => {})
  const start = t.mock.method(DetectorService.prototype, 'start', async function () {
    this.startedAt = Date.now()
    this.baselineDone = true
    assert.equal(this.notificationEnabled, false)
    assert.equal(this.scanEnabled, false)
    assert.ok(this.targets.every((target) => target.mode === 'clawbot'))
  })
  const config = { agentDir: join(home, 'agent'), desktopRpaEnabled: true, targets: [
    { name: '测试群', mode: 'group' },
    { name: '已绑定测试私聊', mode: 'clawbot', accountId: 'bound-test' },
    { name: '未就绪测试私聊', mode: 'clawbot', accountId: 'unbound-test' },
  ] }
  const stopped = createHarness(config)
  try {
    assert.equal((await stopped.request('/status')).data.settings.autoStart, false)
    assert.equal((await stopped.request('/settings', { autoStart: true })).data.settings.autoStart, true)
    assert.equal((await stopped.request('/status')).data.detector.running, false)
    assert.equal(start.mock.callCount(), 0)
  } finally { stopped.disposeAll() }

  const reopened = createHarness({ ...config, autoStart: true })
  try {
    for (let i = 0; !directStart.mock.callCount() && i < 30; i += 1) await sleep(5)
    assert.equal(start.mock.callCount(), 1)
    assert.equal(directStart.mock.callCount(), 1)
    assert.equal((await reopened.request('/status')).data.detector.running, true)
  } finally {
    await reopened.request('/detector', { action: 'stop' })
    reopened.disposeAll()
  }
})

test('multi-chat batch send guard, shared quota, and AI sticker labeling', { timeout: 8000 }, async (t) => {
  const home = withTempHome(t, 'dsh-multi-')
  t.mock.property(process, 'platform', 'darwin')
  let detector
  t.mock.method(DetectorService.prototype, 'start', async function () { detector = this; this.baselineDone = true })
  t.mock.method(DetectorService.prototype, 'stop', async () => ({}))
  t.mock.method(MacOSWeChatClient.prototype, 'isRunning', async () => true)
  t.mock.method(MacOSWeChatClient.prototype, 'targetReadiness', async (targets) => ({ [targets[0].id]: true }))
  t.mock.method(MacOSWeChatClient.prototype, 'targetCaptureProtection', async () => ({}))
  t.mock.method(MacOSWeChatClient.prototype, 'hasCaptureProtectedWindow', async () => false)
  const sends = []
  const sentImages = []
  t.mock.method(MacOSWeChatClient.prototype, 'send', async function (text, options) {
    if (options.requireFront) throw new Error('微信窗口已切换')
    await options.beforeSubmit()
    sends.push([this.expectedGroup, text, ...(options.mentions ?? [])])
    return { sent: text, delaySeconds: 0 }
  })
  t.mock.method(MacOSWeChatClient.prototype, 'sendImage', async function (path, { beforeSubmit }) {
    await beforeSubmit()
    sentImages.push([this.expectedGroup, path])
    return { submitted: true }
  })

  const agentDir = join(home, 'agent')
  const config = {
    agentDir,
    targets: [{ name: '测试群', mode: 'group' }, { name: '测试私聊', mode: 'private' }],
    dailyProactiveLimit: 3,
    ocrEnabled: false,
    dragCopyEnabled: false,
    attachScreenshot: false,
    replyDelayMinSeconds: 0,
    replyDelayMaxSeconds: 0,
  }
  let harness
  harness = createHarness(config, {
    controllerOverrides: {
      onCreate(req, id) { if (id === 'session-3') assert.equal(req.agentPreset, 'wechatbot') },
      async openWorkspacePath({ path }) { openedPaths.push(path); return { opened: true } },
      async wait({ sessionId }) {
        const p = harness.prompts.find((r) => r.sessionId === sessionId)
        assert.match(p.content[0].text, /只返回 JSON 数组/)
        assert.equal(harness.toolVisible('wechat_send', sessionId), false)
        const guard = harness.listeners.get('tools/pre-execute')
        assert.equal((await guard({ name: 'bash', agent: { id: sessionId } }, async () => ({ kind: 'allow' }))).kind, 'deny')
        const id = p.content.at(-2).text.split(' ').at(-1)
        const text = JSON.stringify([{ id, tags: ['高兴', '赞同'], description: '用来表达认可' }])
        return { reason: 'idle', output: { records: [{ event: { type: 'assistant/message', data: { content: [{ type: 'text', text }] } } }] } }
      },
    },
  })

  const openedPaths = []
  try {
    assert.equal((await harness.request('/workspace/open', {})).data.ok, true)
    assert.equal((await harness.request('/agent/open', {})).data.ok, true)
    assert.deepEqual(openedPaths, [join(home, '.dsh', 'dsh-wechatbot', 'workspace'), agentDir])
    assert.equal((await harness.request('/settings', { documents: { agent: '# 导入角色\n' } })).data.ok, true)
    assert.equal((await harness.request('/detector', { action: 'start' })).data.ok, true)
    assert.equal(detector.enqueue([
      { groupName: '测试群', sender: '成员', content: '重复文字', isAtMe: true },
      { groupName: '测试私聊', sender: '成员', content: '重复文字', isAtMe: true },
      { groupName: '测试', sender: '成员', content: '非目标群', isAtMe: true },
    ], 'notification'), 2)
    for (let i = 0; harness.prompts.length < 2 && i < 40; i += 1) await sleep(20)
    assert.match(harness.prompts[0].content[0].text, /导入角色/)

    const [a, b] = harness.prompts.map((p) => p.sessionId)
    const tools = (await harness.request('/tools')).data.tools
    assert.deepEqual(tools, ['wechat_read', 'wechat_send', 'wechat_stickers', 'wechat_send_image'])
    assert.ok(tools.every((name) => harness.toolVisible(name, a) && !harness.toolVisible(name, 'native-session')))
    assert.equal((await harness.callTool('wechat_stickers', { action: 'list' }, 'native-session')).ok, false)

    const imageDir = join(home, '.dsh', 'dsh-wechatbot', 'data', 'stickers')
    const image = join(imageDir, 'example.png')
    const outsideImage = join(home, 'outside.png')
    mkdirSync(imageDir, { recursive: true })
    writeFileSync(image, 'fixture image')
    writeFileSync(outsideImage, 'excluded test image')
    assert.equal((await harness.callTool('wechat_send_image', { path: outsideImage }, a)).ok, false)
    assert.equal((await harness.callTool('wechat_send_image', { name: 'example' }, a)).ok, true)
    assert.deepEqual(sentImages, [['测试群', image]])

    const mention = { text: '第一条', mentions: ['测试成员', '测试成员'] }
    assert.match((await harness.callTool('wechat_send', { messages: [mention] }, a)).error, /已开启/)
    assert.equal((await harness.request('/settings', { groupMentionsEnabled: true })).data.ok, true)
    const registered = (await harness.request('/status')).data.targets
    assert.equal((await harness.request('/settings', { targets: registered.map((row) => ({
      name: row.name, mode: row.mode, displayName: row.mode === 'group' ? '群聊别名' : '',
    })) })).data.ok, true)
    assert.equal((await harness.request('/status')).data.targets[0].displayName, '群聊别名')
    assert.match((await harness.callTool('wechat_send', { messages: [mention] }, b)).error, /桌面群聊/)
    assert.match((await harness.callTool('wechat_send', { messages: [{ text: '提醒', mentions: ['所有人'] }] }, a)).error, /个人群昵称/)
    const batch = await harness.callTool('wechat_send', { messages: [mention, '切窗失败'] }, a)
    assert.equal(batch.sentCount, 1)
    assert.deepEqual(batch.results[0].mentions, ['测试成员'])
    assert.match(batch.results[1].error, /窗口已切换/)
    assert.equal((await harness.callTool('wechat_send', { messages: ['另一个聊天'] }, b)).ok, true)
    assert.match((await harness.callTool('wechat_send', { messages: ['超额'] }, b)).results[0].error, /额度/)
    assert.deepEqual(sends, [['测试群', '第一条', '测试成员'], ['测试私聊', '另一个聊天']])
    assert.equal(new QuotaTracker(join(home, '.dsh', 'dsh-wechatbot', 'data', 'quota.json'), 3).remaining, 0)

    const status = (await harness.request('/status')).data
    const library = new StickerLibrary(join(home, '.dsh', 'dsh-wechatbot', 'data', 'stickers', 'catalog.json'))
    const [existing] = library.synchronize({ complete: true, items: [{ image: 'aW1hZ2U=' }] }).items
    const layout = { width: 600, height: 750, toolbar: { x: 35, y: 705 },
      favorites: { x: 140, y: 665 }, first: { x: 63, y: 279 } }
    assert.equal((await harness.request('/settings', { captureProtected: true })).data.ok, true)
    const calibration = await harness.request('/stickers/calibrate', { targetId: status.targets[0].id, layout, slots: [existing.id, null] })
    assert.equal(calibration.data.ok, true)
    assert.deepEqual(calibration.data.stickers.map(({ slot, thumbnail }) => [slot, Boolean(thumbnail)]), [[1, true], [2, false]])
    await harness.request('/stickers/auto-label', {})
    let st
    for (let i = 0; i < 20; i += 1) {
      st = (await harness.request('/stickers')).data
      if (st.job.state !== 'running') break
      await sleep(15)
    }
    assert.equal(st.job.state, 'done')
    assert.deepEqual(st.stickers[0].tags, ['高兴', '赞同'])

    const scan = t.mock.method(NativeStickerPicker.prototype, 'collectFirstPage', async () => ({ layout, complete: true, items: [
      { image: 'c2Vjb25k', slot: 1, position: { x: 63, y: 279 } },
      { image: existing.image, slot: 2, position: { x: 151, y: 279 } },
    ] }))
    const targetId = status.targets[0].id
    assert.match((await harness.request('/stickers/sync', { targetId })).data.error, /防截屏/)
    assert.equal(scan.mock.callCount(), 0)
    await harness.request('/settings', { captureProtected: false })
    const refreshed = await harness.request('/stickers/sync', { targetId })
    const firstPage = refreshed.data.stickers.filter(({ available }) => available)
    assert.deepEqual(firstPage.map(({ slot, thumbnail }) => [slot, Boolean(thumbnail)]), [[1, true], [2, true]])
    assert.equal(firstPage[1].id, existing.id)
    assert.deepEqual(firstPage[1].tags, ['高兴', '赞同'])
  } finally {
    await harness.request('/detector', { action: 'stop' })
    harness.disposeAll()
  }
})

test('session isolation, workspace detach guard, maxTurns auto-rotation, and system-prompt/assemble injection', { timeout: 6000 }, async (t) => {
  const home = withTempHome(t, 'dsh-sess-')
  t.mock.property(process, 'platform', 'darwin')
  let detector
  t.mock.method(DetectorService.prototype, 'start', async function () { detector = this; this.baselineDone = true })
  t.mock.method(DetectorService.prototype, 'stop', async () => ({ running: false }))
  const ensureWin = t.mock.method(MacOSWeChatClient.prototype, 'ensureTargetWindow', async () => ({ ok: true }))
  t.mock.method(MacOSWeChatClient.prototype, 'readVisible', async () => ({
    source: 'ocr',
    group: '测试群',
    messages: [
      { groupName: '测试群', sender: '甲', content: '旧消息' },
      { groupName: '测试群', sender: '甲', content: '@豆包 第二轮' },
    ],
  }))

  // Direct SessionManager maxTurns unit check
  const unitMem = { append() {} }
  const mgr = new SessionManager({ memory: unitMem, maxTurns: 3, stateOf: async () => false })
  mgr.register('w1')
  for (let i = 0; i < 3; i += 1) {
    assert.equal(mgr.openWindow()?.sessionId, 'w1')
    mgr.touch('w1', { messages: 1 })
  }
  assert.equal(mgr.openWindow(), null)

  // Detach failure guard check
  const failServices = {
    workspaceRegistry: {
      archivedSessionIds: [],
      list: () => [{ id: 'w', path: '/a', sessionIds: ['s1'], detachSession: async () => { throw new Error('write failed') } }],
      async archiveSession(id) { this.archivedSessionIds.push(id) },
    },
    sessionController: { state: async () => ({ running: false }), prompt: async () => {} },
  }
  const failTrigger = new SessionTrigger({ ctx: { get: (k) => failServices[k] }, workspacePath: '/a' })
  const failedRemove = await failTrigger.removeSession('s1')
  assert.equal(failedRemove.removed, false)
  await assert.rejects(failTrigger.wake('s1', 'hi'), /会话已归档或移除/)

  // End-to-end system-prompt/assemble + maxTurnsPerSession=2 proactive archive + wechat_read scoping
  const agentDir = join(home, 'bot-agent')
  const harness = createHarness({
    agentDir,
    expectedGroup: '测试群',
    maxTurnsPerSession: 2,
    captureProtected: true,
    replyCooldownSeconds: 0,
  }, { withSystemPrompt: true })

  const incoming = async (content) => {
    const next = harness.waitNextPrompt()
    detector.enqueue([{ groupName: '测试群', sender: '甲', content, isAtMe: true }], 'notification')
    return next
  }

  try {
    await harness.request('/detector', { action: 'start' })
    const p1 = await incoming('@豆包 第一轮')
    assert.equal(p1.sessionId, 'session-1')
    assert.doesNotMatch(p1.content[0].text, /AGENT\.md|PERSONA\.md/)
    assert.equal(ensureWin.mock.callCount(), 0)
    const workdir = join(home, '.dsh', 'dsh-wechatbot', 'workspace')
    assert.equal(harness.registry.resolveByPath(workdir).title, 'dsh-wechatbot')
    assert.ok(harness.registry.resolveByPath(workdir).sessionIds.includes(p1.sessionId))

    const assemble = harness.listeners.get('system-prompt/assemble')
    const botSys = await assemble(null, { agent: { id: 'session-1' } }, async () => ({ sections: [{ name: 'persona', text: 'old' }, { name: 'deployment', text: 'old prompt' }] }))
    assert.equal(botSys.sections.length, 1)
    assert.equal(botSys.sections[0].complete, true)
    assert.equal(botSys.sections[0].interpolate, false)
    assert.match(botSys.sections[0].text, /AGENT\.md[\s\S]*PERSONA\.md/)
    assert.match(botSys.sections[0].text, /微信聊天名称："测试群"/)
    assert.doesNotMatch(botSys.sections[0].text, /普通群成员|PERSONA\.private/)
    const otherSys = await assemble(null, { agent: { id: 'unrelated' } }, async () => ({ sections: [{ name: 'persona', text: 'keep' }] }))
    assert.equal(otherSys.sections[0].text, 'keep')

    const p2 = await incoming('@豆包 第二轮')
    assert.equal(p2.sessionId, 'session-1')

    // Turn 3 rotates: session-1 proactively archived & summarized into MEMORY.md, session-2 opened
    const p3 = await incoming('@豆包 第三轮')
    assert.equal(p3.sessionId, 'session-2')
    assert.ok(harness.registry.archivedSessionIds.includes('session-1'))
    const [target] = configuredTargets({ expectedGroup: '测试群' })
    const memory = new MemoryStore({ agentDir, dataDir: join(home, '.dsh', 'dsh-wechatbot', 'data') })
    assert.match(memory.readChat(target.id).recent[0].text, /这段聊了 2 条消息/)
    assert.doesNotMatch(readFileSync(memory.path, 'utf8'), /这段聊了/)
    assert.deepEqual((await harness.callTool('wechat_read', { mode: 'ocr' }, 'session-1')).messages, [])
  } finally {
    await harness.request('/detector', { action: 'stop' })
    harness.disposeAll()
  }
})

test('offline session deletion worker waits for host exit and removes only authorized files', {
  skip: process.platform !== 'darwin' && process.platform !== 'win32',
  timeout: 30_000,
}, async (t) => {
  const home = withTempHome(t, 'dsh-del-')
  const root = join(home, '.dsh')
  const bucket = '--users-fixture-.dsh-dsh-wechatbot-agent--'
  const id = 'authorized-test-session'
  const jobDir = join(root, 'dsh-wechatbot', 'data', 'sessions', 'pending-deletions')
  const folder = join(root, 'sessions', bucket, id)
  const untouched = join(root, 'sessions', bucket, 'other-session')
  const cacheRoot = join(root, 'storages', 'session_projcache', 'sessions')
  for (const p of [jobDir, folder, untouched, cacheRoot]) mkdirSync(p, { recursive: true })
  const log = join(folder, 'test.jsonl.zstd')
  const cache = join(cacheRoot, `${id}.json`)
  const job = join(jobDir, `${id}.json`)
  writeFileSync(log, 'simulated')
  writeFileSync(join(folder, 'session.lock'), '')
  writeFileSync(cache, '{}')
  writeFileSync(job, JSON.stringify({ id, bucket, stage: 'waiting' }))

  const deletion = new SessionDeletion({ home, trigger: {}, ctx: {} })
  assert.equal(deletion.logBucket({ kind: 'jsonl', path: log }, id), bucket)

  const worker = await deletion.worker()
  const host = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { windowsHide: true })
  const stopped = once(host, 'exit')
  const purge = spawn(worker, [root, id, String(host.pid)], { windowsHide: true })
  const completed = once(purge, 'exit')
  t.after(() => { if (host.exitCode === null) host.kill(); if (purge.exitCode === null) purge.kill() })

  await sleep(250)
  assert.equal(existsSync(log), true)
  host.kill()
  await stopped
  assert.equal((await completed)[0], 0)
  assert.equal(JSON.parse(readFileSync(job, 'utf8')).stage, 'purged')
  assert.equal(existsSync(folder), false)
  assert.equal(existsSync(cache), false)
  assert.equal(existsSync(untouched), true)

  let archived = true
  let inSearch = true
  const verifier = new SessionDeletion({
    home,
    trigger: {
      registry: { list: () => [] },
      controller: { list: async () => ({ items: [] }), search: async () => ({ items: inSearch ? [{ sessionId: id }] : [] }) },
      isArchived: () => archived,
      unarchive: async () => { archived = false; return { archived: false } },
    },
    ctx: { get: () => ({ stat: async () => undefined }) },
  })
  await verifier.visitJobs()
  assert.equal(existsSync(job), true)
  inSearch = false
  await verifier.visitJobs()
  assert.equal(archived, false)
  assert.equal(existsSync(job), false)
})

test('headless clawbot QR bind, typing indicator, AES image inbound/sticker outbound without desktop WeChat', {
  timeout: 10_000,
}, async (t) => {
  const home = withTempHome(t, 'dsh-claw-')
  t.mock.property(process, 'platform', 'darwin')
  t.mock.method(MacOSWeChatClient.prototype, 'isRunning', async () => false)

  const inboundPng = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const mediaKey = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
  const encryptedInbound = encryptAesEcb(inboundPng, mediaKey)
  let pushed = false
  const apiCalls = []

  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null
    apiCalls.push({ url: String(url), body })
    if (String(url).includes('get_bot_qrcode')) {
      return new Response(JSON.stringify({ qrcode: 'q-1', qrcode_img_content: 'https://ilinkai.weixin.qq.com/qr/1' }), { status: 200 })
    }
    if (String(url).includes('get_qrcode_status')) {
      return new Response(JSON.stringify({
        status: 'confirmed', bot_token: 'bot-tok-1', ilink_bot_id: 'claw01@im.bot', ilink_user_id: 'peer01@im.wechat',
      }), { status: 200 })
    }
    if (String(url).includes('getupdates')) {
      if (pushed) {
        await new Promise((resolve) => init.signal?.addEventListener('abort', resolve, { once: true }))
        return new Response(JSON.stringify({ ret: 0, msgs: [] }), { status: 200 })
      }
      pushed = true
      return new Response(JSON.stringify({
        ret: 0,
        get_updates_buf: 'buf-2',
        msgs: [{
          message_id: 9007199254740999,
          from_user_id: 'peer01@im.wechat',
          message_type: 1,
          context_token: 'ctx-tok-1',
          item_list: [
            { type: 1, text_item: { text: '帮我看看这张图' } },
            { type: 2, image_item: { aeskey: mediaKey.toString('hex'), media: { encrypt_query_param: 'dl-1' } } },
          ],
        }],
      }), { status: 200 })
    }
    if (String(url).includes('/download?encrypted_query_param=dl-1')) {
      return new Response(encryptedInbound, { status: 200 })
    }
    if (String(url).includes('getconfig')) {
      return new Response(JSON.stringify({ ret: 0, typing_ticket: 'ticket-1' }), { status: 200 })
    }
    if (String(url).includes('getuploadurl')) {
      return new Response(JSON.stringify({ upload_full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/mock-up' }), { status: 200 })
    }
    if (String(url).includes('mock-up')) {
      assert.equal(init.method, 'POST')
      return new Response('', { status: 200, headers: { 'x-encrypted-param': 'dl-out-1' } })
    }
    if (String(url).includes('sendmessage') && body.msg.item_list[0].text_item?.text === '模拟发送超时') {
      throw new Error('mock timeout')
    }
    return new Response(JSON.stringify({ ret: 0, message_id: 8801 }), { status: 200 })
  })

  const agentDir = join(home, 'claw-agent')
  const stickerDir = join(home, '.dsh', 'dsh-wechatbot', 'data', 'stickers')
  mkdirSync(stickerDir, { recursive: true })
  const stickerImg = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
  const lib = new StickerLibrary(join(stickerDir, 'catalog.json'))
  lib.synchronize({ items: [{ image: stickerImg }], complete: true })
  const stickerId = lib.load().items[0].id
  lib.edit(stickerId, { tags: ['点头'], description: '收到赞同' })

  const config = {
    agentDir,
    targets: [],
    maxMessageChars: 20,
    replyDelayMinSeconds: 0,
    replyDelayMaxSeconds: 0,
  }
  const harness = createHarness(config, { withSystemPrompt: true })

  try {
    const startQr = await harness.request('/ilink/login/start', {})
    assert.equal(startQr.status, 200)
    let qrState = startQr.data
    for (let i = 0; i < 30 && !qrState.connected; i += 1) {
      await sleep(15)
      qrState = (await harness.request('/ilink/login/status', { sessionKey: startQr.data.sessionKey })).data
    }
    assert.equal(qrState.connected, true)

    await harness.request('/settings', {
      targets: [{ name: '测试官方私聊', mode: 'clawbot', accountId: qrState.accountId, userId: qrState.userId }],
    })
    const status = (await harness.request('/status')).data
    assert.equal(status.connected, false)
    assert.equal(status.canStart, true)
    assert.equal(status.targets[0].mode, 'clawbot')
    assert.equal(status.targets[0].ready, true)

    const nextPrompt = harness.waitNextPrompt()
    assert.equal((await harness.request('/detector', { action: 'start' })).data.ok, true)
    const wake = await nextPrompt
    assert.equal(wake.content[1].type, 'image')
    assert.equal(wake.content[1].mediaType, 'image/png')
    assert.equal(wake.content[1].data, inboundPng.toString('base64'))

    await sleep(30)
    assert.ok(apiCalls.some((c) => c.url.includes('sendtyping') && c.body.status === 1))

    const readOut = await harness.callTool('wechat_read', {}, wake.sessionId)
    assert.equal(readOut.source, 'ilink')
    assert.match(readOut.messages[0].content, /帮我看看这张图/)

    const sent = await harness.callTool('wechat_send', {
      messages: ['这条超过二十个字符的回复必须被全局字数上限拦住', '短句秒回'],
    }, wake.sessionId)
    assert.equal(sent.queuedCount, 1)
    assert.equal(sent.sentCount, 0)
    assert.match(sent.results[0].error, /20 字/)
    for (let i = 0; i < 40 && !apiCalls.some((c) => c.url.includes('sendmessage')); i += 1) await sleep(5)
    const sendTextCall = apiCalls.find((c) => c.url.includes('sendmessage') && c.body.msg.item_list[0].type === 1)
    assert.equal(sendTextCall.body.msg.context_token, 'ctx-tok-1')
    assert.equal(sendTextCall.body.msg.item_list[0].text_item.text, '短句秒回')

    const stickerRes = await harness.callTool('wechat_stickers', { action: 'send', id: stickerId }, wake.sessionId)
    assert.equal(stickerRes.ok, true)
    const sendImgCall = apiCalls.find((c) => c.url.includes('sendmessage') && c.body.msg.item_list[0].type === 2)
    assert.equal(sendImgCall.body.msg.item_list[0].image_item.media.encrypt_query_param, 'dl-out-1')
    writeFileSync(join(stickerDir, 'example.png'), inboundPng)
    const previousImages = apiCalls.filter((c) => c.url.includes('sendmessage') && c.body.msg.item_list[0].type === 2).length
    assert.equal((await harness.callTool('wechat_send_image', { name: 'example.png' }, wake.sessionId)).ok, true)
    assert.equal(apiCalls.filter((c) => c.url.includes('sendmessage') && c.body.msg.item_list[0].type === 2).length, previousImages + 1)
    const pendingSend = await harness.callTool('wechat_send', { messages: ['模拟发送超时'] }, wake.sessionId)
    const deliveryId = pendingSend.results[0].deliveryId
    let tracked
    for (let i = 0; i < 20; i += 1) {
      tracked = (await harness.request('/status')).data.recentSends.find((row) => row.id === deliveryId)
      if (tracked?.status === 'unknown') break
      await sleep(5)
    }
    assert.equal(tracked.status, 'unknown')
    assert.equal(apiCalls.filter((c) => c.url.includes('sendmessage') && c.body.msg.item_list[0].text_item?.text === '模拟发送超时').length, 1)
    assert.equal((await harness.request('/status')).data.totals.unknown, 1)
    const stopsBeforeRename = apiCalls.filter((c) => c.url.includes('notifystop')).length
    assert.equal((await harness.request('/settings', { targets: [{
      name: '已改名的私聊', mode: 'clawbot', accountId: qrState.accountId, userId: qrState.userId,
    }] })).data.ok, true)
    assert.equal(apiCalls.filter((c) => c.url.includes('notifystop')).length, stopsBeforeRename)
    assert.equal(harness.toolVisible('wechat_send', wake.sessionId), true)
  } finally {
    await harness.request('/detector', { action: 'stop' })
    harness.disposeAll()
    assert.ok(apiCalls.some((c) => c.url.includes('notifystop')))
  }
})

test('admin dual-layer remote control, slash commands, bidirectional files, memory schedule, and empty-@ debounce', {
  timeout: 12_000,
}, async (t) => {
  const home = withTempHome(t, 'dsh-admin-')
  t.mock.property(process, 'platform', 'darwin')
  t.mock.method(MacOSWeChatClient.prototype, 'isRunning', async () => false)

  const fileKey = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
  const fileBuf = Buffer.from('console.log("hello remote")', 'utf8')
  const encFile = encryptAesEcb(fileBuf, fileKey)
  const storeDir = join(home, '.dsh', 'dsh-wechatbot')
  const { IlinkStore } = await import('../lib/ilink.js')
  const ilinkStore = new IlinkStore(storeDir)
  ilinkStore.saveAccount({ rawBotId: 'adm@im.bot', token: 'adm-tok', userId: 'boss@im.wechat' })

  const outSent = []
  let finishBackground
  const backgroundFinished = new Promise((resolve) => { finishBackground = resolve })
  let finishFirstReply
  const firstReplyFinished = new Promise((resolve) => { finishFirstReply = resolve })
  let finishSlowDelivery
  const slowDelivery = new Promise((resolve) => { finishSlowDelivery = resolve })
  const frames = []
  let receive
  const push = (...messages) => {
    frames.push(messages)
    receive?.()
  }
  const inbound = (messageId, text, fileName, peer = 'boss@im.wechat', imageCount = 0) => ({
    message_id: messageId, from_user_id: peer, message_type: 1, context_token: 'c-adm',
    item_list: [
      ...(fileName ? [{ type: 4, file_item: { file_name: fileName, media: { encrypt_query_param: 'f1', aes_key: fileKey.toString('base64') } } }] : []),
      ...Array.from({ length: imageCount }, () => ({ type: 2, image_item: { media: { encrypt_query_param: 'img', aes_key: fileKey.toString('base64') } } })),
      { type: 1, text_item: { text } },
    ],
  })
  async function waitForText(text) {
    for (let i = 0; i < 80; i += 1) {
      if (outSent.some((m) => m.item_list?.[0]?.text_item?.text?.includes(text))) return
      await sleep(10)
    }
    assert.fail('missing mocked WeChat reply: ' + text)
  }
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url)
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null
    if (u.includes('getupdates')) {
      while (!frames.length && !init.signal?.aborted) {
        await new Promise((resolve) => {
          receive = () => { init.signal?.removeEventListener('abort', receive); receive = null; resolve() }
          init.signal?.addEventListener('abort', receive, { once: true })
        })
      }
      return new Response(JSON.stringify({ ret: 0, msgs: frames.shift() || [] }), { status: 200 })
    }
    if (u.includes('encrypted_query_param=img')) {
      const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
      return new Response(encryptAesEcb(png, fileKey), { status: 200 })
    }
    if (u.includes('encrypted_query_param=f1')) return new Response(encFile, { status: 200 })
    if (u.includes('getuploadurl')) return new Response(JSON.stringify({ upload_full_url: 'https://novac2c.cdn.weixin.qq.com/c2c/up-file' }), { status: 200 })
    if (u.includes('up-file')) return new Response('', { status: 200, headers: { 'x-encrypted-param': 'dl-out-file' } })
    if (u.includes('sendmessage')) {
      outSent.push(body.msg)
      if (body.msg.item_list[0].text_item?.text === '旧回复正在发送') await slowDelivery
      return new Response(JSON.stringify({ ret: 0, message_id: '999' }), { status: 200 })
    }
    return new Response(JSON.stringify({ ret: 0 }), { status: 200 })
  })

  const agentDir = join(home, 'admin-agent')
  const projectWs = join(home, 'my-proj')
  mkdirSync(projectWs, { recursive: true })
  mkdirSync(agentDir)
  writeFileSync(join(agentDir, 'AGENT.md'), '共享职责文件')
  writeFileSync(join(agentDir, 'notes.md'), '不应出现在系统提示中的临时笔记')
  const config = {
    agentDir,
    targets: [
      { name: '主人遥控', mode: 'clawbot', accountId: 'adm-im-bot', userId: 'boss@im.wechat', role: 'admin', workspacePath: projectWs },
      { name: '另一位管理员', mode: 'clawbot', accountId: 'adm-im-bot', userId: 'other-owner@im.wechat', role: 'admin' },
    ],
    replyDelayMinSeconds: 0,
    replyDelayMaxSeconds: 0,
  }
  const nextWs = join(home, 'other-project')
  mkdirSync(nextWs)
  const createdReqs = []
  const commands = []
  const cancellations = []
  let rejectCancellation = true
  const harness = createHarness(config, {
    withSystemPrompt: true,
    extraWorkspaces: [{ id: 'project-a', path: projectWs, title: '项目 A' }, { id: 'project-b', path: nextWs, title: '项目 B' }],
    executeCommand: async (agent, line, attachments, signal) => {
      commands.push({ id: agent.id, line, attachments, signal })
      return { result: { kind: 'success', text: '宿主命令成功' } }
    },
    controllerOverrides: {
      onCreate(req) { createdReqs.push(req) },
      async state() { return { running: false, cursor: 0, queue: [] } },
      async wait({ sessionId }) {
        if (sessionId === 'session-1') await firstReplyFinished
        if (sessionId === 'session-2') await backgroundFinished
        return { reason: 'idle', state: { cursor: 6 } }
      },
      async cancel({ sessionId }) {
        if (rejectCancellation) throw new Error('宿主拒绝中止')
        cancellations.push(sessionId)
      },
      async events({ address }) {
        const prompt = harness.prompts.findLast((item) => item.sessionId === address.sessionId)
        if (!prompt) return { records: [] }
        const input = prompt.content[0].text
        const text = input === '回到先前会话' ? '旧回复正在发送'
          : input === '插队的下一条' ? '新回复已处理'
            : { 'session-2': '后台测试执行完毕', 'session-3': '**已完成**：检查了 `index.js`' }[address.sessionId] || ''
        const reason = address.sessionId === 'session-4'
          ? { kind: 'error', error: { message: '后台测试报告失败' } }
          : { kind: 'completed' }
        const assistant = (seq, text) => ({ type: 'assistant/message', seq, data: { message: { content: [{ type: 'text', text }] } } })
        return { records: [
          assistant(1, '旧轮次回复不能回传'),
          { type: 'user/message', seq: 2, data: { source: { rpcId: prompt.requestId } } },
          assistant(3, text),
          { type: 'turn/end', seq: 4, data: { reason } },
          { type: 'user/message', seq: 5, data: { source: { rpcId: 'desktop-user-request' } } },
          assistant(6, '桌面同时输入的回复不能回传'),
        ].reverse() }
      },
    },
  })
  harness.registry.list().find((ws) => ws.id === 'project-b').sessionIds.push('unrelated-local-dsh-session')

  try {
    const firstWake = harness.waitNextPrompt()
    push(inbound('101', '/status', 'not-authorized.txt', 'intruder@im.wechat'),
      inbound('102', '请调用工具帮我写到备忘并发个回执', 'report.txt', 'boss@im.wechat', 3))
    await harness.request('/detector', { action: 'start' })
    const p1 = await firstWake
    assert.equal(p1.sessionId, 'session-1')
    assert.equal(createdReqs[0].agentPreset, 'wechatbot')
    assert.equal(p1.content.filter((part) => part.type === 'image').length, 3)
    assert.ok(existsSync(join(projectWs, '.wechatbot-inbox', 'image-102-3.png')))
    assert.match(p1.content[0].text, /report\.txt/)
    assert.match(p1.content[0].text, /请调用工具/)
    assert.doesNotMatch(p1.content[0].text, /疑似注入/)
    assert.equal(readFileSync(join(projectWs, '.wechatbot-inbox', 'report.txt'), 'utf8'), 'console.log("hello remote")')

    assert.equal(harness.toolVisible('wechat_send_file', 'session-1'), true)
    assert.equal(harness.toolVisible('wechat_schedule', 'session-1'), true)
    assert.equal(harness.toolVisible('wechat_notify_admin', 'external-dsh-session'), true)

    assert.equal((await harness.callTool('wechat_memory', { action: 'note', text: '以后早上问好' }, 'session-1')).ok, true)
    assert.equal((await harness.callTool('wechat_schedule', { action: 'add', label: '早安问候', kind: 'daily', time: '09:00' }, 'session-1')).ok, true)
    const outFile = join(projectWs, 'summary.txt')
    writeFileSync(outFile, 'done', 'utf8')
    assert.equal((await harness.callTool('wechat_send_file', { path: 'summary.txt' }, 'session-1')).ok, true)
    const [owner] = configuredTargets(config)
    assert.equal((await harness.callTool('wechat_notify_admin', { text: '后台编译完成', targetId: owner.id }, 'external-dsh-session')).ok, true)

    const assemble = harness.listeners.get('system-prompt/assemble')
    const sys = await assemble(null, { agent: { id: 'session-1' } }, async () => ({ sections: [] }))
    assert.match(sys.sections[0].text, /共享职责文件/)
    assert.match(sys.sections[0].text, /管理员一对一私聊/)
    assert.match(sys.sections[0].text, /PERSONA\.md/)
    assert.match(sys.sections[0].text, /MEMORY\.md[\s\S]*以后早上问好/)
    assert.doesNotMatch(p1.content[0].text, /MEMORY\.md/)
    assert.doesNotMatch(sys.sections[0].text, /不应出现在系统提示中的临时笔记/)
    const gate = harness.listeners.get('tools/pre-execute')
    assert.equal((await gate({ agent: { id: 'session-1' }, name: 'write_file' }, async () => ({ kind: 'allow' }))).kind, 'deny')

    const backgroundWake = harness.waitNextPrompt()
    const task = await harness.callTool('wechat_task', { action: 'dispatch', title: '后台测试', instructions: '执行指定测试' }, 'session-1')
    assert.equal(task.ok, true, task.error)
    const queued = await harness.callTool('wechat_task', { action: 'dispatch', title: '第二项后台工作', instructions: '执行第二批测试' }, 'session-1')
    assert.equal(queued.ok, true, queued.error)
    finishFirstReply()
    const background = await backgroundWake
    assert.equal(background.sessionId, 'session-2')
    assert.equal(createdReqs[1].workspaceId, 'project-a')
    assert.equal(background.content.filter((part) => part.type === 'image').length, 3)
    assert.equal(createdReqs.length, 2)
    const outputDir = join(projectWs, '.wechatbot-tasks', 'active', task.id)
    writeFileSync(join(outputDir, 'report.md'), '# 回归结果')
    const readTask = await harness.callTool('wechat_task', { action: 'artifact', id: task.id, name: 'report.md' }, 'session-1')
    assert.equal(readTask.content, '# 回归结果')
    assert.ok(!outSent.some((message) => message.item_list[0].text_item?.text?.includes('后台测试执行完毕')))

    await sleep(10)
    push(inbound('103', '/compact'))
    await waitForText('宿主命令成功')
    const status = await harness.callTool('wechat_task', { action: 'status', id: task.id }, 'session-1')
    assert.equal(status.task.artifacts[0].name, 'report.md')
    assert.equal(harness.prompts.length, 2)
    assert.deepEqual(commands.map(({ id, line }) => [id, line]), [['session-1', '/compact']])
    assert.equal(commands[0].signal.aborted, false)

    const devWake = harness.waitNextPrompt()
    push(inbound('104', '/dev on'), inbound('105', '/ws 项目 B'), inbound('106', '直接帮我跑一下单测', 'next.txt'))
    const p2 = await devWake
    assert.equal(p2.sessionId, 'session-3')
    assert.match(p2.content[0].text, /直接帮我跑一下单测/)
    assert.equal(createdReqs[0].workspaceId, 'project-a')
    assert.equal(createdReqs[2].workspaceId, 'project-b')
    assert.equal(createdReqs[2].agentPreset, 'standard')
    assert.deepEqual(harness.registry.archivedSessionIds, [])
    assert.ok(existsSync(join(nextWs, '.wechatbot-inbox', 'next.txt')))
    assert.ok(!existsSync(join(projectWs, '.wechatbot-inbox', 'next.txt')))
    assert.ok(!existsSync(join(projectWs, '.wechatbot-inbox', 'not-authorized.txt')))
    assert.equal((await harness.callTool('wechat_notify_admin', { text: '不该发送' }, 'session-1')).ok, false)
    assert.equal((await harness.callTool('wechat_memory', { action: 'read' }, 'session-3')).ok, false)
    assert.equal(harness.toolVisible('wechat_schedule', 'session-3'), false)
    assert.equal(harness.toolVisible('wechat_send_file', 'session-3'), true)
    assert.equal(harness.toolVisible('wechat_send', 'session-3'), false)
    const nativePrompt = { sections: [{ name: 'persona', text: 'raw-harness' }], contexts: [{ name: 'working-directory' }] }
    const devSys = await assemble(null, { agent: { id: 'session-3' } }, async () => nativePrompt)
    assert.equal(devSys, nativePrompt)
    assert.doesNotMatch(p2.content[0].text, /AGENT\.md|PERSONA\.md|MEMORY\.md/)

    await waitForText('已完成：检查了')
    push(inbound('107', '/model'), inbound('108', '/status'))
    await waitForText('当前会话：session-3')
    assert.deepEqual(commands.map(({ id, line }) => [id, line]), [['session-1', '/compact'], ['session-3', '/model']])
    const sessions = (await harness.request('/sessions')).data.sessions
    assert.deepEqual(sessions.map((row) => [row.sessionId, row.workspacePath, row.adminMode]), [
      ['session-1', projectWs, 'assistant'], ['session-2', projectWs, 'task'], ['session-3', nextWs, 'developer'],
    ])
    const sent = outSent.map((m) => m.item_list?.[0]?.text_item?.text || '')
    assert.equal(sent.filter((t) => t.includes('已完成：检查了')).length, 1)
    assert.ok(!sent.some((t) => t.includes('不能回传')))
    const ask = harness.listeners.get('approval/request')
    const pending = ask({ agent: { id: 'session-2' }, toolName: 'test-run', callId: 'call-1' }, async () => 'unavailable')
    await waitForText('[审批 ')
    const notice = outSent.find((message) => message.item_list[0].text_item?.text?.startsWith('[审批 '))
    const code = notice.item_list[0].text_item.text.match(/\[审批 ([a-f0-9]{8})\]/)[1]
    push(inbound('112', '批 ' + code, null, 'other-owner@im.wechat'))
    await waitForText('不属于当前管理员')
    const [, projectA, projectB] = harness.registry.list()
    projectA.sessionIds = projectA.sessionIds.filter((id) => id !== 'session-2')
    projectB.sessionIds.push('session-2')
    push(inbound('113', '批 ' + code))
    assert.equal(await pending, 'cancelled')
    projectA.sessionIds.push('session-2')
    projectB.sessionIds = projectB.sessionIds.filter((id) => id !== 'session-2')
    const approved = ask({ agent: { id: 'session-2' }, toolName: 'test-run', callId: 'call-2' }, async () => 'unavailable')
    for (let i = 0; i < 80 && outSent.filter((message) => message.item_list[0].text_item?.text?.startsWith('[审批 ')).length < 2; i += 1) await sleep(10)
    const nextNotice = outSent.findLast((message) => message.item_list[0].text_item?.text?.startsWith('[审批 '))
    const newCode = nextNotice.item_list[0].text_item.text.match(/\[审批 ([a-f0-9]{8})\]/)[1]
    assert.notEqual(newCode, code)
    push(inbound('119', '批 ' + newCode))
    assert.equal(await approved, 'allowed-once')
    await waitForText('已批准本次请求')
    finishBackground()
    await waitForText('后台测试执行完毕')
    await waitForText('后台测试报告失败')
    const result = outSent.find((message) => message.item_list[0].text_item?.text?.includes('后台测试执行完毕'))
    assert.equal(result.to_user_id, 'boss@im.wechat')

    push(inbound('109', '/stop'))
    await waitForText('指令未完成：宿主拒绝中止')
    rejectCancellation = false
    push(inbound('110', '/stop'))
    await waitForText('已请求中止当前会话')
    assert.deepEqual(cancellations, ['session-3'])

    const newWake = harness.waitNextPrompt()
    push(inbound('114', '/new'), inbound('115', '在新会话中继续'))
    const newPrompt = await newWake
    assert.equal(newPrompt.sessionId, 'session-5')
    push(inbound('116', '/session unrelated-local-dsh-session'))
    await waitForText('当前工作区没有这条可切换的开发会话')
    push(inbound('117', '/session session-3'))
    await waitForText('已切换开发会话')
    const resumed = harness.waitNextPrompt()
    push(inbound('118', '回到先前会话'))
    assert.equal((await resumed).sessionId, 'session-3')
    await waitForText('旧回复正在发送')
    const overtaking = harness.waitNextPrompt()
    push(inbound('120', '插队的下一条'))
    assert.equal((await overtaking).content[0].text, '插队的下一条')
    finishSlowDelivery()
    await waitForText('新回复已处理')
    assert.deepEqual(harness.registry.archivedSessionIds, [])
    push(inbound('121', '/dev off'))
    await waitForText('已切回')
    const inOtherProject = harness.waitNextPrompt()
    push(inbound('122', '之前的约定还记得吗'))
    const otherPrompt = await inOtherProject
    const otherSystem = await assemble(null, { agent: { id: otherPrompt.sessionId } }, async () => ({ sections: [] }))
    assert.match(otherSystem.sections[0].text, /以后早上问好/)
    assert.ok(otherSystem.sections[0].text.includes(nextWs))
    assert.ok(outSent.some((m) => m.item_list?.[0]?.text_item?.text?.includes('已切换至【开发者直连')))
    assert.ok(outSent.some((m) => m.item_list?.[0]?.file_item?.file_name === 'summary.txt'))
    assert.ok(outSent.some((m) => m.item_list?.[0]?.text_item?.text === '后台编译完成'))
    assert.ok(outSent.some((m) => m.item_list?.[0]?.text_item?.text?.includes('已完成：检查了')))
    assert.ok(!outSent.some((m) => m.to_user_id === 'intruder@im.wechat'))
  } finally {
    finishFirstReply()
    finishBackground()
    finishSlowDelivery()
    await harness.request('/detector', { action: 'stop' })
    harness.disposeAll()
  }
})

test('private priority messages overtake queued normal bubbles without changing their order', async () => {
  const { IlinkBridge } = await import('../lib/ilink.js')
  const bridge = new IlinkBridge({ store: {} })
  const events = []
  let release
  const first = new Promise((resolve) => { release = resolve })
  const enqueue = (text, priority = false) => bridge.enqueueSend('account', 'peer', priority, async () => {
    events.push(text)
    if (text === '正文 1') await first
  })
  const sent = [enqueue('正文 1'), enqueue('正文 2'), enqueue('正文 3'), enqueue('新一轮回复', 'reply'), enqueue('审批', true)]
  assert.deepEqual(events, ['正文 1'])
  release()
  await Promise.all(sent)
  assert.deepEqual(events, ['正文 1', '审批', '新一轮回复', '正文 2', '正文 3'])
})

test('task history finds the original request across pages and skips internal user context', async () => {
  const blocks = (text) => [{ type: 'text', text }]
  const journal = [
    { seq: 4, type: 'user/message', data: { source: { kind: 'user', rpcId: 'request' } } },
    { seq: 5, type: 'user/message', data: { source: { kind: 'runtime-context' } } },
    { seq: 6, type: 'tool/result', data: { message: { content: blocks('report written') } } },
    { seq: 7, type: 'assistant/message', data: { message: { content: blocks('完成报告') } } },
    { seq: 8, type: 'turn/end', data: { reason: { kind: 'completed' } } },
    { seq: 9, type: 'user/message', data: { source: { kind: 'user', rpcId: 'different' } } },
    { seq: 10, type: 'assistant/message', data: { message: { content: blocks('邻近的另一轮') } } },
  ]
  const controller = {
    events({ beforeSeq, throughSeq = 10 }) {
      const events = journal.filter(({ seq }) => seq <= throughSeq && seq < (beforeSeq ?? Infinity))
      return { records: events.slice(-3).map((event) => ({ event })), cursor: throughSeq, hasMore: events.length > 3 }
    },
  }
  const trigger = new SessionTrigger({ ctx: { get: () => controller }, workspacePath: '/mock' })
  const result = await trigger.inspectReply('session-test', { requestId: 'request', afterSeq: 3 })
  assert.equal(result.state, 'completed')
  assert.equal(result.result, '完成报告')
  assert.equal(result.logs[0].output, 'report written')
  journal.splice(3, 1)
  const silent = await trigger.inspectReply('session-test', { requestId: 'request', afterSeq: 3 })
  assert.equal(silent.state, 'unknown')
  assert.equal(silent.settled, true)
  assert.equal(silent.logs.length, 1)
  assert.equal((await trigger.inspectReply('session-test', { requestId: 'absent', afterSeq: 3 })).state, 'not_started')
})

test('only managed job outputs are archived and expired', async (t) => {
  const home = withTempHome(t)
  const artifacts = new TaskArtifacts(join(home, 'task-artifacts'))
  const state = { id: 'aabb1234', managedOutputs: true, finishedAt: 1_000 }
  const original = join(home, 'project.md')
  writeFileSync(original, '用户文件')
  const dir = artifacts.outputDir(state.id)
  writeFileSync(join(dir, 'output.md'), '报告')
  artifacts.maintain([state], state.finishedAt + 8 * 86_400_000)
  const [file] = artifacts.files(state.id)
  assert.match(file.path, /archive/)
  assert.equal(artifacts.preview(file), '报告')
  artifacts.maintain([state], state.finishedAt + 31 * 86_400_000)
  assert.deepEqual(artifacts.files(state.id), [])
  assert.equal(readFileSync(original, 'utf8'), '用户文件')
})

test('an administrator reminder retries after rejection but not after an unknown result', async (t) => {
  const home = withTempHome(t, 'dsh-schedule-')
  t.mock.method(MacOSWeChatClient.prototype, 'isRunning', async () => false)
  const root = join(home, '.dsh', 'dsh-wechatbot')
  const { IlinkStore } = await import('../lib/ilink.js')
  const store = new IlinkStore(root)
  store.saveAccount({ rawBotId: 'reminder@im.bot', token: 'test-token', userId: 'owner@im.wechat' })
  store.setContextToken('reminder-im-bot', 'owner@im.wechat', 'test-context')
  const config = {
    agentDir: join(home, 'agent'),
    targets: [{ name: '管理员', mode: 'clawbot', role: 'admin', accountId: 'reminder-im-bot', userId: 'owner@im.wechat' }],
    replyDelayMinSeconds: 0,
    replyDelayMaxSeconds: 0,
  }
  const [target] = configuredTargets(config)
  const schedules = new ScheduleStore(join(root, 'data'))
  const job = schedules.add({ targetId: target.id, accountId: target.accountId, label: '约定提醒', runAt: Date.now() - 1000 })
  assert.equal(schedules.remove(job.id, 'other-admin'), false)
  let submissions = 0
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    if (String(url).includes('getupdates')) {
      if (!init.signal?.aborted) await new Promise((resolve) => init.signal?.addEventListener('abort', resolve, { once: true }))
      return Response.json({ ret: 0, msgs: [] })
    }
    if (String(url).includes('sendmessage')) {
      const { msg } = JSON.parse(init.body)
      assert.equal(msg.to_user_id, 'owner@im.wechat')
      assert.equal(msg.item_list[0].text_item.text, '约定提醒')
      submissions += 1
      if (submissions === 3) throw new Error('mock timeout')
      return Response.json(submissions === 1 ? { ret: 0, errcode: -1 } : { ret: 0, message_id: '800' })
    }
    return Response.json({ ret: 0 })
  })
  const harness = createHarness(config)
  try {
    await harness.request('/detector', { action: 'start' })
    for (let i = 0; i < 40 && submissions < 1; i += 1) await sleep(10)
    assert.equal(submissions, 1)
    await harness.request('/detector', { action: 'stop' })
    assert.deepEqual(schedules.list().map((entry) => entry.id), [job.id])
    await harness.request('/detector', { action: 'start' })
    for (let i = 0; i < 40 && schedules.list().length; i += 1) await sleep(10)
    assert.equal(submissions, 2)
    assert.deepEqual(schedules.list(), [])

    await harness.request('/detector', { action: 'stop' })
    schedules.add({ targetId: target.id, accountId: target.accountId, label: '约定提醒', runAt: Date.now() - 1000 })
    await harness.request('/detector', { action: 'start' })
    for (let i = 0; i < 40 && schedules.list().length; i += 1) await sleep(10)
    assert.equal(submissions, 3)
    assert.equal((await harness.request('/status')).data.totals.unknown, 1)
    await harness.request('/detector', { action: 'stop' })
    await harness.request('/detector', { action: 'start' })
    assert.equal(submissions, 3)
    assert.deepEqual(harness.prompts, [])
  } finally {
    await harness.request('/detector', { action: 'stop' })
    harness.disposeAll()
  }
})

test('sticker calibration and sending use a moved, capture-protected window without taking screenshots', async () => {
  let win = { id: 21, title: '示例群', x: 100, y: 40, width: 600, height: 750, sharing: 0 }
  const calls = []
  const picker = new NativeStickerPicker({
    async prepareStickerHelper() {},
    async getChatWindow(options) { assert.equal(options.detachedOnly, true); return win },
    layoutOf() { return { detached: true } },
    async activateApp(target) { assert.equal(target, win) },
    async assertFrontChat(target) { assert.equal(target, win) },
    async runStickerHelper(command, ...args) {
      if (command === 'sticker-cursor') return { x: 135, y: 745 }
      assert.ok(['click', 'scroll'].includes(command))
      calls.push([command, args[5], args[6], ...(command === 'scroll' ? [args[8]] : [])])
      return { acted: true }
    },
  })
  const toolbar = await picker.cursorPoint({ countdown: 0 })
  assert.deepEqual(toolbar, { x: 35, y: 705, width: 600, height: 750 })
  const layout = { width: 600, height: 750, toolbar, favorites: { x: 140, y: 665 }, first: { x: 63, y: 279 } }
  const sticker = { id: 'first-page', position: { x: 151, y: 279 } }
  win = { ...win, x: 240, y: 65 }
  const posted = await picker.send(sticker, { layout, beforeSubmit: () => calls.push(['submit']) })
  assert.equal(posted.submitted, true)
  assert.deepEqual(calls, [['click', 450, 792], ['click', 275, 770], ['click', 380, 730], ['scroll', 303, 344, 4800],
    ['submit'], ['click', 391, 344]])
  win = { ...win, width: 650 }
  await assert.rejects(picker.send(sticker, { layout }), /窗口尺寸/)
  assert.equal(calls.length, 6)
})

test('automatic sticker collection scans only the first page and caches relative positions', async (t) => {
  const win = { id: 21, title: '示例群', x: 100, y: 40, width: 600, height: 750, sharing: 1 }
  const actions = []
  const picker = new NativeStickerPicker({
    async prepareStickerHelper() {},
    async getChatWindow() { return win },
    layoutOf() { return { detached: true } },
    async activateApp() {},
    async assertFrontChat() {},
  })
  const snapshot = t.mock.method(picker, 'snapshot', async () => ({ viaRegion: false }))
  t.mock.method(picker, 'act', async (_target, point, scroll) => { actions.push([point, scroll]) })
  t.mock.method(picker, 'helper', async (command) => {
    if (command === 'toolbar') return { found: true, x: 35, y: 705 }
    if (command === 'favorites') return { found: true, x: 136, y: 459 }
    assert.equal(command, 'grid')
    return { cells: [{ x: 59, y: 73, image: 'Zmlyc3Q=' }, { x: 147, y: 73, image: 'c2Vjb25k' }] }
  })
  const { items, layout } = await picker.collectFirstPage()
  assert.equal(snapshot.mock.callCount(), 3)
  assert.deepEqual(actions.filter(([, scroll]) => scroll).map(([, scroll]) => scroll), [4800])
  assert.deepEqual(items.map(({ slot, position }) => [slot, position]), [[1, { x: 62, y: 278 }], [2, { x: 150, y: 278 }]])
  assert.deepEqual(layout.toolbar, { x: 35, y: 705 })
})

test('desktop empty-@ 3.5s debounce merges follow-up content into a single wake turn', async (t) => {
  const home = withTempHome(t, 'dsh-debounce-')
  t.mock.property(process, 'platform', 'darwin')
  let detector
  t.mock.method(DetectorService.prototype, 'start', async function () { detector = this; this.baselineDone = true })
  t.mock.method(DetectorService.prototype, 'stop', async () => ({ running: false }))

  const harness = createHarness({
    agentDir: join(home, 'agent'),
    targets: [{ name: '水群', mode: 'group' }],
    mentionMergeSeconds: 0.25,
    captureProtected: true,
    dragCopyEnabled: false,
    attachScreenshot: false,
  })
  try {
    await harness.request('/detector', { action: 'start' })
    const wake = harness.waitNextPrompt()
    detector.enqueue([{ groupName: '水群', sender: '老王', content: '', isAtMe: true, needsOcr: true }], 'notification')
    await sleep(60)
    assert.equal(harness.prompts.length, 0)
    detector.enqueue([{ groupName: '水群', sender: '老王', content: '扎啤走起', isAtMe: false }], 'notification')
    // The plugin's debounce timer deliberately allows the host process to exit.
    // Keep the test host alive while it waits for that timer to deliver the turn.
    let deadline
    const p = await Promise.race([wake, new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error('Timed out waiting for the merged mention')), 3000)
    })]).finally(() => clearTimeout(deadline))
    assert.match(p.content[0].text, /通知未提供正文[\s\S]*扎啤走起/)
  } finally {
    await harness.request('/detector', { action: 'stop' })
    harness.disposeAll()
  }
})
