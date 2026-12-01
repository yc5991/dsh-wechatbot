import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const MEMORY_FILE_BYTES = 16 * 1024
export const MEMORY_PROMPT_CHARS = 1200

const day = 86_400_000
const headings = { main: '印象与经验', agreements: '长期约定', work: '工作相关', recent: '最近聊过' }
const chatSections = ['agreements', 'work', 'recent']
const entryLength = { main: 220, agreements: 350, work: 350, recent: 380 }
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const commonWords = new Set(['之前', '上次', '刚才', '目前', '现在', '一下', '继续', '这个', '那个', '怎么样', '什么'])

const chars = (value) => [...value].length
const clean = (value) => String(value || '').replace(/\s+/gu, ' ').trim()
const keyOf = (value) => createHash('sha256').update(clean(value)).digest('hex').slice(0, 20)
const keywords = (value) => new Set([...segmenter.segment(clean(value).toLowerCase())]
  .filter(({ isWordLike, segment }) => isWordLike && chars(segment) >= 2 && !commonWords.has(segment))
  .map(({ segment }) => segment))

function parse(text, sections) {
  const notes = Object.fromEntries(sections.map((section) => [section, []]))
  let section
  for (const line of text.split(/\r?\n/)) {
    if (/^#/u.test(line)) {
      section = sections.find((key) => line.trim() === '## ' + headings[key])
      continue
    }
    if (!section || !line.startsWith('- ')) continue
    const match = /^- (.+?)(?: <!-- wb:([A-Za-z0-9_-]+) -->)?$/u.exec(line)
    if (!match || (line.includes('<!-- wb:') && !match[2])) continue
    let meta = {}
    if (match[2]) {
      try { meta = JSON.parse(Buffer.from(match[2], 'base64url').toString('utf8')) } catch { continue }
      if (!meta || typeof meta !== 'object' || !/^[a-f0-9]{20}$/u.test(meta.id || '')) continue
      if (section === 'main' && meta.chatId && !/^[a-f0-9]{20}$/u.test(meta.chatId)) continue
    }
    notes[section].push({
      id: meta.id || keyOf(match[1]), at: Number(meta.at) || 0,
      text: match[1], ...(meta.closed ? { closed: true } : {}),
      ...(section === 'main' && meta.chatId ? { chatId: meta.chatId } : {}),
    })
  }
  return notes
}

function render(notes) {
  const all = Object.entries(notes)
  const blocks = all.map(([section, entries]) => {
    const items = entries.map(({ text, ...meta }) => '- ' + text
      + ' <!-- wb:' + Buffer.from(JSON.stringify(meta), 'utf8').toString('base64url') + ' -->')
    return ['## ' + headings[section], ...items].join('\n')
  })
  return (all[0][0] === 'main' ? '# 主记忆' : '# 聊天记忆') + '\n\n' + blocks.join('\n\n') + '\n'
}

function read(path, sections) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return parse('', sections)
  if (!stat.isFile() || stat.size > MEMORY_FILE_BYTES) throw new Error('记忆文件必须小于等于 16 KiB')
  return parse(readFileSync(path, 'utf8'), sections)
}

function write(path, notes) {
  const text = render(notes)
  if (Buffer.byteLength(text) > MEMORY_FILE_BYTES) throw new Error('记忆已满，请先整理现有条目')
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 })
    renameSync(temp, path)
  } finally { rmSync(temp, { force: true }) }
}

function prune(notes, now) {
  notes.recent = notes.recent.filter((entry) => entry.at >= now - 7 * day).slice(0, 8)
  const open = notes.work.filter((entry) => !entry.closed)
  const closed = notes.work.filter((entry) => entry.closed && entry.at >= now - 90 * day)
  notes.work = [...open, ...closed.slice(0, Math.max(0, 12 - open.length))]
  while (Buffer.byteLength(render(notes)) > MEMORY_FILE_BYTES) {
    if (notes.recent.length) notes.recent.pop()
    else if (notes.work.at(-1)?.closed) notes.work.pop()
    else break
  }
}

function upsert(entries, entry) {
  return [entry, ...entries.filter((row) => row.id !== entry.id)].sort((a, b) => b.at - a.at)
}

export class MemoryStore {
  constructor({ agentDir, dataDir, now = Date.now }) {
    this.path = join(agentDir, 'MEMORY.md')
    this.chatDir = join(dataDir, 'memory')
    this.now = now
  }

