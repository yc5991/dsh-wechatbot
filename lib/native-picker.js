import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { promisify } from 'node:util'
import { stickerPointInside } from './stickers.js'

const helper = 'native-sticker-v5'
const binary = join(tmpdir(), 'dsh-wechatbot-' + helper)
const capture = promisify(execFile)
const screenPoint = (frame, point) => ({ x: frame.x + point.x, y: frame.y + point.y })
const localPoint = (frame, point) => ({ x: point.x - frame.x, y: point.y - frame.y })

export class NativeStickerPicker {
  constructor(client) {
    this.client = client
  }

  async helper(...args) {
    if (typeof this.client.runStickerHelper === 'function') return this.client.runStickerHelper(...args)
    return JSON.parse(await this.client.runHelper(binary, helper, args.map(String)))
  }

  async prepareHelper() {
    if (typeof this.client.prepareStickerHelper === 'function') return this.client.prepareStickerHelper()
    await this.client.compileHelper(binary, readFileSync(new URL('./sticker-vision.swift', import.meta.url), 'utf8'), helper)
  }

  async detachedChat() {
    const target = await this.client.getChatWindow({ detachedOnly: true })
    if (!target?.id || !this.client.layoutOf(target).detached) {
      throw new Error('请在微信中打开目标聊天的独立窗口')
    }
    return target
  }

  async cursorPoint({ countdown = 3000 } = {}) {
    await this.prepareHelper()
    await pause(countdown)
    const target = await this.detachedChat()
    await this.client.assertFrontChat(target)
    const { x, y } = await this.helper('sticker-cursor')
    const point = { x: Math.round(x - target.x), y: Math.round(y - target.y) }
    if (!stickerPointInside(target, point)) throw new Error('请将鼠标留在目标聊天窗口上')
    await this.client.assertFrontChat(target)
    return { ...point, width: target.width, height: target.height }
  }

  async act(target, point, scroll, exactWindow = false) {
    const args = [target.id, target.x, target.y, target.width, target.height, point.x, point.y, target.title.trim()]
    const result = scroll === undefined ? await this.helper(exactWindow ? 'toolbar-click' : 'click', ...args)
      : await this.helper('scroll', ...args, scroll)
    if (!result.acted) throw new Error('微信窗口失去焦点或表情面板超出窗口，请重试')
  }

  async captureFailure() {
    const permission = await this.helper('permission').catch(() => null)
    return new Error(permission?.screenRecording === false
      ? 'DSH 缺少屏幕录制权限，请在系统设置的「录屏与系统录音」中授权后重试。'
      : 'macOS 未能截取微信画面，请保持目标独立窗口完整可见后重试。')
  }

  async assertCaptureTarget(target) {
    await this.client.assertFrontChat(target)
    const current = await this.detachedChat()
    if (current.id !== target.id || ['x', 'y', 'width', 'height'].some((key) => target[key] !== current[key])) {
      throw new Error('微信窗口位置已变化，请重新获取收藏首屏')
    }
    if (this.client.isCaptureProtected?.(current)) throw new Error('当前微信窗口无法截图，请关闭防截屏模式或手动校准')
  }

  captureImage(args) {
    return capture('screencapture', args, { timeout: 6000 })
  }

  async snapshot(target, region, path) {
    await this.assertCaptureTarget(target)
    let viaRegion = true
    if (region && typeof this.client.captureRectToFile === 'function') {
      await this.client.captureRectToFile(region, path)
    } else if (!region && typeof this.client.captureWindowToFile === 'function') {
      viaRegion = Boolean((await this.client.captureWindowToFile(target, path)).viaRegion)
    } else {
      if (!region) viaRegion = !await this.captureImage(['-x', '-o', '-l', String(target.id), path]).then(() => true, () => false)
      if (viaRegion) {
        await this.assertCaptureTarget(target)
        const frame = region ?? target
        const rect = [frame.x, frame.y, frame.width, frame.height].join(',')
        try { await this.captureImage(['-x', '-R', rect, path]) } catch { throw await this.captureFailure() }
      }
    }
    await this.assertCaptureTarget(target)
    return { viaRegion }
  }

