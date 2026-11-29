import { constants, fstatSync, lstatSync, mkdirSync, openSync, closeSync, readSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

const day = 86_400_000
const maxArchiveBytes = 512 * 1024 * 1024
const maxArchiveJobs = 100
const maxPreviewBytes = 64 * 1024

export class TaskArtifacts {
  constructor(root) {
    this.root = root
  }

  directory(id, bucket, create = false, parentOnly = false) {
    if (!/^[a-f0-9]{8}$/.test(id)) throw new Error('任务编号无效')
    let parent = dirname(this.root)
    if (!create && !lstatSync(parent, { throwIfNoEntry: false })) return null
    if (create) mkdirSync(parent, { recursive: true, mode: 0o700 })
    parent = realpathSync(parent)
    for (const name of [basename(this.root), bucket, ...(parentOnly ? [] : [id])]) {
      const path = join(parent, name)
      if (create) mkdirSync(path, { recursive: true, mode: 0o700 })
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (!stat) return null
      if (!stat.isDirectory()) throw new Error('任务产物目录必须是普通目录')
      parent = path
    }
    return parent
  }

  outputDir(id) {
    return this.directory(id, 'active', true)
  }

  files(id) {
    const root = this.directory(id, 'active') || this.directory(id, 'archive')
    if (!root) return []
    const items = []
    const walk = (dir, prefix, depth) => {
      if (depth > 8) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        const name = prefix ? `${prefix}/${entry.name}` : entry.name
        const stat = lstatSync(path, { throwIfNoEntry: false })
        if (stat?.isDirectory()) walk(path, name, depth + 1)
        else if (stat?.isFile() && stat.nlink === 1) items.push({ name, bytes: stat.size, path })
      }
    }
    walk(root, '', 0)
    return items
  }

  references(workspace, result) {
    if (!result || !workspace || !lstatSync(workspace, { throwIfNoEntry: false })?.isDirectory()) return []
    const root = realpathSync(workspace)
    return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.startsWith('.')
      && !/^(?:AGENT|PERSONA(?:\.private)?|MEMORY)\.md$/i.test(entry.name) && result.includes(entry.name))
      .slice(0, 20).flatMap((entry) => {
        const path = join(root, entry.name)
        const stat = lstatSync(path, { throwIfNoEntry: false })
        return stat?.isFile() && stat.nlink === 1 ? [{ path, name: entry.name, bytes: stat.size, referenced: true }] : []
      })
  }

  preview(item) {
    if (item.bytes > maxPreviewBytes) throw new Error('产物超过 64 KiB，详见任务记录中的本地文件路径')
    if (realpathSync(item.path) !== item.path) throw new Error('产物路径已变化')
    const fd = openSync(item.path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.nlink !== 1) throw new Error('产物路径已变化')
      const data = Buffer.alloc(maxPreviewBytes + 1)
      const length = readSync(fd, data, 0, data.length, 0)
      if (length > maxPreviewBytes || data.subarray(0, length).includes(0)) throw new Error('此产物不适合在聊天中预览')
      return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, length))
    } finally {
      closeSync(fd)
    }
  }

  maintain(jobs, now = Date.now()) {
    const archive = []
    const completed = jobs.filter((job) => job.managedOutputs && job.finishedAt)
      .sort((a, b) => b.finishedAt - a.finishedAt)
    let recentBytes = 0
    let recentJobs = 0
    for (const job of completed) {
      const active = this.directory(job.id, 'active')
      let stored = this.directory(job.id, 'archive')
      if (!active && !stored) continue
      const bytes = this.files(job.id).reduce((n, file) => n + file.bytes, 0)
      if (!stored && now - job.finishedAt < 7 * day
        && recentJobs < maxArchiveJobs && recentBytes + bytes <= maxArchiveBytes) {
        recentJobs += 1
        recentBytes += bytes
        continue
      }
      if (active && !stored) {
        stored = join(this.directory(job.id, 'archive', true, true), job.id)
        renameSync(active, stored)
      }
      if (stored) archive.push({ path: stored, time: job.finishedAt, bytes })
    }
    for (const item of archive) {
      if (now - item.time >= 30 * day || recentJobs >= maxArchiveJobs || recentBytes + item.bytes > maxArchiveBytes) {
        rmSync(item.path, { recursive: true })
      } else {
        recentJobs += 1
        recentBytes += item.bytes
      }
    }
  }
}
