/**
 * Notification-source WeChat messages (macOS & Windows).
 *
 * macOS storage:
 *   ~/Library/Group Containers/group.com.apple.usernoted/db2/db
 *   Each `record.data` is a binary plist whose `req` dictionary holds titl/body/cate/iden.
 *
 * Windows storage:
 *   %LOCALAPPDATA%\Microsoft\Windows\Notifications\wpndatabase.db
 *   Each `Notification.Payload` is Toast XML whose `<text>` nodes hold title and body,
 *   linked to `NotificationHandler.PrimaryId` (`Weixin` / `WeChat`).
 */

import { existsSync, readdirSync, statSync, watch } from 'node:fs'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { parseBinaryPlist } from './bplist.js'

const execFileAsync = promisify(execFile)

export const NOTIFICATION_DB = process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db')
  : join(homedir(), 'Library/Group Containers/group.com.apple.usernoted/db2/db')

/** Apple epoch (2001-01-01) offset in seconds. */
const APPLE_EPOCH_OFFSET = 978307200

/** Windows FILETIME (1601-01-01) offset in 100-ns intervals. */
const WIN_FILETIME_EPOCH_TICKS = '116444736000000000'

const MAC_READER_SCRIPT = `
import sqlite3, plistlib, json, sys
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
db, app_id, limit, since = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4])
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
rows = con.execute(
    "SELECT rec_id, delivered_date, data FROM record "
    "WHERE app_id = ? AND delivered_date >= ? ORDER BY delivered_date DESC LIMIT ?",
    (app_id, since, limit),
).fetchall()
out = []
for rec_id, delivered, blob in rows:
    try:
        p = plistlib.loads(bytes(blob))
        req = p.get("req", {}) or {}
        subt = (req.get("subt") or "").strip()
        body = (req.get("body") or "").strip()
        if subt and not body:
            body = subt
        elif subt and ":" not in body and "：" not in body and not body.endswith("@了你"):
            body = f"{subt}: {body}"
        out.append({
            "recId": rec_id,
            "delivered": delivered + ${APPLE_EPOCH_OFFSET},
            "title": req.get("titl"),
            "body": body,
            "category": req.get("cate"),
            "identifier": req.get("iden"),
        })
    except Exception:
        continue
print(json.dumps(out, ensure_ascii=False))
`

const MAC_SNAPSHOT_SCRIPT = `
import sqlite3, json, sys
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
rows = con.execute(
    "SELECT rec_id FROM record WHERE app_id = ? ORDER BY delivered_date DESC LIMIT ?",
    (int(sys.argv[2]), int(sys.argv[3])),
).fetchall()
print(json.dumps([r[0] for r in rows]))
`

const MAC_APP_ID_SCRIPT = `
import sqlite3, sys
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
row = con.execute("SELECT app_id FROM app WHERE identifier = ?", (sys.argv[2],)).fetchone()
print(row[0] if row else "")
`

const WIN_HANDLER_FILTER = `
def is_wechat_handler(primary_id, wanted):
    s = (primary_id or "").lower()
    if not s:
        return False
    if wanted and wanted.lower() not in ("com.tencent.xinwechat", "weixin", "wechat"):
        return wanted.lower() in s
    if any(ex in s for ex in ("yourphone", "microsoftedge", "chrome", "firefox", "weixinshare", "mpkf.weixin")):
        return False
    return any(k in s for k in ("weixin", "wechat", "xinwechat"))
`

