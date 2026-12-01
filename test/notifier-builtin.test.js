import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { MessageNotifier } from '../lib/notifier.js'

// The built-in reader needs node:sqlite; on older runtimes the Python path is
// the only option and these cases cannot build their fixture databases.
const sqlite = await import('node:sqlite').catch(() => null)

/** A name that cannot resolve, so "Python is missing" is reproduced for real. */
const MISSING_PYTHON = ['dsh-wechatbot-python-does-not-exist']

const WIN_FILETIME_EPOCH_TICKS = 116444736000000000n

/** Binary plist as stored by macOS in `record.data` (title / body / category / iden). */
const MAC_RECORD_PLIST = Buffer.from(
  'YnBsaXN0MDDSAQIDBFNhcHBTcmVxXxAVY29tLnRlbmNlbnQueGlud2VjaGF01gUGBwgJCgsMDQ4PEFRib2R5VGNhdGVVZmxhZ3NUaWRlblRzdWJ0VHRpdGxvEBEAWwAyZ2EAXQAgXyBOCQA6ACBPYFl9VEAAIABbX657EQBdXxAPY29tLmFwcGxlLlVJS2l0EAFfECRCMUYwQzBERS0wMDAwLTQwMDAtODAwMC0wMDAwMDAwMDAwMDEAZWg4X8NfAFPRf6QIDREVLTo/REpPVFl+kJK5ugAAAAAAAAEBAAAAAAAAABEAAAAAAAAAAAAAAAAAAADF',
  'base64',
)

function createWindowsStore(dbPath, nowTicks) {
  const db = new sqlite.DatabaseSync(dbPath)
  try {
    db.exec('CREATE TABLE NotificationHandler (RecordId INTEGER PRIMARY KEY, PrimaryId TEXT)')
    db.exec('CREATE TABLE Notification ([Order] INTEGER PRIMARY KEY, Id INTEGER, HandlerId INTEGER, '
      + 'Type TEXT, Payload BLOB, ArrivalTime INTEGER)')
    db.prepare('INSERT INTO NotificationHandler VALUES (?, ?)').run(10, 'Tencent.Weixin.Desktop')
    db.prepare('INSERT INTO NotificationHandler VALUES (?, ?)')
      .run(11, 'Microsoft.YourPhone_8wekyb3d8bbwe!YourPhoneNotifications_com.tencent.xin')
    const insert = db.prepare('INSERT INTO Notification VALUES (?, ?, ?, ?, ?, ?)')
    const toast = (title, body) => Buffer.from(
      `<toast><visual><binding template="ToastGeneric"><text>${title}</text><text>${body}</text></binding></visual></toast>`,
      'utf8',
    )
    insert.run(1, 501, 10, 'toast', toast('核心开发群', '[2条] 张三: 内置路径消息'), nowTicks)
    insert.run(2, 502, 10, 'toast', toast('核心开发群', '李四在群聊中@了你'), nowTicks + 10_000_000n)
    insert.run(3, 503, 11, 'toast', toast('手机同步群', '王五: 不该被读取'), nowTicks + 20_000_000n)
  } finally {
    db.close()
  }
}

function captureWarnings(t) {
  const warnings = []
  const original = console.warn
  console.warn = (...args) => { warnings.push(args.join(' ')) }
  t.after(() => { console.warn = original })
  return warnings
}

test('Windows MessageNotifier reads the store without Python and warns once about the downgrade', {
  skip: sqlite ? false : 'node:sqlite is not available on this runtime',
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-win-notifier-builtin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'wpndatabase.db')
  const nowTicks = BigInt(Math.round((Date.now() / 1000) * 10_000_000)) + WIN_FILETIME_EPOCH_TICKS
  createWindowsStore(dbPath, nowTicks)

  const warnings = captureWarnings(t)
  const notifier = new MessageNotifier({ dbPath, platform: 'win32', pythonBins: MISSING_PYTHON })
  assert.equal(notifier.available, true)

  assert.equal(await notifier.resolveAppId(), 10)
  assert.deepEqual(await notifier.readSnapshot(), [502, 501])

  const messages = await notifier.read({ limit: 10, sinceSeconds: 600 })
  assert.equal(messages.length, 2)
  assert.equal(messages[0].groupName, '核心开发群')
  assert.equal(messages[0].sender, '李四')
  assert.equal(messages[0].isAtMe, true)
  assert.equal(messages[0].needsOcr, true)
  assert.equal(messages[1].sender, '张三')
  assert.equal(messages[1].content, '内置路径消息')

  assert.equal(notifier.describe().backend, 'node')
  assert.equal(notifier.describe().python, 'unavailable')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /Python 3/)
  assert.match(warnings[0], /内置 Node SQLite/)

  // The downgrade is reported once, not on every poll.
  await notifier.readSnapshot()
  await notifier.read({ limit: 10, sinceSeconds: 600 })
  assert.equal(warnings.length, 1)
})

test('macOS MessageNotifier parses binary plist records without Python', {
  skip: sqlite ? false : 'node:sqlite is not available on this runtime',
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-mac-notifier-builtin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const dbPath = join(dir, 'db')

  const db = new sqlite.DatabaseSync(dbPath)
  try {
    db.exec('CREATE TABLE app (app_id INTEGER PRIMARY KEY, identifier TEXT)')
    db.exec('CREATE TABLE record (rec_id INTEGER PRIMARY KEY, app_id INTEGER, delivered_date REAL, data BLOB)')
    db.prepare('INSERT INTO app VALUES (?, ?)').run(64, 'com.tencent.xinwechat')
    db.prepare('INSERT INTO record VALUES (?, ?, ?, ?)')
      .run(7, 64, Date.now() / 1000 - 5 - 978307200, MAC_RECORD_PLIST)
  } finally {
    db.close()
  }

  const warnings = captureWarnings(t)
  const notifier = new MessageNotifier({ dbPath, platform: 'darwin', appId: 64, pythonBins: MISSING_PYTHON })
  assert.equal(notifier.available, true)

  assert.deepEqual(await notifier.readSnapshot(5), [7])
  const messages = await notifier.read({ limit: 5, sinceSeconds: 600 })
  assert.equal(messages.length, 1)
  assert.equal(messages[0].groupName, '核心开发群')
  assert.equal(messages[0].sender, '张三')
  assert.equal(messages[0].content, '你好呀 [微笑]')
  assert.equal(messages[0].notificationId, 'B1F0C0DE-0000-4000-8000-000000000001')
  assert.equal(messages[0].category, 'com.apple.UIKit')
  assert.ok(Math.abs(messages[0].deliveredAt - Date.now()) < 60_000)
  assert.equal(warnings.length, 1)
})