  chatPath(chatId) {
    if (!/^[a-f0-9]{20}$/u.test(chatId)) throw new Error('无效的聊天记忆 ID')
    return join(this.chatDir, chatId + '.md')
  }

  ensure(chatIds = []) {
    if (!lstatSync(this.path, { throwIfNoEntry: false })) write(this.path, { main: [] })
    for (const chatId of chatIds) {
      const path = this.chatPath(chatId)
      if (!lstatSync(path, { throwIfNoEntry: false })) write(path, read(path, chatSections))
    }
  }

  maintain(chatIds) {
    for (const chatId of chatIds) {
      const path = this.chatPath(chatId)
      const notes = read(path, chatSections)
      const before = JSON.stringify(notes)
      prune(notes, this.now())
      if (JSON.stringify(notes) !== before) write(path, notes)
    }
  }

  readChat(chatId) {
    const notes = read(this.chatPath(chatId), chatSections)
    prune(notes, this.now())
    return notes
  }

  chatDocument(chatId) {
    return render(this.readChat(chatId)).replace(/ <!-- wb:[A-Za-z0-9_-]+ -->$/gmu, '')
  }

  clearChat(chatId) {
    const path = this.chatPath(chatId)
    read(path, chatSections)
    write(path, parse('', chatSections))
  }

  readMain(chatId) {
    return read(this.path, ['main']).main.filter((row) => !row.chatId || row.chatId === chatId)
  }

  add(chatId, section, value, { key, at = this.now(), closed = false } = {}) {
    const text = clean(value)
    if (!text) return false
    if (!Object.hasOwn(headings, section) || chars(text) > entryLength[section]) {
      throw new Error('请将此条记忆提炼至 ' + (entryLength[section] || 0) + ' 字符以内')
    }
    const id = keyOf(key || text)
    if (section === 'main') {
      this.chatPath(chatId)
      const { main } = read(this.path, ['main'])
      const existing = main.filter((row) => row.chatId === chatId)
      const others = main.filter((row) => row.chatId !== chatId)
      write(this.path, { main: [...upsert(existing, { id, at, text, chatId }), ...others] })
      return true
    }
    const notes = this.readChat(chatId)
    notes[section] = upsert(notes[section], { id, at, text, ...(closed ? { closed: true } : {}) })
    prune(notes, this.now())
    if (section === 'agreements' && notes.agreements.length > 12) throw new Error('长期约定已满，请先取消一条旧约定')
    write(this.chatPath(chatId), notes)
    return true
  }

  forget(chatId, key) {
    if (!clean(key)) return false
    const id = keyOf(key)
    const notes = this.readChat(chatId)
    const before = notes.agreements.length
    notes.agreements = notes.agreements.filter((row) => row.id !== id)
    if (notes.agreements.length !== before) {
      write(this.chatPath(chatId), notes)
      return true
    }
    const { main } = read(this.path, ['main'])
    const retained = main.filter((row) => row.chatId !== chatId || row.id !== id)
    if (main.length === retained.length) return false
    write(this.path, { main: retained })
    return true
  }

  contextForPrompt(chatId, query, maxChars = MEMORY_PROMPT_CHARS) {
    const context = []
    const terms = keywords(query)
    const followUp = /继续|接着|上次|进度|做到|后来|接下来/u.test(query)
    const notes = { ...this.readChat(chatId), main: this.readMain(chatId) }
    for (const section of ['agreements', 'work', 'main', 'recent']) {
      const rows = notes[section].map((row) => ({
        ...row, score: [...keywords(row.text)].filter((term) => terms.has(term)).length,
      })).sort((a, b) => b.score - a.score || b.at - a.at)
      const selected = rows.filter((row, index) => row.score > 0
        || (section === 'agreements' && index < 2)
        || (section === 'main' && index < 2)
        || (followUp && index === 0)).slice(0, 3)
      const lines = []
      for (const row of selected) {
        const next = [...lines, '- ' + row.text]
        const candidate = [...context, [headings[section], ...next].join('\n')].join('\n\n')
        if (chars(candidate) <= maxChars) lines.push('- ' + row.text)
      }
      if (lines.length) context.push([headings[section], ...lines].join('\n'))
    }
    return context.join('\n\n')
  }
}

export function nowStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}