const WIN_READER_SCRIPT = `
import sqlite3, xml.etree.ElementTree as ET, json, sys
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
${WIN_HANDLER_FILTER}
db, wanted, limit, since_epoch = sys.argv[1], sys.argv[2], int(sys.argv[3]), float(sys.argv[4])
since_ft = int(since_epoch * 10000000) + ${WIN_FILETIME_EPOCH_TICKS}
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
handlers = [
    r[0] for r in con.execute("SELECT RecordId, PrimaryId FROM NotificationHandler").fetchall()
    if is_wechat_handler(r[1], wanted)
]
out = []
if handlers:
    q_marks = ",".join("?" for _ in handlers)
    rows = con.execute(
        f"SELECT Id, ArrivalTime, Type, Payload FROM Notification "
        f"WHERE HandlerId IN ({q_marks}) AND ArrivalTime >= ? "
        f"ORDER BY ArrivalTime DESC LIMIT ?",
        (*handlers, since_ft, limit),
    ).fetchall()
    for rec_id, arrival, ntype, payload in rows:
        try:
            xml_str = payload.decode("utf-8", "replace") if isinstance(payload, (bytes, bytearray)) else str(payload or "")
            if not xml_str.strip():
                continue
            root = ET.fromstring(xml_str)
            texts = [(el.text or "").strip() for el in root.iter("text")]
            texts = [t for t in texts if t]
            if not texts:
                continue
            title = texts[0]
            body = "\\n".join(texts[1:]) if len(texts) > 1 else ""
            delivered = (int(arrival) - ${WIN_FILETIME_EPOCH_TICKS}) / 10000000.0
            out.append({
                "recId": rec_id,
                "delivered": delivered,
                "title": title,
                "body": body,
                "category": ntype or "toast",
                "identifier": f"win-{rec_id}",
            })
        except Exception:
            continue
print(json.dumps(out, ensure_ascii=False))
`

const WIN_SNAPSHOT_SCRIPT = `
import sqlite3, json, sys
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
${WIN_HANDLER_FILTER}
db, wanted, limit = sys.argv[1], sys.argv[2], int(sys.argv[3])
con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
handlers = [
    r[0] for r in con.execute("SELECT RecordId, PrimaryId FROM NotificationHandler").fetchall()
    if is_wechat_handler(r[1], wanted)
]
if not handlers:
    print("[]")
else:
    q_marks = ",".join("?" for _ in handlers)
    rows = con.execute(
        f"SELECT Id FROM Notification WHERE HandlerId IN ({q_marks}) ORDER BY ArrivalTime DESC LIMIT ?",
        (*handlers, limit),
    ).fetchall()
    print(json.dumps([r[0] for r in rows]))
`

const WIN_APP_ID_SCRIPT = `
import sqlite3, sys
if hasattr(sys.stdout, "reconfigure"): sys.stdout.reconfigure(encoding="utf-8")
${WIN_HANDLER_FILTER}
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
handlers = [
    r[0] for r in con.execute("SELECT RecordId, PrimaryId FROM NotificationHandler").fetchall()
    if is_wechat_handler(r[1], sys.argv[2])
]
print(handlers[0] if handlers else "")
`

/**
 * Python is only an accelerator now.
 *
 * Every read below has a built-in Node path (node:sqlite), so a missing or
 * broken Python 3 degrades the source instead of disabling it.
 */
async function runPython(script, args, timeout = 12_000, bins = []) {
  let lastError
  for (const bin of bins) {
    try {
      return await execFileAsync(bin, ['-c', script, ...args], {
        timeout,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      })
    } catch (error) {
      lastError = error
      if (error.code !== 'ENOENT') throw error
    }
  }
  throw lastError ?? new Error('没有可用的 Python 3 可执行文件')
}

// -------------------------------------------------------- built-in readers
//
// node:sqlite only exists on newer Node, so it is imported lazily: the plugin
// must still load on a runtime that only has the Python path.

let sqliteModule
let sqliteFailure = null

async function loadSqlite() {
  if (sqliteModule !== undefined) return sqliteModule
  try {
    sqliteModule = await import('node:sqlite')
  } catch (error) {
    sqliteFailure = error
    sqliteModule = null
  }
  return sqliteModule
}

async function requireSqlite() {
  const module = await loadSqlite()
  if (!module?.DatabaseSync) {
    throw new Error('内置 SQLite 读取不可用（需要带 node:sqlite 的 Node.js）'
      + (sqliteFailure ? `：${sqliteFailure.message}` : ''))
  }
  return module.DatabaseSync
}

