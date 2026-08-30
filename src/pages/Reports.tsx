import { useCallback, useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import {
  getAssignment,
  listAssignments,
  listRecordsByAssignment,
  listRecordsByStudent,
} from '../db'
import { exportSheet } from '../lib/excel'
import {
  buildAssignmentSheet,
  buildStudentSheet,
  completionCountText,
  gradeCountText,
  ratePercent,
  summarize,
  type AssignmentReportRow,
  type StudentReportRow,
} from '../lib/report'
import {
  COMPLETION_LABEL,
  CORRECTION_LABEL,
  gradeLabel,
  type Assignment,
  type HomeworkRecord,
} from '../types'

type Tab = 'assignment' | 'student'

export default function Reports() {
  const { currentClass, students } = useStore()
  const [tab, setTab] = useState<Tab>('assignment')
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [assignmentId, setAssignmentId] = useState('')
  const [studentId, setStudentId] = useState('')
  const [assignmentRows, setAssignmentRows] = useState<AssignmentReportRow[]>([])
  const [studentRows, setStudentRows] = useState<StudentReportRow[]>([])

  useEffect(() => {
    void (async () => {
      if (!currentClass) {
        setAssignments([])
        setAssignmentId('')
        return
      }
      const list = await listAssignments(currentClass.id)
      setAssignments(list)
      setAssignmentId((prev) => (list.some((a) => a.id === prev) ? prev : list[0]?.id ?? ''))
    })()
  }, [currentClass])

  useEffect(() => {
    setStudentId((prev) => (students.some((s) => s.id === prev) ? prev : students[0]?.id ?? ''))
  }, [students])

  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students])

  useEffect(() => {
    void (async () => {
      if (!assignmentId) {
        setAssignmentRows([])
        return
      }
      const records = await listRecordsByAssignment(assignmentId)
      const byStudent = new Map(records.map((r) => [r.studentId, r]))
      const rows: AssignmentReportRow[] = []
      for (const student of students) {
        const record = byStudent.get(student.id)
        if (!record) continue
        rows.push({ code: student.code, name: student.name, record })
      }
      setAssignmentRows(rows)
    })()
  }, [assignmentId, students])

  useEffect(() => {
    void (async () => {
      if (!studentId) {
        setStudentRows([])
        return
      }
      const records = await listRecordsByStudent(studentId)
      const rows = await Promise.all(
        records.map(async (record) => {
          const item = await getAssignment(record.assignmentId)
          return {
            assignmentTitle: item?.title ?? '（作业已删除）',
            assignedDate: item?.assignedDate ?? '',
            record,
          }
        }),
      )
      rows.sort((a, b) => (a.assignedDate < b.assignedDate ? 1 : -1))
      setStudentRows(rows)
    })()
  }, [studentId])

  const assignment = assignments.find((a) => a.id === assignmentId) ?? null
  const student = studentMap.get(studentId) ?? null

  const labelOfAssignmentRecord = useCallback(
    (record: HomeworkRecord) => {
      const s = studentMap.get(record.studentId)
      return s ? `${s.code} ${s.name}` : record.studentId
    },
    [studentMap],
  )

  const assignmentSummary = useMemo(
    () => summarize(assignmentRows.map((r) => r.record), labelOfAssignmentRecord),
    [assignmentRows, labelOfAssignmentRecord],
  )

  const studentSummary = useMemo(
    () => summarize(studentRows.map((r) => r.record), () => student?.name ?? ''),
    [studentRows, student],
  )

  const exportAssignment = () => {
    if (!assignment || !currentClass) return
    const rows = buildAssignmentSheet(
      assignment.title,
      currentClass.name,
      assignment.assignedDate,
      assignment.note,
      assignmentRows,
      assignmentSummary,
    )
    exportSheet(`作业报表_${currentClass.name}_${assignment.title}.xlsx`, '作业报表', rows)
  }

  const exportStudent = () => {
    if (!student || !currentClass) return
    const rows = buildStudentSheet(
      student.code,
      student.name,
      currentClass.name,
      studentRows,
      studentSummary,
    )
    exportSheet(`个人报表_${currentClass.name}_${student.name}.xlsx`, '个人报表', rows)
  }

  if (!currentClass) {
    return (
      <div>
        <div className="page-title">统计报表</div>
        <div className="empty">请先在「班级与学生」中创建班级。</div>
      </div>
    )
  }

  return (
    <div>
      <div className="page-title">统计报表</div>

      <div className="card">
        <div className="card-head">
          <button
            type="button"
            className={tab === 'assignment' ? 'btn primary' : 'btn'}
            onClick={() => setTab('assignment')}
          >
            单次作业报表
          </button>
          <button
            type="button"
            className={tab === 'student' ? 'btn primary' : 'btn'}
            onClick={() => setTab('student')}
          >
            学生个人报表
          </button>
          <span className="spacer" />
          <span className="muted small">当前班级：{currentClass.name}</span>
        </div>

        {tab === 'assignment' ? (
          <>
            <div className="row">
              <label className="field" style={{ minWidth: 280 }}>
                <span>选择作业</span>
                <select value={assignmentId} onChange={(e) => setAssignmentId(e.target.value)}>
                  {assignments.length === 0 && <option value="">暂无作业</option>}
                  {assignments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assignedDate} · {a.title}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn primary"
                disabled={assignmentRows.length === 0}
                onClick={exportAssignment}
              >
                导出 Excel
              </button>
            </div>

            {assignmentRows.length === 0 ? (
              <div className="empty">该作业还没有录入记录，请先到「作业管理」录入。</div>
            ) : (
              <>
                <div className="stats">
                  <div className="stat">
                    <div className="num">{ratePercent(assignmentSummary.rate)}</div>
                    <div className="cap">完成率</div>
                  </div>
                  <div className="stat">
                    <div className="num">{assignmentSummary.total}</div>
                    <div className="cap">记录人数</div>
                  </div>
                  <div className="stat">
                    <div className="num">{assignmentSummary.completion.undone}</div>
                    <div className="cap">未完成</div>
                  </div>
                  <div className="stat">
                    <div className="num">{assignmentSummary.correctionNames.length}</div>
                    <div className="cap">待订正</div>
                  </div>
                </div>
                <div className="small muted" style={{ margin: '8px 0 12px' }}>
                  {completionCountText(assignmentSummary)}
                  <br />
                  评级分布：{gradeCountText(assignmentSummary)}
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 90 }}>编号</th>
                        <th style={{ width: 100 }}>姓名</th>
                        <th style={{ width: 110 }}>完成状态</th>
                        <th style={{ width: 120 }}>订正情况</th>
                        <th style={{ width: 80 }}>评级</th>
                        <th>备注</th>
                      </tr>
                    </thead>
                    <tbody>
                      {assignmentRows.map((row) => (
                        <tr key={row.record.id}>
                          <td>{row.code}</td>
                          <td style={{ fontWeight: 600 }}>{row.name}</td>
                          <td>
                            <span className={`tag ${row.record.completion}`}>
                              {COMPLETION_LABEL[row.record.completion]}
                            </span>
                          </td>
                          <td>
                            <span className={`tag ${row.record.correction}`}>
                              {CORRECTION_LABEL[row.record.correction]}
                            </span>
                          </td>
                          <td>{gradeLabel(row.record.grade)}</td>
                          <td className="muted small">{row.record.comment || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        ) : (
          <>
            <div className="row">
              <label className="field" style={{ minWidth: 280 }}>
                <span>选择学生</span>
                <select value={studentId} onChange={(e) => setStudentId(e.target.value)}>
                  {students.length === 0 && <option value="">暂无学生</option>}
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} · {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="btn primary"
                disabled={studentRows.length === 0}
                onClick={exportStudent}
              >
                导出 Excel
              </button>
            </div>

            {studentRows.length === 0 ? (
              <div className="empty">该学生还没有作业记录。</div>
            ) : (
              <>
                <div className="stats">
                  <div className="stat">
                    <div className="num">{ratePercent(studentSummary.rate)}</div>
                    <div className="cap">总完成率</div>
                  </div>
                  <div className="stat">
                    <div className="num">{studentSummary.total}</div>
                    <div className="cap">作业次数</div>
                  </div>
                  <div className="stat">
                    <div className="num">{studentSummary.completion.undone}</div>
                    <div className="cap">未完成次数</div>
                  </div>
                  <div className="stat">
                    <div className="num">{studentSummary.correctionNames.length}</div>
                    <div className="cap">待订正次数</div>
                  </div>
                </div>
                <div className="small muted" style={{ margin: '8px 0 12px' }}>
                  {completionCountText(studentSummary, '次')}
                  <br />
                  评级分布：{gradeCountText(studentSummary, '次')}
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 110 }}>布置日期</th>
                        <th>作业名称</th>
                        <th style={{ width: 110 }}>完成状态</th>
                        <th style={{ width: 120 }}>订正情况</th>
                        <th style={{ width: 80 }}>评级</th>
                        <th>备注</th>
                      </tr>
                    </thead>
                    <tbody>
                      {studentRows.map((row) => (
                        <tr key={row.record.id}>
                          <td>{row.assignedDate || '—'}</td>
                          <td style={{ fontWeight: 600 }}>{row.assignmentTitle}</td>
                          <td>
                            <span className={`tag ${row.record.completion}`}>
                              {COMPLETION_LABEL[row.record.completion]}
                            </span>
                          </td>
                          <td>
                            <span className={`tag ${row.record.correction}`}>
                              {CORRECTION_LABEL[row.record.correction]}
                            </span>
                          </td>
                          <td>{gradeLabel(row.record.grade)}</td>
                          <td className="muted small">{row.record.comment || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
      </div>

      <div className="info-box small">
        完成率口径：已完成、补交、部分完成均计入完成，仅「未完成」不计入。
      </div>
    </div>
  )
}
