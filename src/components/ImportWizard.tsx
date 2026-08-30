import { useMemo, useState } from 'react'
import { guessColumn, readSheet, type SheetTable } from '../lib/excel'
import { allocateSeqs, formatCode } from '../lib/numbering'
import { putStudents, uid } from '../db'
import type { ClassInfo, Student } from '../types'

interface Props {
  klass: ClassInfo
  students: Student[]
  onClose: () => void
  onDone: (createdCount: number, nextSeq: number) => void
}

export default function ImportWizard({ klass, students, onClose, onDone }: Props) {
  const [step, setStep] = useState(1)
  const [table, setTable] = useState<SheetTable | null>(null)
  const [nameCol, setNameCol] = useState(-1)
  const [noteCol, setNoteCol] = useState(-1)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Student[]>([])

  const parsedNames = useMemo(() => {
    if (!table || nameCol < 0) return []
    const seen = new Set(students.map((s) => s.name))
    return table.rows
      .map((row) => ({
        name: (row[nameCol] ?? '').trim(),
        note: noteCol >= 0 ? (row[noteCol] ?? '').trim() : '',
      }))
      .filter((item) => item.name !== '')
      .map((item) => ({ ...item, duplicated: seen.has(item.name) }))
  }, [table, nameCol, noteCol, students])

  const validCount = parsedNames.filter((p) => !p.duplicated).length

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setError('')
    try {
      const parsed = await readSheet(file)
      setTable(parsed)
      setNameCol(guessColumn(parsed.headers, 'name'))
      setNoteCol(guessColumn(parsed.headers, 'note'))
      setStep(2)
    } catch (err) {
      setError(err instanceof Error ? err.message : '文件解析失败')
    }
  }

  const doImport = async () => {
    setBusy(true)
    try {
      const targets = parsedNames.filter((p) => !p.duplicated)
      const { seqs, nextSeq } = allocateSeqs(klass.numbering, students, targets.length)
      const now = Date.now()
      const created: Student[] = targets.map((item, idx) => ({
        id: uid(),
        classId: klass.id,
        seq: seqs[idx],
        code: formatCode(klass.numbering, seqs[idx]),
        name: item.name,
        note: item.note,
        createdAt: now,
        updatedAt: now,
      }))
      await putStudents(created)
      setResult(created)
      onDone(created.length, nextSeq)
      setStep(3)
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-mask">
      <div className="modal wide">
        <h3>导入学生名单 · {klass.name}</h3>
        <div className="steps">
          <span className={`step${step === 1 ? ' active' : ''}`}>1 选择文件</span>
          <span className={`step${step === 2 ? ' active' : ''}`}>2 列映射与预览</span>
          <span className={`step${step === 3 ? ' active' : ''}`}>3 自动编号结果</span>
        </div>

        {error && <div className="warn-box">{error}</div>}

        {step === 1 && (
          <>
            <div className="info-box small">
              支持 .xlsx / .xls / .csv。文件第一行作为表头，系统会自动识别「学生姓名 / 姓名 / name」等列，
              识别不准时可在下一步手动调整。
            </div>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleFile(e.target.files?.[0])}
            />
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>
                取消
              </button>
            </div>
          </>
        )}

        {step === 2 && table && (
          <>
            <div className="row" style={{ marginBottom: 12 }}>
              <label className="field">
                <span>姓名列（必选）</span>
                <select value={nameCol} onChange={(e) => setNameCol(Number(e.target.value))}>
                  <option value={-1}>— 请选择 —</option>
                  {table.headers.map((h, idx) => (
                    <option key={`${h}-${idx}`} value={idx}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>备注列（可选）</span>
                <select value={noteCol} onChange={(e) => setNoteCol(Number(e.target.value))}>
                  <option value={-1}>不导入备注</option>
                  {table.headers.map((h, idx) => (
                    <option key={`${h}-${idx}`} value={idx}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <div className="field">
                <span>识别结果</span>
                <div>
                  可导入 <b>{validCount}</b> 人
                  {parsedNames.length - validCount > 0 && (
                    <span className="muted">（{parsedNames.length - validCount} 人重名已跳过）</span>
                  )}
                </div>
              </div>
            </div>

            <div className="table-wrap" style={{ maxHeight: 300 }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 60 }}>行</th>
                    <th>姓名</th>
                    <th>备注</th>
                    <th style={{ width: 140 }}>预分配编号</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedNames.slice(0, 200).map((item, idx) => {
                    const order = parsedNames.slice(0, idx).filter((p) => !p.duplicated).length
                    const { seqs } = allocateSeqs(klass.numbering, students, validCount)
                    return (
                      <tr key={`${item.name}-${idx}`}>
                        <td className="muted">{idx + 1}</td>
                        <td>
                          {item.name}
                          {item.duplicated && <span className="tag undone" style={{ marginLeft: 6 }}>重名跳过</span>}
                        </td>
                        <td className="muted">{item.note || '—'}</td>
                        <td>
                          {item.duplicated ? '—' : formatCode(klass.numbering, seqs[order] ?? 0)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {parsedNames.length > 200 && (
              <div className="small muted" style={{ marginTop: 6 }}>
                仅预览前 200 行，导入时会处理全部 {parsedNames.length} 行。
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setStep(1)}>
                上一步
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={nameCol < 0 || validCount === 0 || busy}
                onClick={() => void doImport()}
              >
                {busy ? '导入中…' : `确认导入 ${validCount} 人`}
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div className="info-box">
              已成功导入 <b>{result.length}</b> 名学生，并按当前编号规则（前缀「{klass.numbering.prefix || '无'}」、
              {klass.numbering.digits} 位数字）自动分配了编号。
            </div>
            <div className="table-wrap" style={{ maxHeight: 300 }}>
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 160 }}>编号</th>
                    <th>姓名</th>
                    <th>备注</th>
                  </tr>
                </thead>
                <tbody>
                  {result.map((s) => (
                    <tr key={s.id}>
                      <td>{s.code}</td>
                      <td>{s.name}</td>
                      <td className="muted">{s.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn primary" onClick={onClose}>
                完成
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
