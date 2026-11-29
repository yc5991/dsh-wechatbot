# agent/

插件本体只带 **模板** 和 **示例**，不带任何真实人设。

| 目录 | 内容 |
|---|---|
| `template/` | 通用骨架，首次安装时用于创建角色文件 |
| `examples/` | 现成人设，可整份复制或参考 |

运行时真正生效的文档在：

```
~/.dsh/dsh-wechatbot/agent/
├── PERSONA.md        它是谁
├── AGENT.md          它该做什么
└── MEMORY.md         精炼的人物印象和长期经验
```

插件把职责、人设、当前范围的记忆和会话信息合成系统提示词。默认 DSH 工作区是 `~/.dsh/dsh-wechatbot/workspace/`。

## 用自己的角色

```bash
cp agent/examples/dafeiyu/*.md ~/.dsh/dsh-wechatbot/agent/
```

或者直接编辑 `~/.dsh/dsh-wechatbot/agent/PERSONA.md`。
