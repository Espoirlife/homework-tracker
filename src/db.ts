import { openDB, type IDBPDatabase } from 'idb'
import type {
  Assignment,
  BackupFile,
  ClassInfo,
  HomeworkRecord,
  Settings,
  Student,
} from './types'

const DB_NAME = 'homework-tracker'
const DB_VERSION = 1

const DEFAULTS_REV = 2

export const DEFAULT_SETTINGS: Settings = {
  id: 'app',
  currentClassId: null,
  onboarded: false,
  defaultCompletion: 'undone',
  defaultCorrection: 'pending',
  defaultsRev: DEFAULTS_REV,
  qr: {
    size: 220,
    margin: 2,
    dark: '#000000',
    light: '#ffffff',
    level: 'M',
    perRow: 4,
  },
  webdav: {
    enabled: false,
    url: '',
    username: '',
    password: '',
    keep: 10,
    lastBackupAt: null,
    lastError: '',
  },
}

let dbPromise: Promise<IDBPDatabase> | null = null

const dataListeners = new Set<() => void>()

export function onDataChanged(fn: () => void): () => void {
  dataListeners.add(fn)
  return () => {
    dataListeners.delete(fn)
  }
}

function notifyDataChanged(): void {
  dataListeners.forEach((fn) => {
    try {
      fn()
    } catch {
      // 单个监听者出错不影响其他监听者
    }
  })
}

function getDB(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('classes')) {
          db.createObjectStore('classes', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('students')) {
          const s = db.createObjectStore('students', { keyPath: 'id' })
          s.createIndex('classId', 'classId')
        }
        if (!db.objectStoreNames.contains('assignments')) {
          const a = db.createObjectStore('assignments', { keyPath: 'id' })
          a.createIndex('classId', 'classId')
        }
        if (!db.objectStoreNames.contains('records')) {
          const r = db.createObjectStore('records', { keyPath: 'id' })
          r.createIndex('assignmentId', 'assignmentId')
          r.createIndex('studentId', 'studentId')
          r.createIndex('classId', 'classId')
        }
      },
    })
  }
  return dbPromise
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export async function loadSettings(): Promise<Settings> {
  const db = await getDB()
  const found = (await db.get('settings', 'app')) as Settings | undefined
  if (!found) {
    await db.put('settings', DEFAULT_SETTINGS)
    return { ...DEFAULT_SETTINGS }
  }
  const merged: Settings = {
    ...DEFAULT_SETTINGS,
    ...found,
    qr: { ...DEFAULT_SETTINGS.qr, ...found.qr },
    webdav: { ...DEFAULT_SETTINGS.webdav, ...found.webdav },
  }
  if (found.defaultsRev !== DEFAULTS_REV) {
    merged.defaultCompletion = DEFAULT_SETTINGS.defaultCompletion
    merged.defaultCorrection = DEFAULT_SETTINGS.defaultCorrection
    merged.defaultsRev = DEFAULTS_REV
    await db.put('settings', merged)
  }
  return merged
}

export async function saveSettings(next: Settings): Promise<void> {
  const db = await getDB()
  await db.put('settings', next)
}

export async function listClasses(): Promise<ClassInfo[]> {
  const db = await getDB()
  const all = (await db.getAll('classes')) as ClassInfo[]
  return all.sort((a, b) => a.createdAt - b.createdAt)
}

export async function putClass(item: ClassInfo): Promise<void> {
  const db = await getDB()
  await db.put('classes', item)
  notifyDataChanged()
}

export async function listStudents(classId: string): Promise<Student[]> {
  const db = await getDB()
  const all = (await db.getAllFromIndex('students', 'classId', classId)) as Student[]
  return all.sort((a, b) => a.seq - b.seq)
}

export async function putStudents(items: Student[]): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('students', 'readwrite')
  await Promise.all(items.map((it) => tx.store.put(it)))
  await tx.done
  notifyDataChanged()
}

export async function listAssignments(classId?: string): Promise<Assignment[]> {
  const db = await getDB()
  const all = classId
    ? ((await db.getAllFromIndex('assignments', 'classId', classId)) as Assignment[])
    : ((await db.getAll('assignments')) as Assignment[])
  return all.sort((a, b) => {
    if (a.assignedDate === b.assignedDate) return b.createdAt - a.createdAt
    return a.assignedDate < b.assignedDate ? 1 : -1
  })
}

export async function getAssignment(id: string): Promise<Assignment | undefined> {
  const db = await getDB()
  return (await db.get('assignments', id)) as Assignment | undefined
}