  async collectFirstPage() {
    const target = await this.detachedChat()
    if (this.client.isCaptureProtected?.(target)) throw new Error('当前微信窗口无法截图，请关闭防截屏模式或手动校准')
    await this.prepareHelper()
    await this.client.activateApp(target)
    const dir = mkdtempSync(join(tmpdir(), 'dsh-wechatbot-stickers-'))
    let toolbar
    let opened = false
    try {
      const windowImage = join(dir, 'window.png')
      const { viaRegion } = await this.snapshot(target, null, windowImage)
      const button = await this.helper('toolbar', windowImage, target.width, target.height, 15, 54, target.height - 74, target.height - 13)
      if (!button.found) throw new Error('未识别到表情按钮，请保持目标独立聊天窗口完整可见')
      toolbar = screenPoint(target, button)
      const x = Math.max(target.x, toolbar.x - 32)
      const y = Math.max(target.y, toolbar.y - 500)
      const frame = { x, y, width: Math.min(490, target.x + target.width - x), height: toolbar.y - y - 9 }
      if (frame.width < 466 || frame.height < 455) throw new Error('微信表情面板空间不足，请放大聊天窗口')
      const path = join(dir, 'picker.png')
      const heartX = toolbar.x - frame.x + 104
      const heartY = toolbar.y - frame.y - 41
      const findFavorites = async () => {
        await this.snapshot(target, frame, path)
        return this.helper('favorites', path, frame.width, frame.height, heartX - 21, heartX + 21, heartY - 25, heartY + 20)
      }
      let heart = await findFavorites()
      if (!heart.found) {
        await this.act(target, toolbar, undefined, viaRegion && !this.client.runStickerHelper)
        opened = true
        await pause(270)
        heart = await findFavorites()
      }
      if (!heart.found) throw new Error('未识别到微信表情面板的收藏标签')
      opened = true
      const favorites = screenPoint(frame, heart)
      const first = screenPoint(frame, { x: heart.x - 77, y: heart.y - 386 })
      await this.act(target, favorites)
      await pause(180)
      await this.act(target, first, 4800)
      await pause(230)
      await this.snapshot(target, frame, path)
      const { cells = [] } = await this.helper('grid', path, frame.width, frame.height, heart.x, heart.y)
      const spacing = 88
      const layout = { width: target.width, height: target.height, spacing, toolbar: localPoint(target, toolbar),
        favorites: localPoint(target, favorites), first: localPoint(target, first) }
      const items = cells.flatMap(({ x, y, ...cell }) => {
        const point = screenPoint(frame, { x, y })
        const column = Math.round((point.x - first.x) / spacing)
        const row = Math.round((point.y - first.y) / spacing)
        const position = localPoint(target, point)
        if (column < 0 || column >= 5 || row < 0 || row >= 5 || !stickerPointInside(layout, position)
          || Math.abs(point.y - first.y - row * spacing) > 18) return []
        return [{ ...cell, position, slot: row * 5 + column + 1 }]
      })
      if (!items.length) throw new Error('收藏首屏未识别到表情，现有表情库已保留')
      return { items, layout, complete: true }
    } finally {
      if (opened) await this.act(target, toolbar).catch(() => {})
      rmSync(dir, { recursive: true, force: true })
    }
  }

  async send(sticker, { layout, beforeSubmit } = {}) {
    if (!layout || ![layout.toolbar, layout.favorites, layout.first, sticker.position].every((point) => stickerPointInside(layout, point))) {
      throw new Error('请先校准收藏首屏')
    }
    const target = await this.detachedChat()
    if (target.width !== layout.width || target.height !== layout.height) {
      throw new Error('微信窗口尺寸和校准时不同，请恢复原尺寸或刷新收藏首屏')
    }
    await this.prepareHelper()
    await this.client.activateApp(target)
    await this.client.assertFrontChat(target)
    const toolbar = screenPoint(target, layout.toolbar)
    // A click below the picker closes a panel that was left open, so the
    // toolbar click always opens it instead of toggling it closed.
    await this.act(target, screenPoint(target, { x: Math.floor(target.width * 0.35),
      y: Math.floor((layout.toolbar.y + target.height) / 2) }))
    await this.act(target, toolbar)
    try {
      await pause(190)
      await this.act(target, screenPoint(target, layout.favorites))
      await pause(115)
      await this.act(target, screenPoint(target, layout.first), 4800)
      await pause(125)
      await beforeSubmit?.()
    } catch (error) {
      await this.act(target, toolbar).catch(() => {})
      throw error
    }

    // A favorites tile submits on click. Never repeat this action automatically.
    await this.act(target, screenPoint(target, sticker.position))
    return { submitted: true, id: sticker.id, kind: 'native-sticker' }
  }
}
