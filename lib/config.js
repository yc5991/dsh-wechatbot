import Schema from '@deepseek-ai/schemastery'

/**
 * Config schema.
 *
 * Declared with schemastery so the plugin page renders an editable form: each
 * `.description()` becomes the help line under its field. This is the same
 * mechanism the plugin market uses for its own settings.
 */
export const Config = Schema.object({
  agentDir: Schema.string()
    .description('角色文件目录：AGENT.md / PERSONA.md / MEMORY.md 所在处。留空则用 ~/.dsh/dsh-wechatbot/agent')
    .default(''),
  expectedGroup: Schema.string()
    .description('目标聊天名（群名或私聊对象）。未配置时拒绝发送。用 wechat_groups 可以列出候选。')
    .default(''),
  targets: Schema.union([Schema.array(Schema.object({
    name: Schema.string().required(),
    displayName: Schema.string().default(''),
    chatId: Schema.string().default(''),
    mode: Schema.union(['group', 'private', 'clawbot']).default('group'),
    accountId: Schema.string().default(''),
    userId: Schema.string().default(''),
    role: Schema.union(['chat', 'admin']).default('chat'),
    workspacePath: Schema.string().default(''),
  })).max(10), Schema.const(null)]).default(null),
  autoStart: Schema.boolean().description('打开 DSH 时启动已就绪的微信通道。').default(false),
  groupMentionsEnabled: Schema.boolean().description('允许通过 macOS 桌面微信的成员候选列表发送群聊 @。').default(false),
  macCommandEnterToSend: Schema.boolean().description('在 macOS 桌面微信中使用 ⌘+Enter 发送。请与微信快捷键设置保持一致。').default(false),
  desktopRpaEnabled: Schema.union([Schema.boolean(), Schema.const(null)])
    .description('启用桌面微信桥接。未设置时沿用已配置的桌面聊天。')
    .default(null),
  adminPreset: Schema.string()
    .description('管理员派发后台任务时，新建 DSH 任务会话使用的 Agent 预设（默认 standard）。')
    .default('standard'),
  mentionMergeSeconds: Schema.number()
    .description('收到空 @ 通知后等待合并后续消息的秒数（防截屏与连发聚合，0 关闭）。')
    .min(0).max(15)
    .default(3.5),
  quietHours: Schema.object({
    enabled: Schema.boolean().description('开启免打扰时段').default(false),
    start: Schema.string().description('开始时间（HH:MM）').default('01:00'),
    end: Schema.string().description('结束时间（HH:MM）').default('08:00'),
    allowAt: Schema.boolean().description('免打扰期间仍响应被 @ 的消息').default(true),
  })
    .description('群聊/普通私聊免打扰作息时段（不影响管理员远程通道）。')
    .default({}),
  captureProtected: Schema.boolean()
    .description('防截屏模式：仅通过系统通知获取桌面微信消息，发送时使用独立窗口标题校验。')
    .default(false),
  dragCopyEnabled: Schema.boolean().default(true),
  ocrEnabled: Schema.boolean().default(true),
  dragPoints: Schema.object({
    x1: Schema.number().description('起点 x（屏幕坐标）').default(0),
    y1: Schema.number().description('起点 y（屏幕坐标）').default(0),
    x2: Schema.number().description('终点 x（屏幕坐标）').default(0),
    y2: Schema.number().description('终点 y（屏幕坐标）').default(0),
  })
    .description('手动指定拖选矩形（屏幕绝对坐标）。四项都非 0 时完全按它拖，不再自动找锚点。')
    .default({ x1: 0, y1: 0, x2: 0, y2: 0 }),
  attachScreenshot: Schema.boolean()
    .description('能定位到本轮消息时，截取从该消息开始的画面给模型。')
    .default(true),
  screenshotMaxWidth: Schema.number()
    .description('截图发给模型前的最大宽度（px），越小越省 token。')
    .min(320).max(1600)
    .default(1000),
  chatMode: Schema.union(['group', 'private'])
    .description("group = 群聊（只在被 @ 或按概率接话）；private = 私聊（每条都回）。")
    .default('group'),
  whitelistGroups: Schema.array(Schema.string())
    .description('额外的可接受群名，为将来多群或私聊预留。')
    .default([]),
  atKeywords: Schema.array(Schema.string())
    .description('召唤关键词：命中即进入回复队列。')
    .default(['@豆包', '豆包']),
  jargonKeywords: Schema.array(Schema.string())
    .description('黑话词库：命中且带疑问时主动科普。')
    .default([]),

  trigger: Schema.object({
    onNotification: Schema.boolean()
      .description('系统通知一到就唤醒检测。')
      .default(true),
  }).default({}),
  scan: Schema.object({
    enabled: Schema.boolean()
      .description('定时巡检：通知可能被系统丢掉的兜底方案。')
      .default(true),
    intervalMinutes: Schema.number()
      .description('巡检间隔（分钟）。越短越不容易漏消息，但更耗资源。')
      .min(1).max(120)
      .default(5),
  }).default({}),

  reuseWindowMinutes: Schema.number()
    .description('静默不超过这个时间的消息归入同一会话，共享上下文。')
    .min(1).max(60)
    .default(3),
  archiveAfterMinutes: Schema.number()
    .description('静默超过这个时间就归纳最近话题并归档会话。')
    .min(1).max(120)
    .default(5),
  maxTurnsPerSession: Schema.number()
    .description('单个会话最多持续的对话轮次，达到后自动写入记忆并归档重开（0 表示不限，默认 30）。')
    .min(0).max(500)
    .default(30),
  antiDetection: Schema.object({
    enabled: Schema.boolean()
      .description('防检测总开关：模拟真人打字、曲线鼠标轨迹、高斯随机靶点与字数关联停顿。')
      .default(true),
    phraseTyping: Schema.boolean()
      .description('模拟词组打字：短句按 1~4 字词组节奏敲入，避免 100% 剪贴板粘贴特征。')
      .default(true),
    curvedMouse: Schema.boolean()
      .description('曲线轨迹与随机靶点：使用贝塞尔加减速曲线移动鼠标，连发气泡不重复点击输入框。')
      .default(true),
    naturalCadence: Schema.boolean()
      .description('字数关联停顿：按字数与对数正态分布计算构思及连发间隔。')
      .default(true),
    minimalTouch: Schema.boolean()
      .description('最小化窗口触碰：通知已有完整正文时不唤醒微信窗口，已在前台时不重复置顶。')
      .default(true),
  }).default({}),
  maxPromptChars: Schema.number()
    .description('注入上限：人设、职责、记忆、消息加起来。超了按优先级丢弃。')
    .min(2000).max(100000)
    .default(100000),

  agentPreset: Schema.string()
    .description('机器人会话使用的 Agent 预设。留空用 wechatbot；想让它更专注可以自建预设再填这里。')
    .default('wechatbot'),
  workspaceTitle: Schema.string()
    .description('机器人工作区在侧边栏显示的名字。会话都归在这个工作区下面。')
    .default('dsh-wechatbot'),

  dailyProactiveLimit: Schema.number()
    .description('所有目标共用的每日发送上限，0 表示不限。')
    .min(0).max(10000)
    .default(1000),
  proactiveReplyProbability: Schema.number()
    .description('没人 @ 也没命中关键词时，按这个概率主动插话。')
    .min(0).max(1)
    .default(0.12),
  replyCooldownSeconds: Schema.number()
    .description('刚发完言后，非 @ 消息多少秒内不再主动接话。避免刷屏。')
    .min(0).max(600)
    .default(90),
  maxMessageChars: Schema.number()
    .description('单条最大字数，超过直接拒绝发送。')
    .min(20).max(2000)
    .default(120),
  maxMessagesPerCall: Schema.number()
    .description('连发气泡上限，真人一般 2~5 条。')
    .min(1).max(20)
    .default(9),
  maxEmojiPerMessage: Schema.number()
    .description('单条最多几个微信表情。默认 1：表情多了会显得很唐。')
    .min(0).max(5)
    .default(1),
  replyDelayMinSeconds: Schema.number()
    .description('发送前最短随机延迟（秒）。')
    .min(0).max(10)
    .default(0.8),
  replyDelayMaxSeconds: Schema.number()
    .description('发送前最长随机延迟（秒）。')
    .min(0).max(30)
    .default(2.4),
})
