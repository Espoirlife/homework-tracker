import {
  COMPLETION_LABEL,
  CORRECTION_LABEL,
  GRADE_ORDER,
  gradeLabel,
  isCounted,
  needsCorrection,
  type CompletionStatus,
  type Grade,
  type HomeworkRecord,
} from '../types'

export interface Summary {
  total: number
  counted: number
  rate: number
  completion: Record<CompletionStatus, number>
  grades: Record<string, number>
  undoneNames: string[]
  correctionNames: string[]
}

export function emptySummary(): Summary {
  return {
    total: 0,
    counted: 0,
    rate: 0,
    completion: { done: 0, undone: 0, partial: 0, late: 0 },
    grades: { A: 0, B: 0, C: 0, none: 0 },
    undoneNames: [],
    correctionNames: [],
  }
}

export function summarize(
  records: HomeworkRecord[],
  labelOf: (record: HomeworkRecord) => string,
): Summary {
  const result = emptySummary()
  result.total = records.length
  for (const record of records) {
    result.completion[record.completion] += 1
    if (isCounted(record.completion)) result.counted += 1
    else result.undoneNames.push(labelOf(record))
    const key: string = record.grade ?? 'none'
    result.grades[key] = (result.grades[key] ?? 0) + 1
    if (needsCorrection(record.correction)) result.correctionNames.push(labelOf(record))
  }
  result.rate = result.total ? result.counted / result.total : 0
  return result
}

export function ratePercent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`
}

export function gradeCountText(summary: Summary, unit = '人'): string {
  const parts = GRADE_ORDER.map((g: Grade) => `${g} ${summary.grades[g] ?? 0} ${unit}`)
  parts.push(`未评 ${summary.grades.none ?? 0} ${unit}`)
  return parts.join(' / ')
}

export function completionCountText(summary: Summary, unit = '人'): string {
  return (Object.keys(COMPLETION_LABEL) as CompletionStatus[])
    .map((key) => `${COMPLETION_LABEL[key]} ${summary.completion[key]} ${unit}`)
    .join(' / ')
}

export interface AssignmentReportRow {
  code: string
  name: string
  record: HomeworkRecord
}

export function buildAssignmentSheet(
  title: string,
  className: string,
  assignedDate: string,
  note: string,
  rows: AssignmentReportRow[],
  summary: Summary,
): (string | number)[][] {
  const out: (string | number)[][] = []
  out.push([`作业报表：${title}`])
  out.push([`班级：${className}`, `布置日期：${assignedDate}`, `备注：${note || '无'}`])
  out.push([])
  out.push(['编号', '姓名', '完成状态', '订正情况', '评级', '备注'])
  for (const row of rows) {
    out.push([
      row.code,
      row.name,
      COMPLETION_LABEL[row.record.completion],
      CORRECTION_LABEL[row.record.correction],
      gradeLabel(row.record.grade),
      row.record.comment,
    ])
  }
  out.push([])
  out.push(['汇总', `应交 ${summary.total} 人`, `完成 ${summary.counted} 人`, `完成率 ${ratePercent(summary.rate)}`])
  out.push(['完成状态分布', completionCountText(summary)])
  out.push(['评级分布', gradeCountText(summary)])
  out.push(['未完成名单', summary.undoneNames.join('、') || '无'])
  out.push(['待订正名单', summary.correctionNames.join('、') || '无'])
  return out
}

export interface StudentReportRow {
  assignmentTitle: string
  assignedDate: string
  record: HomeworkRecord
}

export function buildStudentSheet(
  studentCode: string,
  studentName: string,
  className: string,
  rows: StudentReportRow[],
  summary: Summary,
): (string | number)[][] {
  const out: (string | number)[][] = []
  out.push([`学生个人报表：${studentName}`])
  out.push([`编号：${studentCode}`, `班级：${className}`, `作业次数：${rows.length}`])
  out.push([])
  out.push(['布置日期', '作业名称', '完成状态', '订正情况', '评级', '备注'])
  for (const row of rows) {
    out.push([
      row.assignedDate,
      row.assignmentTitle,
      COMPLETION_LABEL[row.record.completion],
      CORRECTION_LABEL[row.record.correction],
      gradeLabel(row.record.grade),
      row.record.comment,
    ])
  }
  out.push([])
  out.push(['汇总', `作业 ${summary.total} 次`, `完成 ${summary.counted} 次`, `总完成率 ${ratePercent(summary.rate)}`])
  out.push(['完成状态分布', completionCountText(summary, '次')])
  out.push(['评级分布', gradeCountText(summary, '次')])
  return out
}
