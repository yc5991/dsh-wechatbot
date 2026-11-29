# 微信机器人 · 本地目录

DSH 加载插件源码后，将角色文件、工作文件和运行数据存到 `~/.dsh/dsh-wechatbot/`。源码随安装包分发。本地链接安装时，桌面 profile 的 `node_modules/dsh-wechatbot` 指向开发仓库。

```text
~/.dsh/dsh-wechatbot/
├── README.md
├── agent/
│   ├── AGENT.md                统一职责
│   ├── PERSONA.md              统一人设
│   └── MEMORY.md               人物印象和长期经验，最多 16 KiB
├── workspace/                  DSH 默认工作区 dsh-wechatbot
│   ├── .wechatbot-inbox/        管理员收到的图片和文件
│   └── .wechatbot-tasks/        后台任务的报告、下载和临时产物
├── ilink/                      微信账号绑定、同步状态和引用缓存
└── data/
    ├── memory/                 每个聊天一份记忆，最多 16 KiB
    ├── stickers/               收藏表情的目录、缩略图和标注
    ├── sessions/               聊天关联、会话选择、待处理的删除任务
    ├── tasks/                  后台任务状态、执行结果和工具记录
    ├── detector.json           检测状态
    ├── queue.json              待处理消息
    ├── quota.json              发送额度计数
    └── schedules.json          定时约定
```

数据和工作文件按需生成。聊天会话在 DSH 侧栏按工作区显示，原文由 DSH 管理。管理员用 `/ws` 选择其他项目时，私聊会话、后台任务和新增附件归到所选项目。`/session` 在当前管理员、工作区和模式内切换会话。

## 源码入口

| 路径 | 职责 |
| --- | --- |
| `index.js` | 配置、面板接口、消息编排、系统提示词、会话和任务调度 |
| `client.js`、`locale/` | 面板界面和组件文案 |
| `cordis.patch.yml` | DSH 加载配置和微信聊天预设 |
| `lib/detector.js`、`lib/notifier.js`、`lib/dedupe.js` | 检测、队列和去重 |
| `lib/wechat-client.js`、`lib/wechat-macos.js`、`lib/wechat-windows.js` | 桌面微信窗口读写和平台适配 |
| `lib/ilink.js` | 官方扫码绑定、私聊传输和引用解析 |
| `lib/trigger.js`、`lib/sessions.js`、`lib/memory.js` | DSH 会话、生命周期和记忆整理 |
| `lib/admin-tasks.js`、`lib/admin-approval.js`、`lib/task-artifacts.js` | 后台任务、审批和工作文件 |
| `lib/native-picker.js`、`lib/stickers.js` | 微信原生表情读取、标注和发送 |
| `agent/template/`、`docs/`、`test/` | 新装模板、文档与测试 |

DSH 的插件页使用语言包里的简介。`docs/PANEL.md` 阻止宿主回退到完整 README，面板样式隐藏宿主生成的空详情区。

## 工作流程

1. 桌面微信由系统通知或 OCR 巡检发现消息，拖选复制和 OCR 补足正文，视觉截图按配置在需要时附上。官方私聊由 iLink 接收文字、引用和附件。
2. 插件按目标聊天分流、去重和排队，应用回复规则后，创建或复用对应的 DSH 会话。
3. 普通微信会话由插件用 `AGENT.md`、`PERSONA.md`、按需选出的记忆和当前聊天信息组装系统提示词。记忆段上限为 1,200 字符。管理员跨工作区共用聊天记忆。`/dev` 使用 DSH 的普通预设和原生系统提示词。
4. 普通聊天经当前会话的微信工具回话。管理员助理可把执行工作派到后台会话。审批、完成和失败主动通知，进度按查询返回。`/dev` 进入当前项目的开发会话。
5. 单条和多条文字都用 `wechat_send`，每个气泡对应数组中的一项。普通聊天也可从 `data/stickers/` 发送图片。收藏表情用微信原生入口发送，自动标注复用聊天预设中的独立会话。
