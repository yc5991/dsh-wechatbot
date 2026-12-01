/** DSH plugin detail page. Keep the client loadable without a build step. */
window.__ModuleLoader__.load({
  id: 'dsh-wechatbot',
  factory(require) {
    const React = require('react')
    const { Switch } = require('@deepseek-ai/dsh-client-ui-primitives')
    const { createElement: h, useEffect, useRef, useState } = React
    const zh = navigator.language.toLowerCase().startsWith('zh')
    const t = (chinese, english) => zh ? chinese : english
    const P = 'dshwb-'
    const api = '/dsh-wechatbot/api'

    async function request(path, { body, signal } = {}) {
      const response = await fetch(api + path, {
        signal,
        cache: 'no-store',
        ...(body === undefined ? {} : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      })
      const type = response.headers.get('content-type') || ''
      if (response.ok && type.startsWith('image/')) return response.blob()
      const data = type.includes('application/json') ? await response.json() : null
      if (response.ok && data && data.ok !== false) return data
      if (response.status === 404 && !data?.error) {
        throw new Error(t('插件接口未加载，请确认插件已启用。', 'The panel API is unavailable. Check that the plugin is enabled.'))
      }
      throw new Error(data?.error || t('请求失败（' + response.status + '）', 'Request failed (' + response.status + ')'))
    }

    const css = `
      /* DSH renders a bordered section even for the empty bundle detail document. */
      [data-detail-document]:has(+ [data-plugin-config] [data-dsh-wechatbot]) { display: none; }
      [data-dsh-wechatbot] {
        --wb-fg: var(--dsw-alias-label-primary, #24272d);
        --wb-muted: var(--dsw-alias-label-secondary, #646b78);
        --wb-border: var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, #dce0e7));
        --wb-surface: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, #fff));
        --wb-bg: var(--dsw-alias-bg-base, #f6f7fa);
        --wb-brand: var(--dsw-alias-brand-primary, #3158ce);
        --wb-control: var(--dsw-alias-bg-layer-1, #fff);
        --wb-hover: var(--dsw-alias-interactive-bg-hover, #f6f7fa);
        --wb-danger: var(--dsw-alias-state-error-primary, #b43038);
        color: var(--wb-fg);
        font-size: 14px;
        line-height: 1.55;
        width: 100%;
        max-width: 1120px;
        margin: 0 auto;
        padding: 2px 0 12px;
        container-type: inline-size;
      }
      [data-dsh-wechatbot] * { box-sizing: border-box; }
      [data-dsh-wechatbot] h2, [data-dsh-wechatbot] h3, [data-dsh-wechatbot] p, [data-dsh-wechatbot] dl { margin: 0; }
      [data-dsh-wechatbot] h2 { font-size: 22px; line-height: 1.3; font-weight: 650; }
      [data-dsh-wechatbot] h3 { font-size: 15px; font-weight: 650; }
      .dshwb-muted { color: var(--wb-muted); font-size: 13px; overflow-wrap: anywhere; }
      .dshwb-head, .dshwb-toolbar, .dshwb-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .dshwb-head, .dshwb-toolbar { justify-content: space-between; }
      .dshwb-head { gap: 16px; margin-bottom: 16px; }
      .dshwb-heading { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; }
      .dshwb-status { border: 1px solid var(--wb-border); border-radius: 999px; font-size: 12px; padding: 2px 9px; }
      .dshwb-status::before { content: ""; width: 6px; height: 6px; margin-right: 6px; border-radius: 50%; display: inline-block; vertical-align: 2px; background: var(--wb-muted); }
      .dshwb-status[data-running="true"]::before, .dshwb-status[data-connection="true"]::before, .dshwb-status[data-ready="true"]::before { background: #258450; }
      .dshwb-status[data-connection="false"]::before { background: var(--wb-danger); }
      .dshwb-status[data-connection="true"] { color: var(--dsw-alias-state-success-primary, #237447); }
      .dshwb-status[data-connection="false"] { color: var(--wb-danger); }
      .dshwb-nav { display: flex; flex-wrap: wrap; gap: 18px; border-bottom: 1px solid var(--wb-border); margin-bottom: 16px; }
      .dshwb-nav button { appearance: none; border: 0; border-bottom: 2px solid transparent; border-radius: 4px 4px 0 0; padding: 8px 2px; background: transparent; color: var(--wb-muted); font: inherit; cursor: pointer; }
      .dshwb-nav button[aria-pressed="true"] { color: var(--wb-fg); border-bottom-color: var(--wb-brand); font-weight: 650; }
      .dshwb-btn { min-height: 34px; padding: 5px 12px; color: var(--wb-fg); border: 1px solid var(--wb-border); border-radius: 8px; background: var(--wb-control); font: inherit; font-size: 13px; cursor: pointer; }
      .dshwb-btn:hover:not(:disabled) { background: var(--wb-hover); }
      .dshwb-btn[data-tone="primary"] { background: var(--dsw-alias-button-primary-fill, var(--wb-brand)); border-color: transparent; color: var(--dsw-alias-label-primary-foreground, #fff); }
      .dshwb-btn[data-tone="primary"]:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--wb-brand)); }
      .dshwb-btn[data-tone="danger"] { color: var(--wb-danger); }
      .dshwb-btn:disabled { opacity: .55; cursor: default; }
      [data-dsh-wechatbot] :focus-visible { outline: 2px solid var(--wb-brand); outline-offset: 2px; }
      .dshwb-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: stretch; }
      .dshwb-chat-config { grid-column: 1 / -1; }
      .dshwb-overview-card { display: flex; flex-direction: column; gap: 12px; height: 354px; }
      .dshwb-overview-card > .dshwb-toolbar, .dshwb-chat-config > .dshwb-toolbar { margin-bottom: 0 !important; }
      .dshwb-overview-title { min-height: 28px; display: flex; align-items: center; }
      .dshwb-recent-sends { display: flex; flex: 1; flex-direction: column; gap: 8px; min-height: 0; border-top: 1px solid var(--wb-border); padding-top: 12px; }
      .dshwb-recent-scroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior-y: contain; scrollbar-gutter: stable; padding-right: 4px; }
      .dshwb-recent-scroll > :first-child { border-top: 0; padding-top: 0; }
      .dshwb-recent-scroll > .dshwb-send-item + .dshwb-send-item { margin-top: 10px; }
      .dshwb-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .dshwb-activity-metrics { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .dshwb-metrics > div { padding: 8px; border-radius: 8px; background: var(--wb-bg); }
      .dshwb-metrics dt { color: var(--wb-muted); font-size: 12px; }
      .dshwb-metrics dd { margin: 0; font-size: 20px; font-weight: 650; }
      .dshwb-send-item, .dshwb-setting-block { border-top: 1px solid var(--wb-border); padding-top: 10px; overflow-wrap: anywhere; }
      .dshwb-send-item img { width: 54px; border-radius: 6px; }
      .dshwb-send-item time { color: var(--wb-muted); font-size: 12px; }
      .dshwb-card .dshwb-send-item .dshwb-toolbar { margin-bottom: 3px; }
      .dshwb-card h4 { margin: 0; font-size: 13px; }
      .dshwb-setting-block, .dshwb-target-name { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
      .dshwb-setting-block { align-items: flex-start; flex-direction: column; }
      .dshwb-candidate-list { max-height: 190px; overflow: auto; }
      .dshwb-settings-layout { display: grid; align-items: start; grid-template-columns: minmax(120px, 155px) minmax(0, 1fr); gap: 18px; }
      .dshwb-settings-nav { display: grid; gap: 4px; }
      .dshwb-settings-nav button { border-color: transparent; background: transparent; text-align: left; }
      .dshwb-settings-nav button[aria-pressed="true"] { border-color: transparent; background: var(--wb-hover); font-weight: 650; }
      .dshwb-settings-content { min-width: 0; display: grid; gap: 10px; }
      .dshwb-setting-list { display: grid; gap: 4px; min-width: 0; }
      .dshwb-setting-item { border-radius: 10px; }
      .dshwb-setting-item[data-expanded="true"] { background: var(--wb-hover); }
      .dshwb-setting-row { display: flex; align-items: center; gap: 10px; padding-right: 10px; }
      .dshwb-setting-open { display: flex; align-items: center; gap: 12px; flex: 1; min-width: 0;
        padding: 6px 8px; text-align: left; font: inherit; color: inherit; background: transparent; border: 0; border-radius: 10px; cursor: pointer; }
      .dshwb-setting-row:hover { background: var(--wb-hover); border-radius: 10px; }
      .dshwb-setting-icon { display: grid; place-items: center; flex: none; width: 38px; height: 38px; border-radius: 10px;
        border: 1px solid var(--wb-border); background: var(--wb-surface); color: var(--dsw-alias-state-business-primary, var(--wb-brand)); }
      .dshwb-setting-title { display: block; font-weight: 625; }
      .dshwb-setting-chevron { width: 7px; height: 7px; margin-inline: auto 3px; flex: none; color: var(--wb-muted);
        border-right: 1.5px solid; border-bottom: 1.5px solid; transform: rotate(-45deg); }
      .dshwb-setting-open[aria-expanded="true"] .dshwb-setting-chevron { transform: rotate(45deg); }
      .dshwb-setting-detail { padding: 5px 14px 14px 58px; }
      .dshwb-setting-detail > .dshwb-setting-list { margin-top: 9px; }
      .dshwb-setting-detail > .dshwb-fields:first-child { margin-top: 4px; }
      .dshwb-settings .dshwb-save { justify-content: flex-end; min-height: 46px; }
      .dshwb-settings .dshwb-save > p { margin-right: auto; }
      .dshwb-btn[aria-pressed="true"] { border-color: var(--wb-brand); }
      .dshwb-sticker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(205px, 100%), 1fr)); gap: 12px; }
      .dshwb-sticker-cell { min-width: 0; padding: 10px; border: 1px solid var(--wb-border); border-radius: 8px; }
      .dshwb-sticker-cell img { display: block; max-width: 100%; width: 80px; border-radius: 6px; margin-bottom: 6px; }
      .dshwb-sticker-cell input, .dshwb-sticker-cell textarea, .dshwb-target-candidates input:not([type="checkbox"]) { max-width: 100%; }
      .dshwb-stack { display: grid; gap: 14px; min-width: 0; }
      .dshwb-card { background: var(--wb-surface); border: 1px solid var(--wb-border); border-radius: 12px; padding: 16px; min-width: 0; }
      .dshwb-card h3 + p { margin-top: 4px; }
      .dshwb-card .dshwb-toolbar { margin-bottom: 12px; }
      .dshwb-frame { position: relative; display: grid; flex: 1; place-items: center; border: 1px solid var(--wb-border); border-radius: 8px; min-height: 0; background: var(--wb-bg); overflow: hidden; }
      .dshwb-frame > p { padding: 12px; text-align: center; }
      .dshwb-frame img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: contain; }
      .dshwb-banner { padding: 9px 12px; margin-bottom: 12px; border: 1px solid var(--wb-border); border-radius: 8px; }
      .dshwb-error { color: var(--wb-danger); overflow-wrap: anywhere; }
      .dshwb-list { display: grid; gap: 0; }
      .dshwb-list-row { padding: 9px 0; border-bottom: 1px solid var(--wb-border); display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; overflow-wrap: anywhere; }
      .dshwb-list-row:last-child { border-bottom: 0; }
      .dshwb-target-row { display: grid; grid-template-columns: minmax(0, 1fr) max-content max-content; column-gap: 16px; }
      .dshwb-target-name { min-width: 0; }
      .dshwb-target-name > button { min-width: 0; max-width: 100%; text-align: left; overflow-wrap: anywhere; }
      .dshwb-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 14px 18px; margin-top: 13px; }
      .dshwb-field { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
      .dshwb-field-wide { grid-column: 1 / -1; }
      .dshwb-field label { font-weight: 575; }
      [data-dsh-wechatbot] :is(input:not([type="checkbox"], [type="file"]), textarea, select) {
        background: var(--wb-control); border: 1px solid var(--wb-border); border-radius: 8px;
        color: var(--wb-fg); padding: 5px 10px; min-height: 34px; max-width: 100%; font: inherit; font-size: 13px;
      }
      .dshwb-field input:not([type="checkbox"], [type="file"]), .dshwb-field textarea, .dshwb-field select { width: 100%; }
      [data-dsh-wechatbot] textarea { resize: vertical; }
      .dshwb-document-preview { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 300px; overflow: auto; color: var(--wb-fg); background: var(--wb-bg); border: 1px solid var(--wb-border); border-radius: 8px; padding: 12px; margin: 8px 0 0; font-size: 13px; }
      .dshwb-document .dshwb-list-row { border: 0; padding: 0; }
      .dshwb-history-group { border: 1px solid var(--wb-border); border-radius: 10px; min-width: 0; }
      .dshwb-history-group > summary { padding: 10px 13px; cursor: pointer; overflow-wrap: anywhere; }
      .dshwb-history-group > summary > span { margin-inline-start: 8px; }
      .dshwb-history-group-content { padding: 0 13px 13px; }
      .dshwb-history-session + .dshwb-history-session { border-top: 1px solid var(--wb-border); }
      .dshwb-history-preview { max-height: 440px; overflow: auto; padding: 10px; background: var(--wb-bg); border-radius: 8px; }
      .dshwb-history-message p { white-space: pre-wrap; overflow-wrap: anywhere; }
      .dshwb-switch { display: flex; align-items: center; gap: 8px; min-height: 32px; }
      .dshwb-save { position: sticky; bottom: 0; z-index: 1; background: var(--wb-surface); border-top: 1px solid var(--wb-border); padding: 10px 0 2px; }
      @media (max-width: 720px) {
        .dshwb-grid, .dshwb-fields { grid-template-columns: minmax(0, 1fr); }
        .dshwb-settings .dshwb-delay { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @container (max-width: 680px) {
        .dshwb-grid, .dshwb-settings-layout { grid-template-columns: minmax(0, 1fr); }
        .dshwb-settings-nav { display: flex; flex-wrap: wrap; }
        .dshwb-target-row { grid-template-columns: minmax(0, 1fr) max-content; gap: 8px 12px; }
        .dshwb-target-row > .dshwb-actions:last-child { grid-column: 1 / -1; }
      }
      @container (max-width: 490px) {
        .dshwb-activity-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .dshwb-setting-detail { padding-left: 14px; }
        .dshwb-setting-detail > .dshwb-fields:not(.dshwb-delay) { grid-template-columns: minmax(0, 1fr); }
      }
    `

    const cls = (name) => P + name.split(' ').join(' ' + P)
    const title = (text) => h('h3', null, text)
    const hint = (text) => h('p', { className: cls('muted') }, text)
    const connectionLabel = (state) => ({
      receiving: t('接收中', 'Receiving'), connecting: t('连接中', 'Connecting'),
      reconnecting: t('重连中', 'Reconnecting'), rebind: t('需重新扫码', 'Rescan required'),
      stopped: t('已停止', 'Stopped'), unbound: t('待扫码绑定', 'Awaiting setup'),
    })[state]
    const sendStatusLabel = (state) => ({
      queued: t('已排队', 'Queued'), submitting: t('发送中', 'Sending'),
      submitted: t('已提交', 'Submitted'), failed: t('失败', 'Failed'), unknown: t('结果未知', 'Unknown result'),
    })[state]
    const actions = (...children) => h('div', { className: cls('actions') }, ...children)
    const button = (text, onClick, opts = {}) => h('button', {
      key: opts.key, type: opts.type || 'button', className: cls('btn'), onClick, disabled: opts.disabled,
      'data-tone': opts.tone, 'aria-pressed': opts.pressed,
    }, text)

    function Preview({ connected, target, captureProtected, windowCaptureProtected, busy }) {
      const targetId = target?.id
      const isClawbot = target?.mode === 'clawbot'
      const captureBlocked = captureProtected || windowCaptureProtected
      const [shot, setShot] = useState(null)
      const [live, setLive] = useState(false)
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      const controller = useRef(null)
      const url = useRef(null)

      const capture = async () => {
        if (controller.current || document.hidden || connected !== true || captureBlocked || isClawbot) return false
        const active = new AbortController()
        controller.current = active
        setLoading(true)
        setError('')
        try {
          const image = await request('/screenshot', { body: { targetId }, signal: active.signal })
          if (active.signal.aborted) return false
          if (url.current) URL.revokeObjectURL(url.current)
          url.current = URL.createObjectURL(image)
          setShot(url.current)
          return true
        } catch (failure) {
          if (!active.signal.aborted) setError(failure.message)
          return false
        } finally {
          if (controller.current === active) {
            controller.current = null
            setLoading(false)
          }
        }
      }

      useEffect(() => {
        if (!captureBlocked) return
        setLive(false)
        setError('')
        controller.current?.abort()
        if (url.current) URL.revokeObjectURL(url.current)
        url.current = null
        setShot(null)
      }, [captureBlocked])

      useEffect(() => {
        const hide = () => {
          if (!document.hidden) return
          setLive(false)
          controller.current?.abort()
        }
        document.addEventListener('visibilitychange', hide)
        return () => {
          document.removeEventListener('visibilitychange', hide)
          controller.current?.abort()
          if (url.current) URL.revokeObjectURL(url.current)
        }
      }, [])

      useEffect(() => {
        if (!live || connected !== true || captureBlocked || isClawbot) return
        let active = true
        let timer
        const refresh = async () => {
          const ok = await capture()
          if (!active) return
          if (ok) timer = window.setTimeout(refresh, 5000)
          else setLive(false)
        }
        refresh()
        return () => {
          active = false
          window.clearTimeout(timer)
          controller.current?.abort()
        }
      }, [live, connected, captureBlocked, isClawbot])

      const connection = connected === null ? t('状态未知', 'Status unknown')
        : connected ? t('已连接', 'Connected') : t('未连接', 'Disconnected')
      return h('section', { className: cls('card overview-card') },
        h('div', { className: cls('toolbar') }, title(t('微信窗口预览', 'WeChat window preview')),
          h('span', { className: cls('status'), 'data-connection': String(connected) }, connection)),
        h('div', { className: cls('frame'), 'aria-busy': loading },
          error ? h('p', { className: cls('error'), role: 'alert' }, error)
            : isClawbot ? hint(t('官方私聊使用直连，无桌面预览。', 'Direct chats have no desktop preview.'))
            : captureProtected
              ? hint(t('防截屏模式已开启，窗口预览已暂停。', 'Preview is paused in capture-protected mode.'))
              : windowCaptureProtected ? hint(t('微信窗口受保护。可在「高级设置 → 桌面微信桥接」开启防截屏模式。', 'This window is protected. Enable capture-protected mode under Advanced → Desktop WeChat bridge.'))
                : shot ? h('img', { src: shot, alt: t('微信聊天窗口截图', 'WeChat chat window') })
                  : hint(loading ? t('正在截取…', 'Capturing…') : t('暂无预览', 'No preview'))),
        actions(
          button(t('截取一张', 'Capture once'), capture, { disabled: !connected || captureBlocked || isClawbot || live || loading || busy }),
          button(live ? t('暂停实时预览', 'Pause live preview') : t('开启实时预览', 'Start live preview'),
            () => setLive(!live), { disabled: !connected || captureBlocked || isClawbot || busy || (loading && !live), pressed: live, tone: 'primary' })))
    }

    const field = (key, label, type = 'text', options = {}) => ({ key, label, type, ...options })
    const setting = (id, label, description, options = {}) => ({ id, label, description, fields: [], ...options })
    const groups = [
      { id: 'sources', label: t('消息来源', 'Message sources'), desktopOnly: true, items: [
        setting('notifications', t('系统通知', 'System notifications'),
          t('用微信通知发现新消息。', 'Detect new messages from WeChat notifications.'), {
            toggle: 'trigger.onNotification',
            help: t('在微信中开启系统通知后，可读取通知携带的正文和 @ 提醒。', 'Enable system notifications in WeChat to read the text and mentions they contain.'),
          }),
        setting('drag-copy', t('拖拽复制', 'Drag to copy'),
          t('复制群聊窗口中可见的消息。', 'Copy visible messages from group chat windows.'), {
            toggle: 'dragCopyEnabled',
            captureDependent: true,
            help: t('需要手动定位时，填写屏幕起点和终点坐标。四项为 0 时自动定位。', 'Enter screen coordinates to set the selection manually. Use four zeros for automatic placement.'),
            fields: [['x1', '起点 X', 'Start X'], ['y1', '起点 Y', 'Start Y'], ['x2', '终点 X', 'End X'], ['y2', '终点 Y', 'End Y']]
              .map(([key, zhLabel, enLabel]) => field('dragPoints.' + key, t(zhLabel, enLabel), 'number')),
          }),
        setting('ocr', t('OCR 读屏', 'Screen OCR'),
          t('从聊天窗口提取文字，可定时巡检。', 'Read text from chat windows with optional scheduled scans.'), {
            toggle: 'ocrEnabled',
            captureDependent: true,
            fields: [
              field('scan.enabled', t('定时巡检', 'Scheduled scans'), 'boolean'),
              field('scan.intervalMinutes', t('巡检间隔（分钟）', 'Scan interval (minutes)'), 'number', { min: 1, max: 120, requires: 'scan.enabled' }),
            ],
          }),
        setting('vision', t('模型视觉识别', 'Model vision'),
          t('在回复轮附上聊天截图，供模型理解画面。', 'Attach a chat screenshot to the reply turn for the model.'), {
            toggle: 'attachScreenshot',
            captureDependent: true,
            fields: [field('screenshotMaxWidth', t('截图最大宽度（px）', 'Max screenshot width (px)'), 'number', { min: 320, max: 1600 })],
          }),
      ] },
      { id: 'reply', label: t('回复规则', 'Reply rules'), items: [
        setting('group-mentions', t('群聊 @ 成员', 'Mention group members'),
          t('允许在 macOS 桌面群聊中 @ 指定成员。', 'Allow mentions of selected members in macOS desktop groups.'), {
            toggle: 'groupMentionsEnabled', desktopOnly: true, platform: 'darwin',
            help: t('输入完整群昵称，有候选时按 Enter 选中，未弹出候选时按普通文本发送。发送前会清空目标输入框。发送键可在「高级设置 → 桌面微信桥接」单独设置。',
              'Enter the full group nickname. If the picker opens, Enter selects a result. Otherwise the nickname goes out as plain text. The bot clears the target draft first. Set the send key separately under Advanced settings → Desktop WeChat bridge.'),
          }),
        setting('reply-triggers', t('召唤与接话', 'Mentions and group replies'),
          t('设置召唤关键词、群聊接话频率及空 @ 等待时间。', 'Set mention keywords, group reply frequency, and the wait after an empty @.'), {
            desktopOnly: true,
            fields: [
              field('atKeywords', t('召唤关键词', 'Mention keywords'), 'list', { wide: true }),
              field('proactiveReplyProbability', t('群聊主动接话概率（%）', 'Proactive group reply chance (%)'), 'percent', { min: 0, max: 100 }),
              field('replyCooldownSeconds', t('群聊回复冷却（秒）', 'Group reply cooldown (seconds)'), 'number', { min: 0, max: 600 }),
              field('mentionMergeSeconds', t('空 @ 合并等待（秒）', 'Empty-@ merge wait (seconds)'), 'number', { min: 0, max: 15, step: 0.5 }),
            ],
          }),
        setting('send-limits', t('发送限制', 'Send limits'),
          t('管理每日额度、单条字数和连发条数。', 'Set daily, per-message, and per-batch limits.'), {
            fields: [
              field('dailyProactiveLimit', t('每日发言上限', 'Daily send limit'), 'number', { min: 0, max: 10000, help: t('所有聊天共用额度，0 表示不限。', 'Shared by all chats. 0 means unlimited.') }),
              field('maxMessageChars', t('单条消息字数上限', 'Max characters per message'), 'number', { min: 20, max: 2000 }),
              field('maxMessagesPerCall', t('连发信息次数上限', 'Max messages per batch'), 'number', { min: 1, max: 20 }),
            ],
          }),
        setting('send-delay', t('发送延时', 'Send delay'),
          t('设置发送前等待的最短和最长时间。', 'Set the minimum and maximum wait before sending.'), {
            fields: [
              field('replyDelayMinSeconds', t('最小值（秒）', 'Minimum (seconds)'), 'number', { min: 0, max: 10, step: 0.1 }),
              field('replyDelayMaxSeconds', t('最大值（秒）', 'Maximum (seconds)'), 'number', { min: 0, max: 30, step: 0.1 }),
            ],
          }),
        setting('quiet-hours', t('免打扰时段', 'Quiet hours'),
          t('在指定时段暂停非管理员聊天的主动接话。', 'Pause proactive replies in non-admin chats during selected hours.'), {
            toggle: 'quietHours.enabled',
            fields: [
              field('quietHours.start', t('开始时间（HH:MM）', 'Start time (HH:MM)')),
              field('quietHours.end', t('结束时间（HH:MM）', 'End time (HH:MM)')),
              field('quietHours.allowAt', t('免打扰期间仍回应 @', 'Still reply to @ during quiet hours'), 'boolean', { wide: true }),
            ],
          }),
      ] },
      { id: 'persona', label: t('人格配置', 'Persona files'), items: [
        setting('agent', 'AGENT.md', t('定义机器人的职责和行为。', 'Define the bot’s role and behavior.')),
        setting('persona', 'PERSONA.md', t('设定机器人的身份、语气和表达风格。', 'Set the bot’s identity, tone, and writing style.')),
        setting('memory', t('总记忆', 'Main memory'), t('保存长期印象和经验（MEMORY.md）。', 'Store long-term impressions and lessons in MEMORY.md.'), { filename: 'MEMORY.md' }),
      ] },
      { id: 'stickers', label: t('表情管理', 'Stickers'), desktopOnly: true, items: [
        setting('favorites', t('微信收藏表情', 'WeChat favorites'),
          t('同步收藏、自动标注和编辑每个表情的使用场景。', 'Sync favorites, auto-label them, and edit when to use each one.')),
      ] },
      { id: 'advanced', label: t('高级设置', 'Advanced'), items: [
        setting('data-reset', t('插件数据', 'Plugin data'), t('清空运行数据并生成本地备份。', 'Clear runtime data and make a local backup.')),
        setting('startup', t('打开 DSH 时自动启动', 'Start automatically with DSH'),
          t('下次打开 DSH 时，启动已就绪的微信通道。', 'Start ready WeChat channels the next time DSH opens.'), {
            toggle: 'autoStart',
            help: t('桌面通道需已登录微信并准备好目标聊天窗口。已就绪的官方私聊可独立启动。', 'The desktop channel needs a signed-in WeChat and a ready chat window. Ready ClawBot chats can start independently.'),
          }),
        setting('sessions', t('会话管理', 'Session lifecycle'),
          t('设置会话复用、静默归档和轮次上限。', 'Set when sessions are reused, archived, or rotated.'), {
            fields: [
              field('reuseWindowMinutes', t('会话复用窗口（分钟）', 'Session reuse window (minutes)'), 'number', { min: 1, max: 60 }),
              field('archiveAfterMinutes', t('静默归档时间（分钟）', 'Archive after inactivity (minutes)'), 'number', { min: 1, max: 120 }),
              field('maxTurnsPerSession', t('单次会话最大轮次', 'Max turns per session'), 'number', {
                min: 0, max: 500, help: t('达到上限后归档并开启新会话，0 表示不限。', 'Archive and start a new session at this limit. 0 means unlimited.'),
              }),
            ],
          }),
        setting('workspace', t('工作区与后台任务', 'Workspace and background tasks'),
          t('设置默认工作区的显示名和后台任务使用的 DSH 预设。', 'Set the default workspace name and the DSH preset for background tasks.'), {
            fields: [
              field('workspaceTitle', t('工作区名', 'Workspace name')),
              field('adminPreset', t('后台任务预设', 'Background task preset'), 'text', {
                help: t('管理员通过微信派发任务时，新建的 DSH 任务会话使用此预设。默认 standard。', 'New DSH sessions for tasks assigned through the admin WeChat chat use this preset. Defaults to standard.'),
              }),
            ],
          }),
        setting('desktop-bridge', t('桌面微信桥接', 'Desktop WeChat bridge'),
          t('实验性功能，需要登录本机微信，可能导致官方风控', 'Experimental. Requires signing in to WeChat on this device and may trigger WeChat account restrictions.'), {
            toggle: 'desktopRpaEnabled',
            items: [
              setting('mac-send-shortcut', t('⌘+Enter 发送', 'Send with ⌘+Enter'),
                t('与 macOS 微信的发送快捷键保持一致。', 'Match the send shortcut configured in WeChat for macOS.'), {
                  toggle: 'macCommandEnterToSend', platform: 'darwin',
                  help: t('先在微信设置中选择 ⌘+Enter 发送，再开启此项。关闭时使用 Enter 发送。',
                    'Set WeChat to send with ⌘+Enter before enabling this option. When off, the bot sends with Enter.'),
                }),
              setting('capture-protected', t('防截屏模式', 'Capture-protected mode'),
                t('只通过系统通知获取消息，适用于因微信风控而无法截图的桌面端。', 'Read messages only through system notifications when desktop WeChat blocks capture.'), {
                  toggle: 'captureProtected',
                  help: t('请在桌面微信中开启系统通知，并确保目标聊天允许通知。机器人能读取通知中显示的内容。', 'Enable system notifications in desktop WeChat and for the target chat. The bot reads the content shown in those notifications.'),
                }),
              setting('desktop-interaction', t('微信防检测', 'WeChat interaction settings'),
                t('调整桌面微信中的输入、鼠标和窗口操作。', 'Adjust typing, mouse movement, and window interactions in desktop WeChat.'), {
                  toggle: 'antiDetection.enabled',
                  fields: [
                    field('antiDetection.phraseTyping', t('模拟词组打字输入', 'Phrase-chunked typing'), 'boolean', {
                      help: t('短句分段输入，长段或链接使用粘贴。', 'Type short lines in chunks and paste long lines or links.'),
                    }),
                    field('antiDetection.curvedMouse', t('曲线轨迹与随机靶点', 'Curved mouse and varied click points'), 'boolean', {
                      help: t('调整鼠标移动曲线、点击位置和连发时的输入框点击。', 'Vary pointer paths, click positions, and input-box clicks when sending several messages.'),
                    }),
                    field('antiDetection.naturalCadence', t('字数关联拟人停顿', 'Length-aware pauses'), 'boolean', {
                      help: t('按字数调整回复前和连发之间的停顿。', 'Scale composing and inter-message pauses with text length.'),
                    }),
                    field('antiDetection.minimalTouch', t('最小化窗口触碰', 'Minimize window touches'), 'boolean', {
                      help: t('需要读屏时才打开或切换到微信窗口。', 'Only open or switch to the WeChat window when a screen read is needed.'),
                    }),
                  ],
                }),
            ],
          }),
      ] },
    ]
    const itemFields = ({ toggle, label, fields, items = [] }) => [
      ...(toggle ? [field(toggle, label, 'boolean')] : []), ...fields, ...items.flatMap(itemFields),
    ]
    const settingsFields = groups.flatMap(({ items }) => items.flatMap(itemFields))
    const settingIcons = {
      notifications: 'M6 17h12l-2-3v-4a4 4 0 0 0-8 0v4l-2 3Zm4 3h4',
      'drag-copy': 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 12h8',
      ocr: 'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M8 10h8m-8 4h5',
      vision: 'M3 12s3.5-5 9-5 9 5 9 5-3.5 5-9 5-9-5-9-5Zm11 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
      'reply-triggers': 'M4 5h16v11h-9l-4 4v-4H4V5Zm4 5h8m-8 3h5',
      'group-mentions': 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0v2c0 2 4 2 4-1v-1a7 7 0 1 0-3 5.8',
      'send-limits': 'M4 19h16M6 15V9m6 6V5m6 10v-4',
      'send-delay': 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-4v4l3 2',
      'quiet-hours': 'M19.5 15.2A8 8 0 0 1 9 4.5a8 8 0 1 0 10.5 10.7Z',
      favorites: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-12 2c2 3 6 3 8 0M9 9h.01M15 9h.01',
      sessions: 'M7 5h13v14H7M4 8v8m6-7h7m-7 4h7',
      startup: 'M12 3v8m4-5a7 7 0 1 1-8 0',
      'data-reset': 'M5 7h14m-11 0V5h8v2m-9 0v12h10V7m-7 3v6m4-6v6',
      workspace: 'M4 7h6l2 2h8v10H4V7Z',
      'desktop-bridge': 'M4 5h16v12H4zm4 15h8m-4-3v3',
      'mac-send-shortcut': 'M20 6v8H5m4-4-4 4 4 4',
      'capture-protected': 'M12 4l7 3v5c0 4-3 6-7 8-4-2-7-4-7-8V7l7-3Zm-2 8 2 2 3-4',
      'desktop-interaction': 'M7 9a5 5 0 1 1 10 0v6a5 5 0 1 1-10 0zm5-5v6',
      document: 'M6 4h8l4 4v12H6V4Zm8 0v4h4m-9 4h6m-6 4h6',
    }

    const settingsValue = (settings, key) => key.split('.').reduce((value, part) => value?.[part], settings)
    function displayValue(value, type) {
      if (type === 'list') return (value || []).join('\n')
      if (type === 'percent') return Number(((value ?? 0) * 100).toFixed(4))
      return value ?? ''
    }

    function parseValue(value, type) {
      if (type === 'list') return [...new Set(value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))]
      if (type === 'percent') return Number(value) / 100
      if (type === 'number') return Number(value)
      return typeof value === 'string' ? value.trim() : value
    }

    function PersonaFile({ fileKey, name, available, draft, onReplace, canReplace, busy }) {
      const input = useRef(null)
      const pending = useRef(null)
      const [preview, setPreview] = useState(null)
      const [editing, setEditing] = useState(false)
      const [editText, setEditText] = useState('')
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      useEffect(() => () => pending.current?.abort(), [])
      useEffect(() => {
        if (!draft) {
          setPreview(null)
          setEditing(false)
        }
      }, [draft])

      async function loadDoc() {
        const requestController = new AbortController()
        pending.current = requestController
        setLoading(true)
        setError('')
        try {
          const file = await request('/documents/' + fileKey, { signal: requestController.signal })
          return requestController.signal.aborted ? null : file.text
        } catch (failure) {
          if (!requestController.signal.aborted) setError(failure.message)
          return null
        } finally {
          if (!requestController.signal.aborted) setLoading(false)
        }
      }

      async function showPreview() {
        if (preview !== null) return setPreview(null)
        setEditing(false)
        const doc = draft?.text ?? (await loadDoc())
        if (doc !== null) setPreview(doc)
      }

      async function toggleEdit() {
        if (editing) return setEditing(false)
        setPreview(null)
        const doc = draft?.text ?? (available ? await loadDoc() : '')
        if (doc !== null) {
          setEditText(doc)
          setEditing(true)
        }
      }

      return h('div', { className: cls('document') },
        h('div', { className: cls('list-row') },
          actions(
            button(editing ? t('收起编辑', 'Close editor') : t('编辑', 'Edit'), toggleEdit, { disabled: loading || !canReplace || busy, pressed: editing }),
            button(loading ? t('正在打开…', 'Opening…') : preview === null ? t('预览', 'Preview') : t('收起预览', 'Close preview'),
              showPreview, { disabled: loading || !available, pressed: preview !== null }),
            button(t('导入替换', 'Upload'), () => input.current?.click(), { disabled: !canReplace || busy })),
          draft ? hint(t('待保存修改 · ', 'Unsaved changes · ') + draft.name)
            : !available && hint(t('文件未创建', 'File has not been created'))),
        h('input', { ref: input, type: 'file', hidden: true, accept: '.md,.markdown', onChange: async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          try {
            const limit = fileKey === 'memory' ? 16 : 512
            if (!/\.(md|markdown)$/i.test(file.name) || file.size > limit * 1024) {
              throw new Error(t(`请选择 ${limit} KiB 以内的 Markdown 文件。`, `Choose a Markdown file up to ${limit} KiB.`))
            }
            const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
            setEditing(false)
            onReplace({ name: file.name, text })
            setError('')
          } catch (failure) { setError(failure.message) }
        } }),
        error && h('p', { className: cls('error'), role: 'alert' }, error),
        editing && h('textarea', {
          value: editText,
          'aria-label': name,
          rows: 14,
          disabled: !canReplace || busy,
          style: { width: '100%', marginTop: '8px', fontFamily: 'monospace' },
          onChange: (event) => {
            const next = event.target.value
            setEditText(next)
            onReplace({ name, text: next })
          },
        }),
        preview !== null && h('pre', { className: cls('document-preview'), tabIndex: 0, 'aria-label': name },
          preview || t('文件为空', 'This file is empty')))
    }

    function SettingRow({ item, description, expanded, onExpand, toggle, children }) {
      const id = P + 'setting-' + item.id
      return h('div', { className: cls('setting-item'), 'data-expanded': expanded === true },
        h('div', { className: cls('setting-row') },
          h('button', { type: 'button', className: cls('setting-open'), onClick: onExpand,
            'aria-expanded': expanded === true, 'aria-controls': id + '-detail',
            'aria-labelledby': id + '-title', 'aria-describedby': id + '-description' },
            h('span', { className: cls('setting-icon'), 'aria-hidden': 'true' },
              h('svg', { width: 21, height: 21, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
                strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round' },
                h('path', { d: settingIcons[item.id] || settingIcons.document }))),
            h('span', null,
              h('span', { id: id + '-title', className: cls('setting-title') }, item.label),
              h('span', { id: id + '-description', className: cls('muted') }, description)),
            h('span', { className: cls('setting-chevron'), 'aria-hidden': 'true' })),
          item.toggle && h('span', { className: cls('switch') },
            toggle({ 'aria-labelledby': id + '-title', 'aria-describedby': id + '-description' }))),
        h('div', { id: id + '-detail', className: cls('setting-detail'), hidden: !expanded }, children))
    }

    function DataReset({ run, busy, canEdit, onReset }) {
      const [confirm, setConfirm] = useState(false)
      const [backup, setBackup] = useState(null)
      return h('div', { className: cls('stack') },
        hint(t('清空聊天配置、绑定凭证、记忆、表情和运行记录，并归档机器人会话。工作区文件和人格文件会保留。',
          'Clear chat configuration, credentials, memory, stickers and runtime records, and archive bot sessions. Workspace and persona files are kept.')),
        confirm ? actions(
          button(t('取消', 'Cancel'), () => setConfirm(false), { disabled: busy }),
          button(t('确认清空并备份', 'Confirm reset and back up'), async () => {
            const result = await run('/data/reset', { confirm: true }, t('插件数据已清空，备份已保存', 'Plugin data cleared and backed up'))
            if (result) {
              setBackup(result.backupId)
              setConfirm(false)
              onReset()
            }
          }, { disabled: busy || !canEdit, tone: 'danger' }))
          : actions(button(t('清空插件数据…', 'Clear plugin data…'), () => setConfirm(true), { disabled: busy || !canEdit, tone: 'danger' }),
            backup && button(t('打开这次备份', 'Open this backup'), () => run('/data/reset/open', { backupId: backup }), { disabled: busy })))
    }

    function Settings({ status, onSave, run, busy, drafts, setDrafts, selectedTarget, section, setSection, showDesktopRpa }) {
      const [expanded, setExpanded] = useState({})
      const [validation, setValidation] = useState('')
      const visible = (item) => (showDesktopRpa || !item.desktopOnly) && (!item.platform || item.platform === status.platform)
      const visibleGroups = groups.filter(visible)
      const group = visibleGroups.find((item) => item.id === section) ?? visibleGroups[0]
      const items = group.items.filter(visible)
      const canEdit = status.canEdit && !busy
      const rawValue = (key, type) => drafts[key] ?? displayValue(settingsValue(status.settings, key), type)
      const update = (key, next) => {
        setDrafts((prev) => ({ ...prev, [key]: next }))
        setValidation('')
      }
      const changed = settingsFields.filter(({ key, type }) => Object.hasOwn(drafts, key)
        && JSON.stringify(parseValue(drafts[key], type)) !== JSON.stringify(settingsValue(status.settings, key)))
      const files = Object.entries(drafts).filter(([key]) => key.startsWith('documents.'))
      const hasChanges = Boolean(changed.length || files.length)
      const captureProtected = Boolean(rawValue('captureProtected', 'boolean'))
      const sourceLocked = (item) => captureProtected && (item.captureDependent || item.id === 'notifications')
      const defaults = items.filter((item) => !sourceLocked(item)).flatMap((item) =>
        itemFields(item.items ? { ...item, items: rawValue(item.toggle, 'boolean') ? item.items.filter(visible) : [] } : item))

      const submit = (event) => {
        event.preventDefault()
        if (!hasChanges || !canEdit) return
        const patch = {}
        for (const { key, label, type, min, max } of changed) {
          const next = parseValue(drafts[key], type)
          if (['number', 'percent'].includes(type) && (drafts[key] === '' || !Number.isFinite(next)
            || (min != null && Number(drafts[key]) < min) || (max != null && Number(drafts[key]) > max))) {
            const invalidGroup = groups.find(({ items }) => items.some(({ fields }) => fields.some((item) => item.key === key)))
            const invalidItem = invalidGroup.items.find(({ fields }) => fields.some((item) => item.key === key))
            setSection(invalidGroup.id)
            setExpanded((prev) => ({ ...prev, [invalidItem.id]: true }))
            setValidation(t('请检查「' + label + '」的取值范围。', 'Check the allowed range for “' + label + '”.'))
            return
          }
          const [root, child] = key.split('.')
          if (child) patch[root] = { ...patch[root], [child]: next }
          else patch[root] = next
        }
        if (files.length) patch.documents = Object.fromEntries(files.map(([key, file]) => [key.split('.')[1], file.text]))
        setValidation('')
        onSave(patch)
      }

      function renderSwitch(key, label, disabled, props) {
        return h(Switch, { label, disabled, checked: Boolean(rawValue(key, 'boolean')),
          onChange: (checked) => update(key, checked), ...props })
      }

      function renderField({ key, label, type, help, wide, min, max, step }, disabled) {
        const id = P + key.replace('.', '-')
        const props = { id, name: key, disabled, 'aria-describedby': help ? id + '-hint' : undefined }
        const numeric = type === 'number' || type === 'percent'
        const inputProps = { ...props, value: rawValue(key, type), onChange: (event) => update(key, event.target.value) }
        return h('div', { key, className: cls(wide ? 'field field-wide' : 'field') },
          type === 'boolean'
            ? h('span', { className: cls('switch') }, renderSwitch(key, label, disabled, props), label)
            : h('label', { htmlFor: id }, label),
          type === 'list' ? h('textarea', { ...inputProps, rows: 3 })
            : type !== 'boolean' && h('input', { ...inputProps, type: numeric ? 'number' : 'text',
              min, max, step: step ?? (type === 'percent' ? 'any' : 1) }),
          help && h('span', { id: id + '-hint', className: cls('muted') }, help))
      }

      function renderDetail(item) {
        if (item.id === 'data-reset') return h(DataReset, { run, busy, canEdit, onReset: () => setDrafts({}) })
        if (group.id === 'persona') {
          return h(PersonaFile, { fileKey: item.id, name: item.filename || item.label, available: status.documents?.[item.id],
            draft: drafts['documents.' + item.id], canReplace: status.canEdit, busy,
            onReplace: (file) => update('documents.' + item.id, file) })
        }
        if (group.id === 'stickers') return h(Stickers, { status, run, busy, selectedTarget })

        const disabled = !canEdit || sourceLocked(item) || (item.toggle && !rawValue(item.toggle, 'boolean'))
        return h(React.Fragment, null,
          item.help && hint(item.help),
          item.fields.length > 0 && h('div', { className: cls(item.id === 'send-delay' ? 'fields delay' : 'fields') },
            ...item.fields.map((child) => renderField(child, Boolean(disabled || (child.requires && !rawValue(child.requires, 'boolean')))))),
          item.items && rawValue(item.toggle, 'boolean') && h('div', { className: cls('setting-list') }, ...item.items.filter(visible).map(renderItem)))
      }

      function renderItem(item) {
        const locked = sourceLocked(item)
        const description = locked ? item.description + (item.id === 'notifications'
          ? t(' 防截屏模式下保持启用。', ' Required in capture-protected mode.')
          : t(' 防截屏模式下暂停。', ' Paused in capture-protected mode.')) : item.description
        return h(SettingRow, {
          key: item.id, item, description, expanded: expanded[item.id],
          toggle: (props) => renderSwitch(item.toggle, item.label, !canEdit || locked,
            locked ? { ...props, checked: item.id === 'notifications' } : props),
          onExpand: () => setExpanded((prev) => ({ ...prev, [item.id]: !prev[item.id] })),
        }, Object.hasOwn(expanded, item.id) && renderDetail(item))
      }

      return h('form', { className: cls('settings stack'), onSubmit: submit, noValidate: true },
        h('div', { className: cls('settings-layout') },
          h('nav', { className: cls('settings-nav'), 'aria-label': t('设置分类', 'Settings categories') },
            ...visibleGroups.map((item) => button(item.label, () => setSection(item.id), { key: item.id, pressed: item.id === group.id }))),
          h('section', { className: cls('settings-content'), 'aria-label': group.label },
            h('div', { className: cls('setting-list') }, ...items.map(renderItem)))),
        h('div', { className: cls('toolbar save') },
          validation ? h('p', { role: 'alert', className: cls('error') }, validation)
            : hasChanges && h('p', { className: cls('muted'), role: 'status' }, t('有未保存的更改', 'Unsaved changes')),
          actions(
            defaults.length > 0 && button(t('本类默认值', 'Category defaults'), () => {
              setDrafts((prev) => ({ ...prev, ...Object.fromEntries(defaults.map(({ key, type }) => [key, displayValue(settingsValue(status.defaults, key), type)])) }))
              setValidation('')
            }, { disabled: !canEdit }),
            button(t('取消修改', 'Discard changes'), () => { setDrafts({}); setValidation('') }, { disabled: !Object.keys(drafts).length || busy }),
            button(t('保存设置', 'Save settings'), undefined, { type: 'submit', tone: 'primary', disabled: !hasChanges || !canEdit }))))
    }

    function StickerCalibration({ data, target, run, busy, onSave, onClose }) {
      const items = data?.stickers ?? []
      const [layout, setLayout] = useState(data?.layout ?? { spacing: 88 })
      const [slots, setSlots] = useState(() => {
        const count = Math.max(1, ...items.map((item) => item.slot || 0))
        return Array.from({ length: count }, (_, index) => items.find((item) => item.slot === index + 1)?.id ?? '')
      })
      const [taking, setTaking] = useState('')
      const anchors = [
        ['toolbar', t('表情按钮', 'Sticker button')],
        ['favorites', t('收藏标签', 'Favorites tab')],
        ['first', t('左上角第一个表情', 'Top-left sticker')],
      ]
      async function takePoint(key) {
        setTaking(key)
        try {
          const result = await run('/stickers/point', { targetId: target })
          if (!result?.point) return
          const { x, y, width, height } = result.point
          setLayout((prev) => ({
            ...(prev.width === width && prev.height === height ? prev : { spacing: prev.spacing }),
            width, height, [key]: { x, y },
          }))
        } finally { setTaking('') }
      }
      return h('div', { className: cls('stack setting-block') },
        hint(t('取点后有 3 秒切到目标聊天，把鼠标悬停在对应位置。记录首格前把收藏滚到顶部。',
          'You have 3 seconds to switch to the target chat and hover over each point. Scroll to the top before recording the first sticker.')),
        actions(...anchors.map(([key, label]) => button(
          taking === key ? t('正在取点…', 'Reading pointer…') : label + (layout[key] ? t('（已记录）', ' (recorded)') : ''),
          () => takePoint(key), { key, disabled: busy }))),
        h('div', { className: cls('fields') },
          h('label', { className: cls('field') }, t('首屏表情数量', 'Stickers on the first page'),
            h('input', { type: 'number', min: 1, max: 25, disabled: busy, value: slots.length, onChange: (event) => {
              const count = event.target.valueAsNumber
              if (Number.isInteger(count) && count >= 1 && count <= 25) setSlots((prev) =>
                Array.from({ length: count }, (_, index) => prev[index] ?? ''))
            } })),
          h('label', { className: cls('field') }, t('格距', 'Tile spacing'),
            h('input', { type: 'number', min: 48, max: 140, disabled: busy, value: layout.spacing, onChange: (event) =>
              setLayout({ ...layout, spacing: Number(event.target.value) }) }))),
        hint(t('按微信首屏顺序绑定表情，每行五格。新建格子可在保存后手动标注。',
          'Match the first-page order, with five tiles per row. New tiles can be labeled after saving.')),
        h('div', { className: cls('fields') }, ...slots.map((id, index) =>
          h('label', { key: index, className: cls('field') }, t('第 ', 'Tile ') + (index + 1) + t(' 格', ''),
            h('select', { value: id, disabled: busy, onChange: (event) => setSlots((prev) =>
              prev.map((value, position) => position === index ? event.target.value : value)) },
            h('option', { value: '' }, t('新建表情', 'New sticker')),
            ...items.map((row) => h('option', { key: row.id, value: row.id, disabled: slots.includes(row.id) && row.id !== id },
              row.tags.join(' · ') || row.description || (row.slot ? t('原第 ', 'Previous tile ') + row.slot : row.id))))))),
        actions(button(t('取消', 'Cancel'), onClose, { disabled: busy }),
          button(t('保存首屏', 'Save first page'), () => onSave({ targetId: target, layout, slots: slots.map((id) => id || null) }),
            { tone: 'primary', disabled: busy || !anchors.every(([key]) => layout[key]) || layout.spacing < 48 || layout.spacing > 140 })))
    }

    function Stickers({ status, run, busy, selectedTarget }) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [edit, setEdit] = useState(null)
      const [confirm, setConfirm] = useState(null)
      const [target, setTarget] = useState(selectedTarget ?? '')
      const [query, setQuery] = useState('')
      const [tag, setTag] = useState('')
      const [view, setView] = useState('available')
      const [calibrating, setCalibrating] = useState(false)
      useEffect(() => {
        const active = new AbortController()
        let timer
        const load = async () => {
          try {
            const next = await request('/stickers', { signal: active.signal })
            if (active.signal.aborted) return
            setData(next)
            if (next.job?.state === 'running') timer = window.setTimeout(load, 1500)
          } catch (failure) { if (!active.signal.aborted) setError(failure.message) }
        }
        load()
        return () => { active.abort(); window.clearTimeout(timer) }
      }, [data?.job?.state])

      const runSticker = async (path, body, message) => {
        const result = await run(path, body, message)
        if (result?.stickers) setData(result)
        return result
      }
      const job = data?.job
      const items = data?.stickers ?? []
      const targetObj = status.targets.find((item) => item.id === target)
      const targetCanSend = Boolean(targetObj && (targetObj.mode === 'clawbot' ? targetObj.ready : status.connected))
      const canSyncFavorites = Boolean(targetObj && targetObj.mode !== 'clawbot' && status.connected)
      const captureBlocked = Boolean(status.settings?.captureProtected || targetObj?.windowCaptureProtected)
      const unlabeled = items.some((row) => row.available && row.thumbnail && !row.source)
      const canSend = (row) => targetCanSend && row.available && (targetObj?.mode === 'clawbot' ? row.thumbnail : row.calibrated)
      const normalize = (value) => String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase()
      const tags = new Map()
      for (const row of items) {
        if (view !== 'all' && !row.available) continue
        for (const label of row.tags) if (!tags.has(normalize(label))) tags.set(normalize(label), label)
      }
      const visible = items.filter((row) => (view === 'all' || row.available)
        && (view !== 'unlabeled' || !row.source)
        && (!tag || row.tags.some((label) => normalize(label) === tag))
        && (!query.trim() || [...row.tags, row.description].some((value) => normalize(value).includes(normalize(query)))))
      const close = () => setConfirm(null)
      return h('div', { className: cls('stack') },
        actions(
            h('select', { 'aria-label': t('操作聊天', 'Chat for sticker operations'), value: target, disabled: busy,
              onChange: (event) => { setTarget(event.target.value); setCalibrating(false); close() } },
              h('option', { value: '' }, t('选择聊天', 'Choose a chat')),
              ...status.targets.map((chat) => h('option', { key: chat.id, value: chat.id }, chat.name))),
            button(data?.layout ? t('刷新收藏首屏', 'Refresh first page') : t('获取收藏首屏', 'Get first page'),
              async () => {
                if (await runSticker('/stickers/sync', { targetId: target }, t('收藏首屏已更新', 'First page updated'))) setCalibrating(false)
              }, { tone: 'primary', disabled: busy || !canSyncFavorites || captureBlocked }),
            button(t('自动标注', 'Auto-label'), () => runSticker('/stickers/auto-label', {}, t('正在使用 DSH 标注', 'Labeling with DSH')),
              { disabled: busy || !unlabeled || job?.state === 'running' }),
            button(t('手动校准', 'Calibrate manually'), () => setCalibrating(!calibrating), { disabled: busy || !canSyncFavorites })),
        error && h('p', { role: 'alert', className: cls('error') }, error),
        canSyncFavorites && captureBlocked && hint(t('当前无法截图，仍可发送已校准的表情，也可手动校准。自动获取需允许截图。',
          'Cached stickers can still be sent and calibrated manually. Automatic collection requires screen capture.')),
        calibrating && canSyncFavorites && h(StickerCalibration, { data, target, run, busy,
          onClose: () => setCalibrating(false), onSave: async (fields) => {
            if (await runSticker('/stickers/calibrate', fields, t('收藏首屏已保存', 'First page saved'))) setCalibrating(false)
          } }),
        job?.state === 'running' && h('p', { role: 'status' }, t('标注进度 ', 'Labeling ') + job.processed + ' / ' + job.total),
        job?.state === 'done' && hint(t('已更新标注 ', 'Updated labels ') + job.updated),
        job?.state === 'error' && h('p', { role: 'alert', className: cls('error') }, job.error),
        !calibrating && (data?.layout
          ? hint(t('发送时直接点击首屏格子。收藏顺序变更后，点击「刷新收藏首屏」。', 'Sending clicks a first-page tile. Refresh the first page when favorites change order.'))
          : hint(t('自动获取会识别收藏首屏的表情和位置。发送使用已缓存的坐标，全程无需截图。', 'Collection identifies first-page stickers and their positions. Sending uses cached positions without screen capture.'))),
        items.length > 0 && h('div', { className: cls('toolbar') },
          actions(
            h('input', { type: 'search', value: query, 'aria-label': t('搜索收藏表情', 'Search favorite stickers'),
              placeholder: t('搜索标签或使用场景', 'Search labels or uses'), onChange: (event) => setQuery(event.target.value) }),
            h('select', { value: view, 'aria-label': t('按状态筛选表情', 'Filter stickers by status'), onChange: (event) => {
              setView(event.target.value); setTag(''); close()
            } },
            h('option', { value: 'available' }, t('可用表情', 'Available')),
            h('option', { value: 'unlabeled' }, t('待标注', 'Unlabeled')),
            h('option', { value: 'all' }, t('全部表情', 'All stickers'))),
            h('select', { value: tag, 'aria-label': t('按标签筛选表情', 'Filter stickers by tag'), onChange: (event) => setTag(event.target.value) },
              h('option', { value: '' }, t('全部标签', 'All labels')),
              ...[...tags.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([key, label]) => h('option', { key, value: key }, label)))),
          h('span', { className: cls('muted'), role: 'status' }, t('显示 ', 'Showing ') + visible.length + ' / ' + items.length)),
        data && !items.length && hint(t('暂无收藏表情', 'No favorite stickers')),
        items.length > 0 && !visible.length && hint(t('没有符合筛选条件的表情', 'No stickers match these filters')),
        h('div', { className: cls('sticker-grid') }, ...visible.map((row) =>
          h('article', { className: cls('sticker-cell'), key: row.id },
            row.thumbnail
              ? h('img', { src: row.thumbnail, alt: row.tags.join('、') || t('收藏表情', 'Favorite sticker'), loading: 'lazy' })
              : h('div', { className: cls('muted') }, row.slot ? t('首屏第 ', 'Tile ') + row.slot + t(' 格', '') : t('暂无缩略图', 'No thumbnail')),
            edit?.id === row.id ? h('div', { className: cls('stack') },
              h('label', { className: cls('field') }, t('表情标签', 'Tags'),
                h('input', { value: edit.tags, onChange: (event) => setEdit({ ...edit, tags: event.target.value }) })),
              h('label', { className: cls('field') }, t('使用场景', 'When to use'),
                h('textarea', { value: edit.description, rows: 2, onChange: (event) => setEdit({ ...edit, description: event.target.value }) })),
              actions(button(t('取消', 'Cancel'), () => setEdit(null), { disabled: busy }),
                button(t('保存标注', 'Save label'), async () => {
                  if (await runSticker('/stickers/labels', edit, t('标注已保存', 'Label saved'))) setEdit(null)
                }, { disabled: busy, tone: 'primary' })))
              : h('div', { className: cls('stack') },
                h('strong', null, row.tags.join(' · ') || t('待标注', 'Unlabeled')),
                row.description && h('p', null, row.description),
                !row.available && hint(t('未绑定首屏格子', 'No first-page tile assigned')),
                confirm?.id === row.id ? h('div', { className: cls('stack') },
                  hint(confirm.action === 'remove' ? t('删除插件里的表情和标注。微信收藏仍会保留。', 'Remove the local sticker and label. It stays in WeChat favorites.')
                    : t('发送到所选聊天', 'Send to the selected chat')),
                  actions(button(t('取消', 'Cancel'), close, { disabled: busy }),
                    button(confirm.action === 'remove' ? t('确认删除', 'Confirm deletion') : t('确认发送', 'Confirm send'), async () => {
                      const result = confirm.action === 'remove'
                        ? await runSticker('/stickers/remove', { id: row.id }, t('表情已删除', 'Sticker removed'))
                        : await run('/stickers/send', { id: row.id, targetId: target }, t('表情已提交给微信', 'Sticker submitted to WeChat'))
                      if (result) { close(); if (confirm.action === 'remove') setTag('') }
                    }, { tone: 'danger', disabled: busy || (confirm.action === 'send' && !canSend(row)) })))
                  : actions(
                    button(t('编辑标注', 'Edit label'), () => { close(); setEdit({ id: row.id, tags: row.tags.join('，'), description: row.description }) }, { disabled: busy }),
                    button(t('发送…', 'Send…'), () => setConfirm({ id: row.id, action: 'send' }), { disabled: busy || !canSend(row) }),
                    button(t('删除…', 'Delete…'), () => setConfirm({ id: row.id, action: 'remove' }), { disabled: busy, tone: 'danger' })))))))
    }

    function ConversationPreview({ sessionId }) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      async function load(beforeSeq, signal) {
        setLoading(true)
        setError('')
        try {
          const params = new URLSearchParams({ sessionId })
          if (beforeSeq !== undefined) params.set('beforeSeq', beforeSeq)
          const page = await request('/sessions/content?' + params, { signal })
          if (!signal?.aborted) setData((previous) => ({
            ...page, messages: [...page.messages, ...(beforeSeq === undefined ? [] : previous?.messages || [])],
          }))
        } catch (failure) {
          if (!signal?.aborted) setError(failure.message)
        } finally { if (!signal?.aborted) setLoading(false) }
      }
      useEffect(() => {
        const active = new AbortController()
        load(undefined, active.signal)
        return () => active.abort()
      }, [sessionId])
      return h('div', { className: cls('history-preview stack'), 'aria-busy': loading },
        error && h('p', { role: 'alert', className: cls('error') }, error),
        data?.beforeSeq !== undefined && button(t('加载更早消息', 'Load older messages'), () => load(data.beforeSeq), { disabled: loading }),
        data?.messages.length === 0 && hint(t('这页暂无可预览的文字消息。', 'There are no text messages on this page.')),
        ...((data?.messages ?? []).map((message) => h('div', { key: message.seq, className: cls('history-message') },
          h('strong', null, message.role === 'user' ? t('收到的消息', 'Incoming message') : t('机器人回复', 'Bot reply')),
          h('p', null, message.text)))),
        loading && hint(t('正在读取会话…', 'Loading conversation…')))
    }

    function ChatMemory({ chatId, run, busy }) {
      const [open, setOpen] = useState(false)
      const [text, setText] = useState(null)
      const [error, setError] = useState('')
      const [confirm, setConfirm] = useState(false)
      useEffect(() => {
        if (!open) return
        const active = new AbortController()
        request('/sessions/memory?' + new URLSearchParams({ chatId }), { signal: active.signal })
          .then((result) => { if (!active.signal.aborted) { setText(result.text); setError('') } })
          .catch((failure) => { if (!active.signal.aborted) setError(failure.message) })
        return () => active.abort()
      }, [open, chatId])
      return h('div', { className: cls('stack') },
        h('div', { className: cls('toolbar') }, h('h4', null, t('聊天记忆文件', 'Chat memory file')),
          actions(button(open ? t('收起记忆', 'Hide memory') : t('查看记忆', 'View memory'), () => { setOpen(!open); setConfirm(false) }),
            open && text !== null && button(t('清空…', 'Clear…'), () => setConfirm(true), { disabled: busy, tone: 'danger' }))),
        open && error && h('p', { role: 'alert', className: cls('error') }, error),
        open && text !== null && h('pre', { className: cls('document-preview'), tabIndex: 0 }, text),
        open && !error && text === null && hint(t('正在读取记忆…', 'Loading memory…')),
        confirm && actions(hint(t('清空这个聊天的近期、工作和约定记忆。', 'Clear recent, work, and agreement notes for this chat.')),
          button(t('取消', 'Cancel'), () => setConfirm(false), { disabled: busy }),
          button(t('确认清空', 'Confirm clear'), async () => {
            const result = await run('/sessions/memory', { chatId, confirm: true }, t('这份聊天记忆已清空', 'Chat memory cleared'))
            if (result) { setText(result.text); setConfirm(false) }
          }, { disabled: busy, tone: 'danger' })))
    }

    function Activity({ run, busy }) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [pending, setPending] = useState(null)
      const [preview, setPreview] = useState(null)
      const [filter, setFilter] = useState('')
      const [workspaceFilter, setWorkspaceFilter] = useState('')
      const [modeFilter, setModeFilter] = useState('')
      const load = async (signal) => {
        try { setData(await request('/sessions', { signal })); setError('') }
        catch (failure) { if (!signal?.aborted) setError(failure.message) }
      }
      useEffect(() => {
        const active = new AbortController()
        load(active.signal)
        return () => active.abort()
      }, [])
      const change = async (action, sessionId) => {
        const result = await run('/sessions', { action, sessionId }, action === 'delete'
          ? t('已安排退出后删除', 'Scheduled for deletion after exit') : t('会话状态已更新', 'Session updated'))
        if (!result) return
        setPending(null)
        if (action === 'delete' && preview === sessionId) setPreview(null)
        await load()
      }
      const groups = new Map((data?.chats ?? []).map((chat) => [chat.id, { ...chat, sessions: [] }]))
      const paths = [...new Set(data?.sessions.map((row) => row.workspacePath).filter(Boolean))]
      for (const row of data?.sessions ?? []) {
        const id = row.targetId || 'unassigned'
        if (!groups.has(id)) groups.set(id, { id, name: row.targetName, sessions: [] })
        groups.get(id).sessions.push(row)
      }
      const stages = { preparing: t('准备失败', 'Preparation failed'), waiting: t('待退出后删除', 'Pending application exit'),
        purged: t('已清理，待核对', 'Purged, awaiting verification'), verified: t('已彻底删除', 'Permanently deleted') }
      const modeLabels = {
        assistant: t('个人助理', 'Personal assistant'),
        developer: t('开发者直连', 'Developer direct'),
        task: t('后台任务', 'Background task'),
      }
      const groupName = (group) => group.name || t('未关联聊天', 'Unassigned chat')
      const shownGroups = [...groups.values()].filter((group) => !filter || group.id === filter)
      return h('section', { className: cls('card stack') },
        h('div', { className: cls('toolbar') }, title(t('会话记忆', 'Conversation memory')),
          actions(
            h('select', { 'aria-label': t('按聊天筛选', 'Filter by chat'), value: filter, onChange: (event) => setFilter(event.target.value) },
              h('option', { value: '' }, t('全部聊天', 'All chats')),
              ...[...groups.values()].map((group) => h('option', { key: group.id, value: group.id }, groupName(group)))),
            paths.length > 1 && h('select', { 'aria-label': t('按工作区筛选', 'Filter by workspace'), value: workspaceFilter,
              onChange: (event) => setWorkspaceFilter(event.target.value) },
              h('option', { value: '' }, t('全部工作区', 'All workspaces')),
              ...paths.map((path) => h('option', { key: path, value: path }, path))),
            data?.sessions.some((row) => row.adminMode) && h('select', { 'aria-label': t('按会话模式筛选', 'Filter by mode'), value: modeFilter,
              onChange: (event) => setModeFilter(event.target.value) },
              h('option', { value: '' }, t('全部会话模式', 'All session modes')),
              ...Object.entries(modeLabels).map(([id, label]) => h('option', { key: id, value: id }, label))),
            button(t('刷新', 'Refresh'), () => load(), { disabled: busy }))),
        error && h('p', { role: 'alert', className: cls('error') }, error),
        data && !shownGroups.length && hint(t('暂无聊天或会话记录', 'No chats or session records')),
        ...shownGroups.map((group) => {
          const sessions = group.sessions.filter((row) => (!workspaceFilter || row.workspacePath === workspaceFilter)
            && (!modeFilter || row.adminMode === modeFilter))
          return h('details', { key: group.id, className: cls('history-group') },
            h('summary', null, h('strong', null, groupName(group)), h('span', { className: cls('muted') },
              sessions.length + t(' 段会话', ' sessions'))),
            h('div', { className: cls('stack history-group-content') },
              h('h4', null, t('会话内容', 'Conversations')),
              !sessions.length && hint(t('暂无符合筛选的会话', 'No sessions match these filters')),
              h('div', { className: cls('list') }, ...sessions.map((row) => h('div', { key: row.sessionId, className: cls('history-session') },
                h('div', { className: cls('list-row') },
                  h('div', null, h('strong', null, row.title || (row.createdAt ? new Date(row.createdAt).toLocaleString() : row.sessionId)),
                    hint([row.createdAt && new Date(row.createdAt).toLocaleString(), row.archived ? t('已归档', 'Archived') : t('未归档', 'Active'),
                      row.adminMode && modeLabels[row.adminMode], row.workspacePath].filter(Boolean).join(' · '))),
                  pending === row.sessionId ? actions(hint(t('退出 DSH 后将永久删除这段会话。', 'This session will be permanently deleted after DSH exits.')),
                    button(t('取消', 'Cancel'), () => setPending(null), { disabled: busy }),
                    button(t('确认删除', 'Confirm deletion'), () => change('delete', row.sessionId), { tone: 'danger', disabled: busy }))
                    : actions(button(preview === row.sessionId ? t('收起内容', 'Hide messages') : t('查看内容', 'View messages'),
                      () => setPreview(preview === row.sessionId ? null : row.sessionId)),
                    button(row.archived ? t('恢复', 'Restore') : t('归档', 'Archive'),
                      () => change(row.archived ? 'restore' : 'archive', row.sessionId), { disabled: busy }),
                    button(t('彻底删除…', 'Delete permanently…'), () => setPending(row.sessionId), { disabled: busy || !data?.canDelete, tone: 'danger' }))),
                preview === row.sessionId && h(ConversationPreview, { key: row.sessionId, sessionId: row.sessionId })))),
              /^[a-f0-9]{20}$/.test(group.id) && h(ChatMemory, { chatId: group.id, run, busy })))
        }),
        ...(data?.deletions ?? []).map((row) => h('div', { key: row.id, className: cls('list-row') },
          h('span', null, row.targetName || row.id), h('span', { role: 'status' }, stages[row.stage] ?? row.stage),
          row.error && h('span', { className: cls('error'), role: 'alert' }, row.error))))
    }

    function Targets({ status, selected, select, run, busy, showDesktopRpa }) {
      const [draft, setDraft] = useState(null)
      const [name, setName] = useState('')
      const [mode, setMode] = useState('group')
      const [results, setResults] = useState(null)
      const [matches, setMatches] = useState([])
      const [finding, setFinding] = useState(false)
      const [qr, setQr] = useState(null)
      const [verifyCode, setVerifyCode] = useState('')
      const [error, setError] = useState('')
      const qrMetaRef = useRef({ label: '', role: 'chat', workspacePath: '', targetIndex: null })
      const rows = draft ?? status.targets.map((row) => row.role === 'admin'
        ? { ...row, workspacePath: row.configuredWorkspacePath ?? row.workspacePath } : row)
      const targetCount = rows.length + Math.max(0, (status.configuredTargetCount ?? status.targets.length) - status.targets.length)
      const serializeTargets = (list) => list.map(({ name: itemName, mode: itemMode, accountId, userId, role, workspacePath, displayName }) =>
        itemMode === 'clawbot'
          ? { name: itemName, mode: 'clawbot', accountId, role: role || 'chat', ...(workspacePath ? { workspacePath } : {}), ...(userId ? { userId } : {}) }
          : { name: itemName, mode: itemMode, ...(displayName ? { displayName } : {}) })
      const defaultClawbotName = () => {
        const base = t('官方私聊', 'ClawBot 私聊')
        if (!rows.some((r) => r.name === base)) return base
        for (let i = 2; i <= 20; i += 1) {
          const candidate = `${base} ${i}`
          if (!rows.some((r) => r.name === candidate)) return candidate
        }
        return `${base}-${Date.now().toString(36).slice(-4)}`
      }
      const edit = (index, patch) => setDraft(rows.map((row, position) => position === index ? { ...row, ...patch } : row))
      const add = (names) => {
        const next = [...rows, ...names.map((n) => ({ name: n, mode }))]
        if (next.length > 10) return setError(t('最多配置 10 个聊天。', 'Configure up to 10 chats.'))
        setDraft(next)
        setName('')
        setMatches([])
        setError('')
      }
      const find = async () => {
        setFinding(true)
        setError('')
        try { setResults((await request('/targets')).candidates) }
        catch (failure) { setError(failure.message) }
        finally { setFinding(false) }
      }
      const startQr = async (rebindIndex = null) => {
        setError('')
        setVerifyCode('')
        const existing = rebindIndex != null ? rows[rebindIndex] : null
        const initialLabel = existing?.name || defaultClawbotName()
        const initialRole = existing?.role || 'chat'
        const initialWs = existing?.workspacePath || ''
        qrMetaRef.current = { label: initialLabel, role: initialRole, workspacePath: initialWs, targetIndex: rebindIndex }
        try {
          const res = await request('/ilink/login/start', {
            body: { accountId: existing?.accountId || '', force: true },
          })
          setQr({ ...res, targetIndex: rebindIndex, label: initialLabel, role: initialRole, workspacePath: initialWs })
        } catch (failure) {
          setError(failure.message)
        }
      }
      const submitVerify = async () => {
        if (!qr?.sessionKey || !verifyCode.trim()) return
        setError('')
        try {
          const next = await request('/ilink/login/verify', { body: { sessionKey: qr.sessionKey, code: verifyCode.trim() } })
          setVerifyCode('')
          setQr((prev) => (prev ? { ...prev, ...next } : prev))
        } catch (failure) {
          setError(failure.message)
        }
      }
      const cancelQr = () => {
        const key = qr?.sessionKey
        setQr(null)
        setVerifyCode('')
        if (key) request('/ilink/login/cancel', { body: { sessionKey: key } }).catch(() => {})
      }

      useEffect(() => {
        if (!qr?.sessionKey || qr.done) return
        const active = new AbortController()
        let timer
        const tick = async () => {
          try {
            const next = await request('/ilink/login/status', {
              body: { sessionKey: qr.sessionKey },
              signal: active.signal,
            })
            if (active.signal.aborted) return
            setQr((prev) => (prev && prev.sessionKey === next.sessionKey ? { ...prev, ...next } : prev))
            if (next.connected && next.accountId) {
              const { label, role, workspacePath, targetIndex } = qrMetaRef.current
              const baseRows = rows
              const finalName = (label || '').trim() || defaultClawbotName()
              const nextRows = targetIndex != null
                ? baseRows.map((row, idx) => idx === targetIndex
                  ? { ...row, accountId: next.accountId, userId: next.userId || row.userId || '' }
                  : row)
                : [...baseRows, { name: finalName, mode: 'clawbot', role: role || 'chat', workspacePath: workspacePath || '', accountId: next.accountId, userId: next.userId || '' }]
              const saved = await run('/settings', { targets: serializeTargets(nextRows) }, t('已绑定并保存官方私聊通道', 'Official ClawBot channel bound and saved'))
              if (saved) {
                setDraft(null)
                setQr(null)
              }
              return
            }
            if (!next.done) timer = window.setTimeout(tick, next.needVerifyCode ? 2000 : 1200)
          } catch (failure) {
            if (!active.signal.aborted) setError(failure.message)
          }
        }
        timer = window.setTimeout(tick, 1200)
        return () => { active.abort(); window.clearTimeout(timer) }
      }, [qr?.sessionKey, qr?.done, qr?.needVerifyCode])

      const modeSelect = (value, onChange) => h('select', { 'aria-label': t('聊天模式', 'Chat mode'), value,
        onChange: (event) => onChange(event.target.value) },
      h('option', { value: 'group' }, t('群聊', 'Group')), h('option', { value: 'private' }, t('私聊', 'Private')))
      const modeBadge = (row) => row.mode === 'clawbot'
        ? (row.role === 'admin' ? t('官方私聊 · 管理员', 'ClawBot · Admin') : t('官方私聊', 'ClawBot'))
        : row.mode === 'private' ? t('私聊', 'Private') : t('群聊', 'Group')

      return h('section', { className: cls('card chat-config stack') },
        h('div', { className: cls('toolbar') }, title(t('聊天配置', 'Chat targets')), hint(targetCount + ' / 10')),
        !rows.length && hint(t('点击下方「扫码添加官方私聊」绑定微信对话', 'Click "Scan QR for ClawBot" below to bind a WeChat chat')),
        h('datalist', { id: P + 'workspaces' }, ...(status.workspaces || []).map((w) => h('option', { key: w.id, value: w.path }, w.title))),
        h('div', { className: cls('list') }, ...rows.map((row, index) => {
          const live = status.targets.find((item) => item.id === row.id)
          const isClawbot = row.mode === 'clawbot'
          const readyLabel = isClawbot
            ? (connectionLabel(live?.connection) || t('未就绪', 'Not ready'))
            : (live?.ready ? t('就绪', 'Ready') : t('未就绪', 'Not ready'))
          return h('div', { className: cls('list-row target-row'), key: row.id ?? index },
            row.editing ? actions(
              h('input', { 'aria-label': t('聊天名称', 'Chat name'), value: row.name, onChange: (event) => edit(index, { name: event.target.value }) }),
              isClawbot
                ? actions(
                  h('span', { className: cls('switch') },
                    h(Switch, { label: t('设为管理员', 'Set as admin'), checked: row.role === 'admin',
                      disabled: busy || !status.canEdit, onChange: (checked) => edit(index, { role: checked ? 'admin' : 'chat' }) }),
                    t('设为管理员（远程遥控）', 'Admin remote')),
                  row.role === 'admin' && h('input', {
                    list: P + 'workspaces',
                    placeholder: t('默认工作区路径（选填）', 'Default workspace path (optional)'),
                    value: row.workspacePath || '',
                    onChange: (event) => edit(index, { workspacePath: event.target.value }),
                  }))
                : actions(
                  modeSelect(row.mode, (value) => edit(index, { mode: value })),
                  h('input', { 'aria-label': t('显示名称', 'Display name'), placeholder: t('显示名称（可选）', 'Display name (optional)'),
                    value: row.displayName || '', onChange: (event) => edit(index, { displayName: event.target.value }) })))
              : h('div', { className: cls('target-name') },
                button((row.displayName || row.name) + '【' + modeBadge(row) + '】', () => select(row.id),
                  { disabled: !live, pressed: selected === row.id }),
                h('span', { className: cls('status'), 'data-ready': String(isClawbot ? live?.connection === 'receiving' : Boolean(live?.ready)) }, readyLabel),
                isClawbot && live?.role === 'admin' && hint(live.devMode ? t('开发者直连', 'Dev mode') : (live.windowActive ? t('24h 推送可用', '24h active') : t('发消息激活 24h 窗口', 'Msg to activate 24h')))),
            hint(t('待处理 ', 'Pending ') + (live?.pending ?? 0)),
            actions(
              isClawbot
                ? button(t('重新扫码', 'Rescan QR'), () => startQr(index), { disabled: busy || !status.canEdit })
                : button(t('准备窗口', 'Prepare window'), () => run('/window', { targetId: row.id }, t('窗口已就绪', 'Window ready')),
                  { disabled: !live || !status.connected || busy }),
              button(t('编辑', 'Edit'), () => edit(index, { editing: !row.editing }), { disabled: busy || !status.canEdit }),
              button(t('移除', 'Remove'), () => setDraft(rows.filter((_, i) => i !== index)), { disabled: busy || !status.canEdit })))
        })),
        h('div', { className: cls('toolbar') }, actions(
          showDesktopRpa && h('input', { 'aria-label': t('添加聊天', 'Add a chat'), placeholder: t('输入完整聊天名', 'Enter the full chat name'), value: name,
            onChange: (event) => setName(event.target.value) }),
          showDesktopRpa && modeSelect(mode, setMode),
          showDesktopRpa && button(t('添加', 'Add'), () => add([name.trim()]), { disabled: !name.trim() || rows.length >= 10 || busy || !status.canEdit }),
          showDesktopRpa && button(finding ? t('查找中…', 'Searching…') : t('查找微信聊天', 'Find WeChat chats'), find, { disabled: finding || busy || rows.length >= 10 || !status.canEdit }),
          button(t('扫码添加官方私聊', 'Scan QR for ClawBot'), () => startQr(null), { disabled: Boolean(qr && !qr.done) || targetCount >= 10 || busy || !status.canEdit, tone: 'primary' })),
        draft && actions(button(t('取消', 'Cancel'), () => { setDraft(null); setError('') }, { disabled: busy }),
          button(t('保存聊天', 'Save chats'), async () => {
            const result = await run('/settings', { targets: serializeTargets(rows) }, t('聊天配置已保存', 'Chat targets saved'))
            if (result) setDraft(null)
          }, { tone: 'primary', disabled: busy || !status.canEdit }))),
        qr && h('div', { className: cls('setting-block') },
          h('div', { className: cls('toolbar') },
            h('strong', null, qr.targetIndex != null ? t('重新扫码绑定官方私聊', 'Re-bind ClawBot QR') : t('微信扫码添加官方私聊（ClawBot）', 'Bind WeChat Official ClawBot')),
            actions(
              button(t('刷新二维码', 'Refresh QR'), () => startQr(qr.targetIndex), { disabled: busy }),
              button(t('取消扫码', 'Cancel'), cancelQr, { disabled: busy }))),
          qr.targetIndex == null && h('div', { className: cls('fields') },
            h('div', { className: cls('field') },
              h('label', null, t('对话名称', 'Chat display name')),
              h('input', {
                value: qr.label ?? '',
                placeholder: t('如：主人私聊', 'e.g. Personal ClawBot'),
                onChange: (event) => {
                  const nextLabel = event.target.value
                  qrMetaRef.current.label = nextLabel
                  setQr((prev) => (prev ? { ...prev, label: nextLabel } : prev))
                },
              })),
            h('div', { className: cls('field') },
              h('span', { className: cls('switch') },
                h(Switch, {
                  label: t('绑定为管理员', 'Bind as admin'),
                  checked: qr.role === 'admin',
                  disabled: busy || !status.canEdit,
                  onChange: (checked) => {
                    const nextRole = checked ? 'admin' : 'chat'
                    qrMetaRef.current.role = nextRole
                    setQr((prev) => (prev ? { ...prev, role: nextRole } : prev))
                  },
                }),
                t('绑定为管理员（远程遥控 DSH 与双向文件传输）', 'Bind as Admin (DSH remote control & files)')))),
          qr.qrImage && h('img', { src: qr.qrImage, alt: t('微信官方 ClawBot 登录二维码', 'WeChat ClawBot QR code'), style: { width: '188px', height: '188px', borderRadius: '8px', border: '1px solid var(--wb-border)' } }),
          h('p', { className: qr.status === 'error' ? cls('error') : cls('muted'), role: 'status' }, qr.message),
          qr.qrcodeUrl && hint(t('备用链接：', 'QR URL: ') + qr.qrcodeUrl),
          qr.needVerifyCode && actions(
            h('input', {
              'aria-label': t('手机微信配对码', 'WeChat verify code'),
              placeholder: t('输入手机显示的配对数字', 'Enter code shown on phone'),
              value: verifyCode,
              onChange: (event) => setVerifyCode(event.target.value),
            }),
            button(t('提交配对码', 'Submit code'), submitVerify, { tone: 'primary', disabled: !verifyCode.trim() || busy }))),
        results && h('div', { className: cls('target-candidates stack') },
          h('input', { 'aria-label': t('筛选候选聊天', 'Filter chats'), placeholder: t('搜索候选聊天', 'Search matches'), value: name,
            onChange: (event) => setName(event.target.value) }),
          h('div', { className: cls('candidate-list') }, ...results.filter((row) => row.name.includes(name)
            && !rows.some((saved) => saved.name === row.name)).map((row) => h('label', { key: row.name, className: cls('switch') },
            h('input', { type: 'checkbox', checked: matches.includes(row.name), onChange: (event) =>
              setMatches(event.target.checked ? [...matches, row.name] : matches.filter((value) => value !== row.name)) }), row.name))),
          actions(button(t('添加选中聊天', 'Add selected chats'), () => add(matches), { disabled: !matches.length || busy || !status.canEdit }),
            button(t('关闭', 'Close'), () => { setResults(null); setMatches([]) }))),
        error && h('p', { className: cls('error'), role: 'alert' }, error))
    }

    function DirectConnection({ targets }) {
      const ready = targets.filter((chat) => chat.connection === 'receiving').length
      const stale = targets.filter((chat) => chat.tokenStale).length
      const connected = targets.length > 0 && ready === targets.length
      const state = !targets.length ? t('待扫码绑定', 'Awaiting setup')
        : connected ? t('接收中', 'Receiving') : stale ? t('需要重新扫码', 'QR sign-in required')
          : targets.some((chat) => chat.connection === 'reconnecting') ? t('部分连接重试中', 'Some connections are retrying')
            : targets.some((chat) => chat.connection === 'connecting') ? t('连接中', 'Connecting')
              : ready ? t('部分接收中', 'Some channels receiving') : t('已停止', 'Stopped')
      const metrics = [[t('已绑定', 'Linked'), targets.length], [t('接收中', 'Receiving'), ready], [t('待重绑', 'Needs relinking'), stale]]
      return h('section', { className: cls('card overview-card') },
        h('div', { className: cls('toolbar overview-title') }, title(t('私聊连接', 'Private chat connection')),
          h('span', { className: cls('status'), 'data-ready': String(connected) }, state)),
        h('dl', { className: cls('metrics') }, ...metrics.map(([label, value]) =>
          h('div', { key: label }, h('dt', null, label), h('dd', null, value)))),
        (!targets.length || stale > 0) && hint(!targets.length
          ? t('在下方聊天配置扫码绑定微信。', 'Scan a QR code in Chat targets to link WeChat.')
          : t('可在下方聊天配置重新扫码。', 'Rescan the QR code for the affected chat below.')))
    }

    function Overview({ status, busy, run, selected, select, showDesktopRpa }) {
      const target = status.targets.find((item) => item.id === selected)
        ?? status.targets.find((item) => item.ready) ?? status.targets[0]
      const totals = [[t('今日收到', 'Received today'), status.totals.received],
        [t('发送提交', 'Submitted'), status.totals.submitted], [t('发送失败', 'Failed'), status.totals.failed],
        [t('结果未知', 'Unknown result'), status.totals.unknown ?? 0]]
      const recentTitle = t('最近发言', 'Recent sends')
      return h('div', { className: cls('grid') },
        h('section', { className: cls('card overview-card') },
          h('div', { className: cls('overview-title') }, title(t('运行概况', 'Activity overview'))),
          h('dl', { className: cls('metrics activity-metrics') }, ...totals.map(([label, value]) =>
            h('div', { key: label }, h('dt', null, label), h('dd', null, value)))),
          h('section', { className: cls('recent-sends') },
            h('h4', null, recentTitle),
            h('div', { className: cls('recent-scroll'), role: 'region', 'aria-label': recentTitle,
              tabIndex: status.recentSends.length ? 0 : undefined },
              !status.recentSends.length && hint(t('暂无发送记录', 'No recent sends')),
              ...status.recentSends.map((row, index) => h('div', { key: row.id || row.at + '-' + index, className: cls('send-item') },
                h('div', { className: cls('toolbar') }, h('strong', null, row.targetName),
                  actions(sendStatusLabel(row.status) && h('span', { className: cls('muted') }, sendStatusLabel(row.status)),
                    h('time', { dateTime: new Date(row.at).toISOString() }, new Date(row.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })))),
                row.thumbnail && h('img', { src: row.thumbnail, alt: row.content }),
                row.content && h('p', null, row.content)))))),
        showDesktopRpa ? h(Preview, {
            key: (target?.id ?? 'main') + ':' + status.connected,
            connected: status.connected,
            target,
            captureProtected: Boolean(status.settings?.captureProtected ?? status.captureProtected),
            windowCaptureProtected: target ? target.windowCaptureProtected === true : status.windowCaptureProtected === true,
            busy,
          }) : h(DirectConnection, { targets: status.targets }),
        h(Targets, { status, selected: target?.id, select, run, busy, showDesktopRpa }))
    }

    function PanelBody() {
      const [tab, setTab] = useState('overview')
      const [status, setStatus] = useState(null)
      const [loading, setLoading] = useState(false)
      const [operation, setOperation] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [drafts, setDrafts] = useState({})
      const [selectedTarget, setSelectedTarget] = useState(null)
      const [settingsSection, setSettingsSection] = useState('sources')

      useEffect(() => {
        if (!notice) return
        const timer = window.setTimeout(() => setNotice(''), 3500)
        return () => window.clearTimeout(timer)
      }, [notice])

      const refresh = async (signal, quiet = false) => {
        if (!quiet) setLoading(true)
        try {
          const result = await request('/status', { signal })
          if (!signal?.aborted) setStatus(result)
          return result
        } catch (failure) {
          if (!quiet && !signal?.aborted) setError(failure.message)
          return null
        } finally { if (!quiet && !signal?.aborted) setLoading(false) }
      }

      useEffect(() => {
        const active = new AbortController()
        refresh(active.signal)
        return () => active.abort()
      }, [])

      useEffect(() => {
        if (tab !== 'overview') return
        const active = new AbortController()
        let timer
        const tick = async () => {
          if (!document.hidden) await refresh(active.signal, true)
          if (!active.signal.aborted) timer = window.setTimeout(tick, 5000)
        }
        timer = window.setTimeout(tick, 5000)
        return () => { active.abort(); window.clearTimeout(timer) }
      }, [tab])

      const run = async (path, body, message) => {
        if (operation) return null
        setOperation(path)
        setError('')
        setNotice('')
        try {
          const result = await request(path, { body })
          const next = await refresh()
          const stopped = path === '/settings' && status.detector?.running && next?.detector?.running === false
          setNotice(stopped ? t('设置已保存，机器人已停止。', 'Settings saved. The bot stopped.') : message)
          return result
        } catch (failure) {
          setError(failure.message)
          return null
        } finally { setOperation('') }
      }

      const save = async (patch) => {
        const result = await run('/settings', patch, t('设置已保存', 'Settings saved'))
        if (result) setDrafts({})
      }
      const busy = Boolean(operation)
      const running = status?.detector?.running
      const showDesktopRpa = status?.settings?.desktopRpaEnabled === true
      const statusLabel = status
        ? running ? t('运行中', 'Running') : t('已停止', 'Stopped')
        : loading ? t('连接中', 'Connecting') : t('状态不可用', 'Status unavailable')
      const nav = [
        ['overview', t('概览', 'Overview')],
        ['settings', t('机器人设置', 'Bot settings')],
        ['activity', t('会话记忆', 'Conversation memory')],
      ]
      return h('div', { 'data-dsh-wechatbot': true },
        h('style', null, css),
        h('header', { className: cls('head') },
          h('div', { className: cls('heading') },
            h('h2', null, t('微信机器人', 'WeChat bot')),
            h('span', { className: cls('status'), 'data-running': String(Boolean(running)) }, statusLabel)),
          actions(
            button(t('刷新状态', 'Refresh status'), () => { setError(''); refresh() }, { disabled: loading || busy }),
            running && showDesktopRpa && !status.settings.captureProtected && button(t('立即巡检', 'Scan now'),
              () => run('/detector', { action: 'scan' }, t('巡检完成', 'Scan complete')),
              { disabled: busy || status.settings.ocrEnabled === false }),
            status && button(
              running ? t('停止', 'Stop') : t('启动', 'Start'),
              () => run('/detector', { action: running ? 'stop' : 'start' },
                running ? t('机器人已停止', 'Bot stopped') : t('机器人已启动', 'Bot started')),
              { disabled: busy || (!running && !(status.canStart ?? (status.targets.length && status.connected))), tone: running ? undefined : 'primary' }))),
        h('nav', { className: cls('nav'), 'aria-label': t('微信机器人面板', 'WeChat bot panel') },
          ...nav.map(([value, label]) => h('button', {
            key: value, type: 'button', 'aria-pressed': tab === value, onClick: () => setTab(value),
          }, label))),
        error && h('div', { className: cls('banner error'), role: 'alert' }, error),
        !error && !running && status?.settings?.autoStart && status.autoStartError && hint(status.autoStartError),
        notice && h('div', { className: cls('banner'), role: 'status' }, notice),
        status && tab === 'overview' && h(Overview, { status, busy, run, selected: selectedTarget, select: setSelectedTarget, showDesktopRpa }),
        status && tab === 'settings' && h(Settings, { status, onSave: save, run, busy, drafts, setDrafts, selectedTarget, section: settingsSection, setSection: setSettingsSection, showDesktopRpa }),
        status && tab === 'activity' && h(Activity, { run, busy }))
    }

    function Panel(props) {
      return props?.view === 'summary' ? null : h(PanelBody)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-wechatbot',
        }, Panel))
      },
    }
  },
})