export async function putAssignment(item: Assignment): Promise<void> {
  const db = await getDB()
  await db.put('assignments', item)
  notifyDataChanged()
}

export async function listRecordsByAssignment(assignmentId: string): Promise<HomeworkRecord[]> {
  const db = await getDB()
  return (await db.getAllFromIndex('records', 'assignmentId', assignmentId)) as HomeworkRecord[]
}

export async function listRecordsByStudent(studentId: string): Promise<HomeworkRecord[]> {
  const db = await getDB()
  return (await db.getAllFromIndex('records', 'studentId', studentId)) as HomeworkRecord[]
}

export async function putRecords(items: HomeworkRecord[]): Promise<void> {
  const db = await getDB()
  const tx = db.transaction('records', 'readwrite')
  await Promise.all(items.map((it) => tx.store.put(it)))
  await tx.done
  notifyDataChanged()
}

export async function deleteStudentCascade(studentId: string): Promise<void> {
  const db = await getDB()
  const records = (await db.getAllFromIndex('records', 'studentId', studentId)) as HomeworkRecord[]
  const tx = db.transaction(['students', 'records'], 'readwrite')
  await tx.objectStore('students').delete(studentId)
  await Promise.all(records.map((r) => tx.objectStore('records').delete(r.id)))
  await tx.done
  notifyDataChanged()
}

export async function deleteAssignmentCascade(assignmentId: string): Promise<void> {
  const db = await getDB()
  const records = (await db.getAllFromIndex(
    'records',
    'assignmentId',
    assignmentId,
  )) as HomeworkRecord[]
  const tx = db.transaction(['assignments', 'records'], 'readwrite')
  await tx.objectStore('assignments').delete(assignmentId)
  await Promise.all(records.map((r) => tx.objectStore('records').delete(r.id)))
  await tx.done
  notifyDataChanged()
}

export async function deleteClassCascade(classId: string): Promise<void> {
  const db = await getDB()
  const students = (await db.getAllFromIndex('students', 'classId', classId)) as Student[]
  const assignments = (await db.getAllFromIndex('assignments', 'classId', classId)) as Assignment[]
  const records = (await db.getAllFromIndex('records', 'classId', classId)) as HomeworkRecord[]
  const tx = db.transaction(['classes', 'students', 'assignments', 'records'], 'readwrite')
  await tx.objectStore('classes').delete(classId)
  await Promise.all(students.map((s) => tx.objectStore('students').delete(s.id)))
  await Promise.all(assignments.map((a) => tx.objectStore('assignments').delete(a.id)))
  await Promise.all(records.map((r) => tx.objectStore('records').delete(r.id)))
  await tx.done
  notifyDataChanged()
}

export async function countClassData(classId: string) {
  const db = await getDB()
  const [students, assignments, records] = await Promise.all([
    db.getAllFromIndex('students', 'classId', classId),
    db.getAllFromIndex('assignments', 'classId', classId),
    db.getAllFromIndex('records', 'classId', classId),
  ])
  return {
    students: students.length,
    assignments: assignments.length,
    records: records.length,
  }
}

export async function exportBackup(): Promise<BackupFile> {
  const db = await getDB()
  const [settings, classes, students, assignments, records] = await Promise.all([
    db.getAll('settings'),
    db.getAll('classes'),
    db.getAll('students'),
    db.getAll('assignments'),
    db.getAll('records'),
  ])
  return {
    format: 'homework-tracker-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      settings: settings as Settings[],
      classes: classes as ClassInfo[],
      students: students as Student[],
      assignments: assignments as Assignment[],
      records: records as HomeworkRecord[],
    },
  }
}

export async function importBackup(file: BackupFile): Promise<void> {
  if (file?.format !== 'homework-tracker-backup') {
    throw new Error('备份文件格式不正确')
  }
  const db = await getDB()
  const names = ['settings', 'classes', 'students', 'assignments', 'records'] as const
  const tx = db.transaction(names, 'readwrite')
  for (const name of names) {
    await tx.objectStore(name).clear()
  }
  for (const name of names) {
    const rows = (file.data[name] ?? []) as unknown[]
    await Promise.all(rows.map((row) => tx.objectStore(name).put(row)))
  }
  await tx.done
}

export async function clearAllData(): Promise<void> {
  const db = await getDB()
  const names = ['settings', 'classes', 'students', 'assignments', 'records'] as const
  const tx = db.transaction(names, 'readwrite')
  for (const name of names) {
    await tx.objectStore(name).clear()
  }
  await tx.done
}