function openReadOnly(DatabaseSync, dbPath) {
  try {
    return new DatabaseSync(dbPath, { readOnly: true })
  } catch {
    // Older builds ignore the option; every statement below is a SELECT.
    return new DatabaseSync(dbPath)
  }
}

function queryRows(DatabaseSync, dbPath, sql, params, { bigInts = false } = {}) {
  const db = openReadOnly(DatabaseSync, dbPath)
  try {
    const statement = db.prepare(sql)
    // Windows arrival time is FILETIME ticks, well past Number.MAX_SAFE_INTEGER.
    if (bigInts && typeof statement.setReadBigInts === 'function') statement.setReadBigInts(true)
    return statement.all(...params)
  } finally {
    try { db.close() } catch { /* ignore */ }
  }
}

/** Same filter as the Python scripts: pick the handler WeChat posts through. */
function isWechatHandler(primaryId, wanted) {
  const value = String(primaryId || '').toLowerCase()
  if (!value) return false
  const target = String(wanted || '').toLowerCase()
  if (target && !['com.tencent.xinwechat', 'weixin', 'wechat'].includes(target)) return target.length > 0 && value.includes(target)
  if (['yourphone', 'microsoftedge', 'chrome', 'firefox', 'weixinshare', 'mpkf.weixin'].some((key) => value.includes(key))) return false
  return ['weixin', 'wechat', 'xinwechat'].some((key) => value.includes(key))
}

function decodeXmlEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Text nodes of a Toast payload, in document order (like Python's iter). */
function toastTexts(xml) {
  const out = []
  const pattern = /<text(?:\s[^>]*)?>([\s\S]*?)<\/text>/g
  let match
  while ((match = pattern.exec(xml)) !== null) {
    const value = decodeXmlEntities(match[1]).trim()
    if (value) out.push(value)
  }
  return out
}

function windowsHandlerIds(DatabaseSync, dbPath, appIdentifier) {
  const rows = queryRows(DatabaseSync, dbPath,
    'SELECT RecordId, PrimaryId FROM NotificationHandler', [], { bigInts: true })
  return rows
    .filter((row) => isWechatHandler(row.PrimaryId, appIdentifier))
    .map((row) => Number(row.RecordId))
}

function windowsNotifications(DatabaseSync, dbPath, { appIdentifier, limit, sinceSeconds }) {
  const handlers = windowsHandlerIds(DatabaseSync, dbPath, appIdentifier)
  if (!handlers.length) return []
  const marks = handlers.map(() => '?').join(',')
  const epoch = BigInt(WIN_FILETIME_EPOCH_TICKS)
  const sinceTicks = BigInt(Math.round((Date.now() / 1000 - sinceSeconds) * 10_000_000)) + epoch
  const rows = queryRows(
    DatabaseSync,
    dbPath,
    `SELECT Id, ArrivalTime, Type, Payload FROM Notification WHERE HandlerId IN (${marks})`
      + ' AND ArrivalTime >= ? ORDER BY ArrivalTime DESC LIMIT ?',
    [...handlers, sinceTicks, limit],
    { bigInts: true },
  )
  const out = []
  for (const row of rows) {
    try {
      const payload = row.Payload
      const xml = typeof payload === 'string' ? payload : Buffer.from(payload ?? []).toString('utf8')
      if (!xml.trim()) continue
      const texts = toastTexts(xml)
      if (!texts.length) continue
      const id = Number(row.Id)
      out.push({
        recId: id,
        delivered: Number(BigInt(row.ArrivalTime) - epoch) / 10_000_000,
        title: texts[0],
        body: texts.length > 1 ? texts.slice(1).join('\n') : '',
        category: row.Type || 'toast',
        identifier: `win-${id}`,
      })
    } catch {
      continue
    }
  }
  return out
}

function macNotifications(DatabaseSync, dbPath, { appId, limit, sinceSeconds }) {
  const since = Date.now() / 1000 - sinceSeconds - APPLE_EPOCH_OFFSET
  const rows = queryRows(
    DatabaseSync,
    dbPath,
    'SELECT rec_id, delivered_date, data FROM record WHERE app_id = ? AND delivered_date >= ?'
      + ' ORDER BY delivered_date DESC LIMIT ?',
    [appId, since, limit],
    { bigInts: true },
  )
  const out = []
  for (const row of rows) {
    try {
      const plist = parseBinaryPlist(Buffer.from(row.data ?? []))
      const req = plist?.req ?? {}
      out.push({
        recId: Number(row.rec_id),
        delivered: Number(row.delivered_date) + APPLE_EPOCH_OFFSET,
        title: req.titl ?? null,
        body: req.body ?? null,
        category: req.cate ?? null,
        identifier: req.iden ?? null,
      })
    } catch {
      continue
    }
  }
  return out
}

function builtinAppId(DatabaseSync, dbPath, { platform, appIdentifier }) {
  if (platform === 'win32') {
    const handlers = windowsHandlerIds(DatabaseSync, dbPath, appIdentifier)
    return handlers.length ? handlers[0] : ''
  }
  const rows = queryRows(DatabaseSync, dbPath, 'SELECT app_id FROM app WHERE identifier = ?', [appIdentifier], { bigInts: true })
  return rows.length ? Number(rows[0].app_id) : ''
}

function builtinSnapshot(DatabaseSync, dbPath, { platform, appId, appIdentifier, limit }) {
  if (platform === 'win32') {
    const handlers = windowsHandlerIds(DatabaseSync, dbPath, appIdentifier)
    if (!handlers.length) return []
    const marks = handlers.map(() => '?').join(',')
    const rows = queryRows(
      DatabaseSync,
      dbPath,
      `SELECT Id FROM Notification WHERE HandlerId IN (${marks}) ORDER BY ArrivalTime DESC LIMIT ?`,
      [...handlers, limit],
      { bigInts: true },
    )
    return rows.map((row) => Number(row.Id))
  }
  const rows = queryRows(
    DatabaseSync,
    dbPath,
    'SELECT rec_id FROM record WHERE app_id = ? ORDER BY delivered_date DESC LIMIT ?',
    [appId, limit],
    { bigInts: true },
  )
  return rows.map((row) => Number(row.rec_id))
}

/** Whether this process may attach a directory watcher. */
function canWatch(dir) {
  try {
    readdirSync(dir)
    return true
  } catch {
    return false
  }
}

/**
 * Split `sender: text`. WeChat also emits system-shaped notifications for
 * mentions, e.g. "张三在群聊中@了你" — those carry no message text, so the caller
 * knows to read the screen instead.
 */
export function splitNotificationBody(body) {
  const raw = String(body || '').trim()

  const mention = raw.match(/^(.{1,32}?)在群聊中@了你$/)
  if (mention) {
    return { sender: mention[1].trim(), content: '', isMention: true, needsOcr: true, mentionNotice: raw }
  }
  const atYou = raw.match(/^(.{1,32}?)[:：]?\s*@了你/)
  if (atYou) {
    return { sender: atYou[1].trim(), content: '', isMention: true, needsOcr: true, mentionNotice: raw }
  }

  // Strip WeChat unread count prefix like "[3条] 张三: 你好"
  const stripped = raw.replace(/^\[(\d+条?)\]\s*/, '')
  const idx = stripped.search(/[:：]/)
  if (idx <= 0 || idx > 32) return { sender: '', content: stripped, isMention: false }
  return {
    sender: stripped.slice(0, idx).trim(),
    content: stripped.slice(idx + 1).trim(),
    isMention: false,
  }
}

/**
 * True when the text addresses the bot by one of its aliases.
 */
export function mentionsBot(text, atKeywords = ['@豆包', '豆包']) {
  const raw = String(text || '')
  if (!raw) return false
  return atKeywords.some((kw) => {
    const token = String(kw)
    const alias = token.replace(/^@/, '')
    if (!alias) return false
    if (token.startsWith('@') && raw.includes(token)) return true
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[\\s@])${escaped}($|[\\s，。！？、,.!?])`).test(raw)
  })
}

export class MessageNotifier {
  /**
   * @param {object} options
   * @param {string} [options.dbPath]
   * @param {number} [options.appId]
   * @param {string} [options.appIdentifier]
   * @param {string} [options.platform]
   * @param {number} [options.debounceMs] coalesce bursts of writes
   * @param {'auto'|'python'|'node'} [options.backend] force a read path
   * @param {boolean} [options.python] false = never try Python (built-in only)
   * @param {string[]} [options.pythonBins] candidate interpreter names
   */
  constructor(options = {}) {
    this.platform = options.platform || process.platform
    this.dbPath = options.dbPath || (this.platform === 'win32'
      ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db')
      : join(homedir(), 'Library/Group Containers/group.com.apple.usernoted/db2/db'))
    this.appId = options.appId ?? 64
    this.appIdentifier = options.appIdentifier || (this.platform === 'win32' ? 'Weixin' : 'com.tencent.xinwechat')
    this.debounceMs = options.debounceMs ?? 250

    // Reading the store no longer needs Python: it is an optional accelerator.
    this.backend = options.backend === 'python' || options.backend === 'node' ? options.backend : 'auto'
    this.pythonBins = Array.isArray(options.pythonBins) && options.pythonBins.length
      ? options.pythonBins.map(String)
      : (this.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'])
    const pythonOff = /^(0|false|off|no)$/i.test(String(process.env.DSH_WECHATBOT_NOTIFIER_PYTHON ?? ''))
    this.pythonAllowed = this.backend !== 'node' && options.python !== false && !pythonOff
    /** null = not tried yet, true = worked, false = unavailable. */
    this.pythonUsable = this.pythonAllowed ? null : false
    this.backendUsed = null
    this.pythonError = null
    this.warning = null
    this.warned = false

    this.watcher = null
    this.interval = null
    this.timer = null
    this.mode = null
    this.checking = false
    this.pendingCheck = false
    this.lastDbStamp = ''
    this.lastForcedCheckAt = 0
    this.listeners = new Set()
    this.lastSnapshot = null
    this.stats = { checks: 0, fired: 0, lastFireAt: null, lastError: null, warning: null }
  }

  dbStamp() {
    const parts = []
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        const st = statSync(`${this.dbPath}${suffix}`)
        parts.push(`${st.mtimeMs}:${st.size}`)
      } catch {
        parts.push('-')
      }
    }
    return parts.join('|')
  }

  get available() {
    if (this.platform !== 'darwin' && this.platform !== 'win32') return false
    try {
      if (this.platform === 'win32') return existsSync(this.dbPath)
      readdirSync(dirname(this.dbPath))
      return true
    } catch {
      return false
    }
  }

  /**
   * Report which read path is in use, so the panel and `wechat_status` can show
   * a degraded notification source instead of claiming everything is fine.
   */
  describe() {
    return {
      available: this.available,
      backend: this.backendUsed || (this.pythonAllowed ? 'python' : 'node'),
      python: this.pythonAllowed
        ? (this.pythonUsable === false ? 'unavailable' : this.pythonUsable === true ? 'used' : 'unknown')
        : 'disabled',
      warning: this.warning,
      lastError: this.stats.lastError,
    }
  }

  warnDegraded(error) {
    if (this.warned) return
    this.warned = true
    const missing = error?.code === 'ENOENT' || /ENOENT|not found|cannot find/i.test(String(error?.message || ''))
    const reason = missing
      ? `未找到本机 Python 3（尝试过 ${this.pythonBins.join(' / ')}）`
      : `Python 3 调用失败（${error?.message || error}）`
    this.warning = `${reason}，通知源已降级为内置 Node SQLite 读取，功能不受影响`
    this.stats.warning = this.warning
    console.warn(`[dsh-wechatbot] ${this.warning}`)
  }

  /**
   * Try the accelerator first, then the built-in reader. Python failing for
   * any reason is a downgrade, not a dead source — but it is never silent.
   */
  async withFallback(python, builtin) {
    if (this.pythonAllowed && this.pythonUsable !== false) {
      try {
        const value = await python()
        this.pythonUsable = true
        this.backendUsed = 'python'
        return value
      } catch (error) {
        this.pythonUsable = false
        this.pythonError = error
        this.warnDegraded(error)
      }
    }
    this.backendUsed = 'node'
    try {
      return await builtin()
    } catch (error) {
      const reasons = [
        this.pythonError ? `Python 3：${this.pythonError.message}` : '未使用 Python 3',
        `内置读取：${error.message}`,
      ]
      this.stats.lastError = reasons.join('；')
      throw new Error(`通知源不可用（${reasons.join('；')}）`)
    }
  }

  withPython(script, args, timeout) {
    return runPython(script, args, timeout, this.pythonBins)
  }

  async resolveAppId() {
    try {
      const raw = await this.withFallback(
        () => this.withPython(
          this.platform === 'win32' ? WIN_APP_ID_SCRIPT : MAC_APP_ID_SCRIPT,
          [this.dbPath, this.appIdentifier],
          10_000,
        ).then((result) => result.stdout),
        async () => {
          const DatabaseSync = await requireSqlite()
          return builtinAppId(DatabaseSync, this.dbPath, { platform: this.platform, appIdentifier: this.appIdentifier })
        },
      )
      const trimmed = String(raw ?? '').trim()
      if (trimmed) {
        const id = Number(trimmed)
        if (Number.isFinite(id)) this.appId = id
      }
    } catch { /* keep the configured id */ }
    return this.appId
  }

  /** Recent messages, newest first. */
  async read({ limit = 50, sinceSeconds = 3600 } = {}) {
    if (!this.available) return []
    const rows = await this.withFallback(
      async () => {
        const sinceEpoch = Date.now() / 1000 - sinceSeconds
        const script = this.platform === 'win32' ? WIN_READER_SCRIPT : MAC_READER_SCRIPT
        const args = this.platform === 'win32'
          ? [this.dbPath, this.appIdentifier, String(limit), String(sinceEpoch)]
          : [this.dbPath, String(this.appId), String(limit), String(sinceEpoch - APPLE_EPOCH_OFFSET)]
        const { stdout } = await this.withPython(script, args, 15_000)
        try {
          const parsed = JSON.parse(String(stdout).trim() || '[]')
          return Array.isArray(parsed) ? parsed : []
        } catch {
          return []
        }
      },
      async () => {
        const DatabaseSync = await requireSqlite()
        const options = {
          platform: this.platform,
          appId: this.appId,
          appIdentifier: this.appIdentifier,
          limit,
          sinceSeconds,
        }
        return this.platform === 'win32'
          ? windowsNotifications(DatabaseSync, this.dbPath, options)
          : macNotifications(DatabaseSync, this.dbPath, options)
      },
    )
    return rows.map((row) => {
      const { sender, content, isMention, needsOcr, mentionNotice } = splitNotificationBody(row.body)
      return {
        groupName: row.title || '',
        sender,
        content,
        isAtMe: isMention === true,
        needsOcr: needsOcr === true,
        mentionNotice: mentionNotice || undefined,
        deliveredAt: Math.round(row.delivered * 1000),
        notificationId: row.identifier || `rec-${row.recId}`,
        category: row.category || '',
        fingerprint: createHash('md5')
          .update(`${row.identifier || row.recId}::${sender}::${content}`)
          .digest('hex'),
      }
    })
  }

  /** Newest record ids. */
  async readSnapshot(limit = 8) {
    if (!this.available) return []
    const ids = await this.withFallback(
      async () => {
        const script = this.platform === 'win32' ? WIN_SNAPSHOT_SCRIPT : MAC_SNAPSHOT_SCRIPT
        const keyArg = this.platform === 'win32' ? this.appIdentifier : String(this.appId)
        const { stdout } = await this.withPython(script, [this.dbPath, keyArg, String(limit)], 10_000)
        try {
          const parsed = JSON.parse(String(stdout).trim() || '[]')
          return Array.isArray(parsed) ? parsed : []
        } catch {
          return []
        }
      },
      async () => {
        const DatabaseSync = await requireSqlite()
        return builtinSnapshot(DatabaseSync, this.dbPath, {
          platform: this.platform,
          appId: this.appId,
          appIdentifier: this.appIdentifier,
          limit,
        })
      },
    )
    return Array.isArray(ids) ? ids : []
  }

  onMessage(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async check({ force = false } = {}) {
    if (this.checking) {
      if (force) this.pendingCheck = true
      return
    }
    const now = Date.now()
    const stamp = this.dbStamp()
    if (!force && this.lastSnapshot !== null && stamp === this.lastDbStamp && now - this.lastForcedCheckAt < 12_000) {
      return
    }

    this.checking = true
    this.stats.checks += 1
    try {
      let snapshot
      try {
        snapshot = await this.readSnapshot()
        this.lastDbStamp = stamp
        this.lastForcedCheckAt = Date.now()
      } catch (error) {
        this.stats.lastError = error.message
        return
      }
      if (this.lastSnapshot === null) {
        this.lastSnapshot = snapshot
        return
      }
      const previous = new Set(this.lastSnapshot)
      const added = snapshot.filter((id) => !previous.has(id))
      this.lastSnapshot = snapshot
      if (added.length === 0) return

      this.stats.fired += 1
      this.stats.lastFireAt = Date.now()
      for (const listener of this.listeners) {
        try {
          await listener({ addedRecordIds: added })
        } catch (error) {
          this.stats.lastError = error.message
        }
      }
    } finally {
      this.checking = false
      if (this.pendingCheck) {
        this.pendingCheck = false
        this.schedule()
      }
    }
  }

  schedule() {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.check({ force: true }).catch(() => {})
    }, this.debounceMs)
    this.timer.unref?.()
  }

  /**
   * Start watching + polling.
   *
   * On macOS, `~/Library/Group Containers/group.com.apple.usernoted/db2` is TCC-
   * protected: `fs.watch` attaches without error, yet FSEvents delivers zero
   * callbacks while `db-wal` keeps growing. Always run lightweight `statSync`-gated
   * polling alongside `fs.watch` so `watch` acts only as a low-latency hint.
   */
  start(intervalMs = 2000) {
    if (this.watcher || this.interval) return
    if (!this.available) {
      this.stats.lastError = 'notification store not readable from this process'
      return
    }
    this.lastSnapshot = null
    this.lastDbStamp = ''
    this.lastForcedCheckAt = 0
    const dir = dirname(this.dbPath)
    const dbBase = basename(this.dbPath)

    if (canWatch(dir)) {
      try {
        this.watcher = watch(dir, { persistent: true }, (_event, filename) => {
          if (filename) {
            const changed = String(filename)
            if (changed !== dbBase && !changed.startsWith(`${dbBase}-`)) return
          }
          this.schedule()
        })
        this.watcher.on('error', () => {
          try { this.watcher?.close() } catch { /* ignore */ }
          this.watcher = null
          if (this.interval) this.mode = 'poll'
        })
      } catch {
        this.watcher = null
      }
    }

    this.startPolling(intervalMs)
    this.mode = this.watcher ? 'watch+poll' : 'poll'
  }

  startPolling(intervalMs = 2000) {
    if (this.interval) return
    this.check({ force: true }).catch(() => {})
    this.interval = setInterval(() => {
      this.check().catch(() => {})
    }, intervalMs)
    this.interval.unref?.()
    if (!this.mode) this.mode = 'poll'
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval)
      this.interval = null
    }
    if (this.watcher) {
      try { this.watcher.close() } catch { /* ignore */ }
      this.watcher = null
    }
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.mode = null
  }
}
