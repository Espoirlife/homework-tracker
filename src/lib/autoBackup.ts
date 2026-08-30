import { exportBackup, onDataChanged } from '../db'
import type { WebdavConfig } from '../types'
import { uploadBackup } from './webdav'

const DEBOUNCE_MS = 8000

export interface AutoBackupHooks {
  getConfig: () => WebdavConfig
  onSuccess: (at: string) => void
  onError: (message: string) => void
}

export function startAutoBackup(hooks: AutoBackupHooks): () => void {
  let timer: number | null = null
  let running = false
  let pending = false

  const run = async (): Promise<void> => {
    if (running) {
      pending = true
      return
    }
    const cfg = hooks.getConfig()
    if (!cfg.enabled || !cfg.url.trim()) return
    running = true
    try {
      const file = await exportBackup()
      await uploadBackup(cfg, file)
      hooks.onSuccess(new Date().toISOString())
    } catch (e) {
      hooks.onError(e instanceof Error ? e.message : '自动备份失败')
    } finally {
      running = false
      if (pending) {
        pending = false
        schedule()
      }
    }
  }

  const schedule = (): void => {
    if (!hooks.getConfig().enabled) return
    if (timer !== null) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = null
      void run()
    }, DEBOUNCE_MS)
  }

  const unsubscribe = onDataChanged(schedule)

  return () => {
    unsubscribe()
    if (timer !== null) window.clearTimeout(timer)
  }
}
