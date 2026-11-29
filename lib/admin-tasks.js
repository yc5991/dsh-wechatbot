import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export class AdminTasks {
  constructor(path) {
    this.path = path
  }

  list() {
    try { return JSON.parse(readFileSync(this.path, 'utf8')) }
    catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }

  save(rows) {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
    const temp = `${this.path}.${randomUUID()}.tmp`
    try {
      writeFileSync(temp, JSON.stringify(rows), { mode: 0o600 })
      renameSync(temp, this.path)
    } finally {
      rmSync(temp, { force: true })
    }
  }

  create(binding, title) {
    const rows = this.list()
    const job = { ...binding, id: randomUUID().slice(0, 8), title, state: 'queued', createdAt: Date.now() }
    this.save([job, ...rows])
    return job
  }

  update(id, patch) {
    const rows = this.list()
    const job = rows.find((row) => row.id === id)
    if (!job) throw new Error('找不到这项后台任务')
    Object.assign(job, patch)
    this.save(rows)
    return job
  }
}
