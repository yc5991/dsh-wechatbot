# WeChat bot for DSH

Connect a private chat through the official iLink login flow or configure a desktop chat through the plugin panel. For iLink, open the chat settings and scan the QR code with WeChat. For desktop automation, the plugin requires access to the WeChat window.

On Windows, run `npm run doctor` from the checkout. It checks the WeChat 4.x window, UI Automation access, installed OCR languages, and clipboard availability. It does not read messages, copy clipboard text, or send a message. Exit code 1 identifies an environment that needs attention.

Account tokens and queued messages are sensitive local data. Keep DSH's state directory private. The active model can receive message content when a conversation is processed.

[Setup guide](docs/SETUP.md) · [中文说明](README.md)
