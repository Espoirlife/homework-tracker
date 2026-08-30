export type CompletionStatus = 'done' | 'undone' | 'partial' | 'late'

export type CorrectionStatus = 'none' | 'pending' | 'fixed' | 'failed'

export type Grade = 'A' | 'B' | 'C'

export interface NumberingRule {
  prefix: string
  digits: number
  nextSeq: number
  recycle: boolean
}

export interface ClassInfo {
  id: string
  name: string
  note: string
  numbering: NumberingRule
  createdAt: number
  updatedAt: number
}

export interface Student {
  id: string
  classId: string
  code: string
  seq: number
  name: string
  note: string
  createdAt: number
  updatedAt: number
}

export interface Assignment {
  id: string
  classId: string
  title: string
  assignedDate: string
  note: string
  createdAt: number
  updatedAt: number
}

export interface HomeworkRecord {
  id: string
  assignmentId: string
  studentId: string
  classId: string
  completion: CompletionStatus
  correction: CorrectionStatus
  grade: Grade | null
  comment: string
  updatedAt: number
}

export interface QrOptions {
  size: number
  margin: number
  dark: string
  light: string
  level: 'L' | 'M' | 'Q' | 'H'
  perRow: number
}

export interface WebdavConfig {
  enabled: boolean
  url: string
  username: string
  password: string
  keep: number
  lastBackupAt: string | null
  lastError: string
}

export interface Settings {
  id: 'app'
  currentClassId: string | null
  onboarded: boolean
  defaultCompletion: CompletionStatus
  defaultCorrection: CorrectionStatus
  defaultsRev: number
  qr: QrOptions
  webdav: WebdavConfig
}

export interface BackupFile {
  format: 'homework-tracker-backup'
  version: 1
  exportedAt: string
  data: {
    settings: Settings[]
    classes: ClassInfo[]
    students: Student[]
    assignments: Assignment[]
    records: HomeworkRecord[]
  }
}

export const COMPLETION_LABEL: Record<CompletionStatus, string> = {
  done: '已完成',
  undone: '未完成',
  partial: '部分完成',
  late: '补交',
}

export const CORRECTION_LABEL: Record<CorrectionStatus, string> = {
  none: '无需订正',
  pending: '待订正',
  fixed: '订正完成',
  failed: '订正未通过',
}

export const COMPLETION_ORDER: CompletionStatus[] = ['done', 'undone', 'partial', 'late']
export const CORRECTION_ORDER: CorrectionStatus[] = ['none', 'pending', 'fixed', 'failed']
export const GRADE_ORDER: Grade[] = ['A', 'B', 'C']

export function isCounted(completion: CompletionStatus): boolean {
  return completion !== 'undone'
}

export function needsCorrection(correction: CorrectionStatus): boolean {
  return correction === 'pending' || correction === 'failed'
}

export function gradeLabel(grade: Grade | null): string {
  return grade ?? '未评'
}
