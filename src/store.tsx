import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import * as db from './db'
import { startAutoBackup } from './lib/autoBackup'
import { formatCode } from './lib/numbering'
import type { ClassInfo, NumberingRule, Settings, Student } from './types'

interface StoreValue {
  ready: boolean
  settings: Settings
  classes: ClassInfo[]
  currentClass: ClassInfo | null
  students: Student[]
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  patchWebdav: (patch: Partial<Settings['webdav']>) => void
  selectClass: (classId: string | null) => Promise<void>
  createClass: (name: string, note: string, numbering: NumberingRule) => Promise<ClassInfo>
  updateClass: (classId: string, patch: Partial<ClassInfo>) => Promise<void>
  removeClass: (classId: string) => Promise<void>
  reloadStudents: () => Promise<void>
  reloadClasses: () => Promise<void>
}

const StoreContext = createContext<StoreValue | null>(null)

export const DEFAULT_NUMBERING: NumberingRule = {
  prefix: '',
  digits: 3,
  nextSeq: 1,
  recycle: false,
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [settings, setSettings] = useState<Settings>(db.DEFAULT_SETTINGS)
  const [classes, setClasses] = useState<ClassInfo[]>([])
  const [students, setStudents] = useState<Student[]>([])
  const settingsRef = useRef<Settings>(db.DEFAULT_SETTINGS)
  settingsRef.current = settings

  const reloadClasses = useCallback(async () => {
    setClasses(await db.listClasses())
  }, [])

  useEffect(() => {
    let alive = true
    void (async () => {
      const [loadedSettings, loadedClasses] = await Promise.all([
        db.loadSettings(),
        db.listClasses(),
      ])
      if (!alive) return
      let next = loadedSettings
      const stillExists = loadedClasses.some((c) => c.id === next.currentClassId)
      if (!stillExists) {
        next = { ...next, currentClassId: loadedClasses[0]?.id ?? null }
        await db.saveSettings(next)
      }
      setSettings(next)
      setClasses(loadedClasses)
      setStudents(next.currentClassId ? await db.listStudents(next.currentClassId) : [])
      setReady(true)
    })()
    return () => {
      alive = false
    }
  }, [])

  const updateSettings = useCallback(async (patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      void db.saveSettings(next)
      return next
    })
  }, [])

  const patchWebdav = useCallback((patch: Partial<Settings['webdav']>) => {
    setSettings((prev) => {
      const next = { ...prev, webdav: { ...prev.webdav, ...patch } }
      void db.saveSettings(next)
      return next
    })
  }, [])

  useEffect(() => {
    if (!ready) return
    return startAutoBackup({
      getConfig: () => settingsRef.current.webdav,
      onSuccess: (at) => patchWebdav({ lastBackupAt: at, lastError: '' }),
      onError: (message) => patchWebdav({ lastError: message }),
    })
  }, [ready, patchWebdav])

  const reloadStudents = useCallback(async () => {
    const classId = settings.currentClassId
    setStudents(classId ? await db.listStudents(classId) : [])
  }, [settings.currentClassId])

  const selectClass = useCallback(async (classId: string | null) => {
    setSettings((prev) => {
      const next = { ...prev, currentClassId: classId }
      void db.saveSettings(next)
      return next
    })
    setStudents(classId ? await db.listStudents(classId) : [])
  }, [])

  const createClass = useCallback(
    async (name: string, note: string, numbering: NumberingRule) => {
      const now = Date.now()
      const item: ClassInfo = {
        id: db.uid(),
        name: name.trim() || '未命名班级',
        note: note.trim(),
        numbering: { ...numbering },
        createdAt: now,
        updatedAt: now,
      }
      await db.putClass(item)
      await reloadClasses()
      await selectClass(item.id)
      return item
    },
    [reloadClasses, selectClass],
  )

  const updateClass = useCallback(
    async (classId: string, patch: Partial<ClassInfo>) => {
      const target = classes.find((c) => c.id === classId)
      if (!target) return
      const next: ClassInfo = { ...target, ...patch, updatedAt: Date.now() }
      await db.putClass(next)
      await reloadClasses()
      const prefixChanged =
        patch.numbering &&
        (patch.numbering.prefix !== target.numbering.prefix ||
          patch.numbering.digits !== target.numbering.digits)
      if (prefixChanged) {
        const list = await db.listStudents(classId)
        await db.putStudents(
          list.map((s) => ({ ...s, code: formatCode(next.numbering, s.seq), updatedAt: Date.now() })),
        )
        if (settings.currentClassId === classId) {
          setStudents(await db.listStudents(classId))
        }
      }
    },
    [classes, reloadClasses, settings.currentClassId],
  )

  const removeClass = useCallback(
    async (classId: string) => {
      await db.deleteClassCascade(classId)
      const rest = await db.listClasses()
      setClasses(rest)
      if (settings.currentClassId === classId) {
        await selectClass(rest[0]?.id ?? null)
      }
    },
    [selectClass, settings.currentClassId],
  )

  const value = useMemo<StoreValue>(
    () => ({
      ready,
      settings,
      classes,
      currentClass: classes.find((c) => c.id === settings.currentClassId) ?? null,
      students,
      updateSettings,
      patchWebdav,
      selectClass,
      createClass,
      updateClass,
      removeClass,
      reloadStudents,
      reloadClasses,
    }),
    [
      ready,
      settings,
      classes,
      students,
      updateSettings,
      patchWebdav,
      selectClass,
      createClass,
      updateClass,
      removeClass,
      reloadStudents,
      reloadClasses,
    ],
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore 必须在 StoreProvider 内使用')
  return ctx
}
