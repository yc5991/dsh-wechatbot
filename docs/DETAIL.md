# WeChat Bot

Zero-injection WeChat bot bridge for **macOS** and **Windows (WeChat 4.x)**, driven by ordinary DSH sessions with durable transcripts and memory.

Everything runs through OS-level window APIs, UI Automation, system notification stores, Vision / WinRT OCR, and clipboard automation — nothing is injected into the WeChat client. When WeChat enables window capture protection, **Capture-protected mode** keeps reading and sending working without pixels.

## Requirements

- **macOS**:
  - WeChat for Mac signed in.
  - Grant **Accessibility** and **Screen Recording** to `DeepSeek Harness` in System Settings → Privacy & Security.
  - Optional Xcode Command Line Tools (`swiftc`) to precompile Swift helpers.
- **Windows**:
  - WeChat 4.x (`Weixin.exe`) signed in.
  - Built-in `.NET Framework 4.x` (`csc.exe`) and PowerShell (pre-installed on Windows 10/11).
  - Enable system notifications in WeChat settings if you want instant toast triggers alongside scheduled scans.
- Open each target chat in its own **detached WeChat window**. Overview marks a target ready once its detached window is positioned on the left half of the main display.

## Tools

| Tool | Purpose |
|---|---|
| `wechat_read` | Read current-session messages. With capture-protected mode enabled, desktop chat content comes from system notifications. |
| `wechat_send` | Send bubbles in order. In enabled macOS desktop groups, each bubble can also name members to select from WeChat's mention picker. |
| `wechat_stickers` | Search labeled native WeChat favorites or click-send one by ID |
| `wechat_send_image` | Send an image from the bot's local `data/stickers/` directory |

## Vision, stickers, and capture-protected mode

- **Capture-protected mode**: Enable it under Bot settings → Advanced → Desktop WeChat bridge. Desktop messages come only from system notifications. Sending uses the detached window title for target verification.
- **Per-turn vision**: When `attachScreenshot` is enabled and capture-protected mode is off, turns include a downscaled capture starting from the first matched message of the batch.
- **Native favorites**: Collect the first page in **Bot settings → Stickers** to save thumbnails and window-relative positions. Use **Auto-label** to label new stickers in a separate DSH session. Sending clicks the cached position without capturing the screen. Refresh after reordering favorites or resizing the chat window.

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `targets` | `[]` | Up to 10 chat targets, each configured as `group` or `private` |
| `captureProtected` | `false` | Bypass all screenshots, OCR, and composer image checks |
| `atKeywords` | `["@豆包","豆包"]` | Mention tokens that wake the bot in group chats |
| `agentPreset` | `wechatbot` | Minimal-privilege preset for bot sessions (no file, shell, or subagent tools) |
| `trigger.onNotification` | `true` | Watch OS notification database for incoming messages |
| `dragCopyEnabled` | `true` | Allow group transcript drag-selection and clipboard copy |
| `ocrEnabled` / `scan.intervalMinutes` | `true` / `5` | Allow OCR reads and periodic background scans |
| `reuseWindowMinutes` | `3` | Quiet window within which new messages join the active session |
| `archiveAfterMinutes` | `5` | Silence threshold before saving recent chat topics and archiving |
| `dailyProactiveLimit` | `1000` | Daily send cap shared across all chats (`0` = unlimited) |
| `replyDelayMinSeconds` / `replyDelayMaxSeconds` | `0.8` / `2.4` | Random composing pause before sending |

## Prompt composition & safety

- **System prompt**: DSH receives the current `AGENT.md`, shared `PERSONA.md`, selected memory from the main memory and current chat file, and the chat name, workspace and session mode. The selected memory section is at most 1,200 characters.
- **Conversation turns**: incoming messages and attachments are delivered separately. Memory and task access follow the current chat and workspace scope.
- **Foreground & path guards**: every desktop send uses the guarded target window. `wechat_send_image` restricts files to `data/stickers/`.
