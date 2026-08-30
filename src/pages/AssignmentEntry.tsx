import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import ScanMode from '../components/ScanMode'
import { getAssignment, listRecordsByAssignment, listStudents, putRecords, uid } from '../db'
import { parsePayload } from '../lib/qr'
import { completionCountText, gradeCountText, ratePercent, summarize } from '../lib/report'
import {
  COMPLETION_LABEL,
  COMPLETION_ORDER,
  CORRECTION_LABEL,
  CORRECTION_ORDER,
  GRADE_ORDER,
  type Assignment,
  type CompletionStatus,
  type CorrectionStatus,
  type Grade,
  type HomeworkRecord,
  type Student,
} from '../types'

interface Props {
  assignmentId: string
  onBack: () => void
}

type Draft = Record<string, HomeworkRecord>

export default function AssignmentEntry({ assignmentId, onBack }: Props) {
  const { classes, settings } = useStore()
  const [assignment, setAssignment] = useState<Assignment | null>(null)
  const [roster, setRoster] = useState<Student[]>([])
  const [draft, setDraft] = useState<Draft>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [keyword, setKeyword] = useState('')
  const [scanOpen, setScanOpen] = useState(false)
  const [scanCompletion, setScanCompletion] = useState<CompletionStatus>('done')
  const [scanCorrection, setScanCorrection] = useState<'keep' | CorrectionStatus>('keep')
  const [scanGrade, setScanGrade] = useState<'keep' | '' | Grade>('keep')
  const [scanLog, setScanLog] = useState<string[]>([])
  const [highlight, setHighlight] = useState<string | null>(null)
  const [batch, setBatch] = useState<{
    completion: CompletionStatus
    correction: CorrectionStatus
    grade: '' | Grade
  }>({ completion: settings.defaultCompletion, correction: settings.defaultCorrection, grade: '' })

  const queueRef = useRef<Map<string, HomeworkRecord>>(new Map())
  const timerRef = useRef<number | null>(null)

  const className = useMemo(
    () => classes.find((c) => c.id === assignment?.classId)?.name ?? '（班级已删除）',
    [classes, assignment],
  )

  useEffect(() => {
    let alive = true
    setLoading(true)
    void (async () => {
      const item = await getAssignment(assignmentId)
      if (!alive) return
      if (!item) {
        setAssignment(null)
        setLoading(false)
        return
      }
      const [studentList, records] = await Promise.all([
        listStudents(item.classId),
        listRecordsByAssignment(item.id),
      ])
      if (!alive) return
      const map: Draft = {}
      for (const record of records) map[record.studentId] = record
      for (const student of studentList) {
        if (!map[student.id]) {
          map[student.id] = {
            id: uid(),
            assignmentId: item.id,
            studentId: student.id,
            classId: item.classId,
            completion: settings.defaultCompletion,
            correction: settings.defaultCorrection,
            grade: null,
            comment: '',
            updatedAt: 0,
          }
        }
      }
      setAssignment(item)
      setRoster(studentList)
      setDraft(map)
      setLoading(false)
    })()
    return () => {
      alive = false
    }
  }, [assignmentId, settings.defaultCompletion, settings.defaultCorrection])

  const flush = useCallback(async () => {
    const items = Array.from(queueRef.current.values())
    queueRef.current.clear()
    if (items.length === 0) return
    setSaving(true)
    await putRecords(items)
    setSaving(false)
    setSavedAt(Date.now())
  }, [])

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
      void flush()
    }
  }, [flush])

  const scheduleSave = useCallback(
    (items: HomeworkRecord[]) => {
      for (const item of items) queueRef.current.set(item.id, item)
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        void flush()
      }, 500)
    },
    [flush],
  )

  const patchRecord = useCallback(
    (studentId: string, patch: Partial<HomeworkRecord>) => {
      setDraft((prev) => {
        const base = prev[studentId]
        if (!base) return prev
        const next: HomeworkRecord = { ...base, ...patch, updatedAt: Date.now() }
        scheduleSave([next])
        return { ...prev, [studentId]: next }
      })
    },
    [scheduleSave],
  )

  const applyBatch = useCallback(() => {
    setDraft((prev) => {
      const now = Date.now()
      const next: Draft = {}
      const changed: HomeworkRecord[] = []
      for (const student of roster) {
        const base = prev[student.id]
        if (!base) continue
        const item: HomeworkRecord = {
          ...base,
          completion: batch.completion,
          correction: batch.correction,
          grade: batch.grade === '' ? null : batch.grade,
          updatedAt: now,
        }
        next[student.id] = item
        changed.push(item)
      }
      scheduleSave(changed)
      return { ...prev, ...next }
    })
  }, [batch, roster, scheduleSave])

  const handleScan = useCallback(
    (text: string) => {
      const parsed = parsePayload(text)
      const stamp = new Date().toLocaleTimeString('zh-CN', { hour12: false })
      if (!parsed) {
        setScanLog((prev) => [`${stamp} 无法识别的二维码内容`, ...prev].slice(0, 30))
        return
      }
      const student =
        roster.find((s) => s.code === parsed.code) ?? roster.find((s) => s.name === parsed.name)
      if (!student) {
        setScanLog((prev) =>
          [`${stamp} ${parsed.code} ${parsed.name} 不在本班名单中`, ...prev].slice(0, 30),
        )
        return
      }
      const patch: Partial<HomeworkRecord> = { completion: scanCompletion }
      const marks = [COMPLETION_LABEL[scanCompletion]]
      if (scanCorrection !== 'keep') {
        patch.correction = scanCorrection
        marks.push(CORRECTION_LABEL[scanCorrection])
      }
      if (scanGrade !== 'keep') {
        patch.grade = scanGrade === '' ? null : scanGrade
        marks.push(scanGrade === '' ? '未评' : scanGrade)
      }
      patchRecord(student.id, patch)
      setHighlight(student.id)
      setScanLog((prev) =>
        [`${stamp} ${student.code} ${student.name} → ${marks.join(' / ')}`, ...prev].slice(0, 30),
      )
      window.setTimeout(() => {
        setHighlight((cur) => (cur === student.id ? null : cur))
      }, 2000)
    },
    [patchRecord, roster, scanCompletion, scanCorrection, scanGrade],
  )

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return roster
    return roster.filter(
      (s) => s.name.toLowerCase().includes(kw) || s.code.toLowerCase().includes(kw),
    )
  }, [roster, keyword])

  const nameOf = useMemo(() => {
    const map = new Map(roster.map((s) => [s.id, `${s.code} ${s.name}`]))
    return (record: HomeworkRecord) => map.get(record.studentId) ?? record.studentId
  }, [roster])

  const summary = useMemo(
    () => summarize(roster.map((s) => draft[s.id]).filter(Boolean), nameOf),
    [roster, draft, nameOf],
  )

  if (loading) return <div className="empty">正在加载作业数据…</div>
  if (!assignment) {
    return (
      <div>
        <div className="empty">该作业已不存在，可能已被删除。</div>
        <button type="button" className="btn" onClick={onBack}>
          返回作业列表
        </button>
      </div>
    )
  }

  return (
    <div>
      <div className="card-head" style={{ marginBottom: 12 }}>
        <button type="button" className="btn small" onClick={onBack}>
          ← 返回列表
        </button>
        <div>
          <div className="page-title" style={{ margin: 0 }}>
            {assignment.title}
          </div>
          <div className="muted small">
            {className} · 布置于 {assignment.assignedDate}
            {assignment.note ? ` · ${assignment.note}` : ''}
          </div>
        </div>
        <span className="spacer" />
        <span className="muted small">
          {saving ? '正在保存…' : savedAt ? `已自动保存 ${new Date(savedAt).toLocaleTimeString('zh-CN', { hour12: false })}` : '修改后自动保存'}
        </span>
      </div>

      {roster.length === 0 ? (
        <div className="empty">该班级还没有学生，请先到「班级与学生」导入名单。</div>
      ) : (
        <div className="entry-layout">
          <div>
            <div className="card">
              <div className="card-head">
                <h2>批量设置</h2>
                <span className="muted small">先给全班设默认值，再逐个修改差异</span>
              </div>
              <div className="row">
                <label className="field" style={{ minWidth: 140 }}>
                  <span>完成状态</span>
                  <select
                    value={batch.completion}
                    onChange={(e) =>
                      setBatch({ ...batch, completion: e.target.value as CompletionStatus })
                    }
                  >
                    {COMPLETION_ORDER.map((key) => (
                      <option key={key} value={key}>
                        {COMPLETION_LABEL[key]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field" style={{ minWidth: 140 }}>
                  <span>订正情况</span>
                  <select
                    value={batch.correction}
                    onChange={(e) =>
                      setBatch({ ...batch, correction: e.target.value as CorrectionStatus })
                    }
                  >
                    {CORRECTION_ORDER.map((key) => (
                      <option key={key} value={key}>
                        {CORRECTION_LABEL[key]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field" style={{ minWidth: 120 }}>
                  <span>评级</span>
                  <select
                    value={batch.grade}
                    onChange={(e) => setBatch({ ...batch, grade: e.target.value as '' | Grade })}
                  >
                    <option value="">未评</option>
                    {GRADE_ORDER.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="btn primary" onClick={applyBatch}>
                  应用到全班 {roster.length} 人
                </button>
                <button
                  type="button"
                  className={scanOpen ? 'btn danger' : 'btn'}
                  onClick={() => setScanOpen((v) => !v)}
                >
                  {scanOpen ? '关闭扫码模式' : '扫码录入'}
                </button>
              </div>
              {scanOpen && (
                <div className="scan-panel">
                  <div className="row">
                    <label className="field" style={{ minWidth: 160 }}>
                      <span>扫到即标记为</span>
                      <select
                        value={scanCompletion}
                        onChange={(e) => setScanCompletion(e.target.value as CompletionStatus)}
                      >
                        {COMPLETION_ORDER.map((key) => (
                          <option key={key} value={key}>
                            {COMPLETION_LABEL[key]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field" style={{ minWidth: 140 }}>
                      <span>同时设订正情况</span>
                      <select
                        value={scanCorrection}
                        onChange={(e) =>
                          setScanCorrection(e.target.value as 'keep' | CorrectionStatus)
                        }
                      >
                        <option value="keep">保持原样</option>
                        {CORRECTION_ORDER.map((key) => (
                          <option key={key} value={key}>
                            {CORRECTION_LABEL[key]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field" style={{ minWidth: 120 }}>
                      <span>同时设评级</span>
                      <select
                        value={scanGrade}
                        onChange={(e) => setScanGrade(e.target.value as 'keep' | '' | Grade)}
                      >
                        <option value="keep">保持原样</option>
                        <option value="">未评</option>
                        {GRADE_ORDER.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <ScanMode
                    onScan={handleScan}
                    hint="把学生二维码对准摄像头，识别成功后对应行会高亮并自动保存。同一张码 1.5 秒内不会重复计入。选「保持原样」的项不会被扫码改动。"
                  />
                  {scanLog.length > 0 && (
                    <div className="scan-log">
                      {scanLog.map((line, idx) => (
                        <div key={`${line}-${idx}`}>{line}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-head">
                <h2>逐条录入</h2>
                <span className="spacer" />
                <input
                  type="search"
                  value={keyword}
                  placeholder="搜索编号或姓名"
                  onChange={(e) => setKeyword(e.target.value)}
                />
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: 90 }}>编号</th>
                      <th style={{ width: 100 }}>姓名</th>
                      <th style={{ width: 130 }}>完成状态</th>
                      <th style={{ width: 140 }}>订正情况</th>
                      <th style={{ width: 90 }}>评级</th>
                      <th>备注</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((student) => {
                      const record = draft[student.id]
                      if (!record) return null
                      return (
                        <tr
                          key={student.id}
                          style={
                            highlight === student.id ? { background: '#dcfce7' } : undefined
                          }
                        >
                          <td>{student.code}</td>
                          <td style={{ fontWeight: 600 }}>{student.name}</td>
                          <td>
                            <select
                              value={record.completion}
                              onChange={(e) =>
                                patchRecord(student.id, {
                                  completion: e.target.value as CompletionStatus,
                                })
                              }
                            >
                              {COMPLETION_ORDER.map((key) => (
                                <option key={key} value={key}>
                                  {COMPLETION_LABEL[key]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <select
                              value={record.correction}
                              onChange={(e) =>
                                patchRecord(student.id, {
                                  correction: e.target.value as CorrectionStatus,
                                })
                              }
                            >
                              {CORRECTION_ORDER.map((key) => (
                                <option key={key} value={key}>
                                  {CORRECTION_LABEL[key]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <select
                              value={record.grade ?? ''}
                              onChange={(e) =>
                                patchRecord(student.id, {
                                  grade: e.target.value === '' ? null : (e.target.value as Grade),
                                })
                              }
                            >
                              <option value="">未评</option>
                              {GRADE_ORDER.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <input
                              type="text"
                              value={record.comment}
                              placeholder="一句备注（选填）"
                              onChange={(e) =>
                                patchRecord(student.id, { comment: e.target.value })
                              }
                            />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div>
            <div className="card">
              <div className="card-head">
                <h2>本次汇总</h2>
              </div>
              <div className="stats">
                <div className="stat">
                  <div className="num">{ratePercent(summary.rate)}</div>
                  <div className="cap">完成率</div>
                </div>
                <div className="stat">
                  <div className="num">{summary.counted}</div>
                  <div className="cap">已完成（含补交、部分）</div>
                </div>
                <div className="stat">
                  <div className="num">{summary.completion.undone}</div>
                  <div className="cap">未完成</div>
                </div>
                <div className="stat">
                  <div className="num">{summary.correctionNames.length}</div>
                  <div className="cap">待订正</div>
                </div>
              </div>
              <div className="small muted" style={{ marginTop: 8 }}>
                {completionCountText(summary)}
                <br />
                {gradeCountText(summary)}
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <h2>未完成名单</h2>
                <span className="muted small">{summary.undoneNames.length} 人</span>
              </div>
              {summary.undoneNames.length === 0 ? (
                <div className="muted small">全班都已完成。</div>
              ) : (
                <div className="summary-list">
                  {summary.undoneNames.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-head">
                <h2>待订正名单</h2>
                <span className="muted small">{summary.correctionNames.length} 人</span>
              </div>
              {summary.correctionNames.length === 0 ? (
                <div className="muted small">暂无待订正学生。</div>
              ) : (
                <div className="summary-list">
                  {summary.correctionNames.map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
