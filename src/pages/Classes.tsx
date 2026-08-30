import { useMemo, useState } from 'react'
import { DEFAULT_NUMBERING, useStore } from '../store'
import ImportWizard from '../components/ImportWizard'
import ConfirmDialog from '../components/ConfirmDialog'
import { allocateSeqs, formatCode, renumberAll } from '../lib/numbering'
import { countClassData, deleteStudentCascade, putStudents, uid } from '../db'
import type { ClassInfo, Student } from '../types'

interface DeleteTarget {
  kind: 'class' | 'student'
  id: string
  name: string
  detail: string[]
}

export default function Classes() {
  const {
    classes,
    currentClass,
    students,
    createClass,
    updateClass,
    removeClass,
    reloadStudents,
  } = useStore()

  const [keyword, setKeyword] = useState('')
  const [wizardOpen, setWizardOpen] = useState(false)
  const [classFormOpen, setClassFormOpen] = useState(false)
  const [editingClass, setEditingClass] = useState<ClassInfo | null>(null)
  const [form, setForm] = useState({ name: '', note: '', prefix: '', digits: 3, recycle: false })
  const [newName, setNewName] = useState('')
  const [newNote, setNewNote] = useState('')
  const [editingStudent, setEditingStudent] = useState<Student | null>(null)
  const [studentDraft, setStudentDraft] = useState({ name: '', note: '', seq: '1' })
  const [studentError, setStudentError] = useState('')
  const [pending, setPending] = useState<DeleteTarget | null>(null)

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return students
    return students.filter(
      (s) => s.name.toLowerCase().includes(kw) || s.code.toLowerCase().includes(kw),
    )
  }, [students, keyword])

  const openClassForm = (klass: ClassInfo | null) => {
    setEditingClass(klass)
    setForm(
      klass
        ? {
            name: klass.name,
            note: klass.note,
            prefix: klass.numbering.prefix,
            digits: klass.numbering.digits,
            recycle: klass.numbering.recycle,
          }
        : { name: '', note: '', prefix: '', digits: 3, recycle: false },
    )
    setClassFormOpen(true)
  }

  const submitClassForm = async () => {
    if (editingClass) {
      await updateClass(editingClass.id, {
        name: form.name.trim() || editingClass.name,
        note: form.note.trim(),
        numbering: {
          ...editingClass.numbering,
          prefix: form.prefix.trim(),
          digits: form.digits,
          recycle: form.recycle,
        },
      })
    } else {
      await createClass(form.name, form.note, {
        ...DEFAULT_NUMBERING,
        prefix: form.prefix.trim(),
        digits: form.digits,
        recycle: form.recycle,
      })
    }
    setClassFormOpen(false)
  }

  const addStudent = async () => {
    if (!currentClass || !newName.trim()) return
    const { seqs, nextSeq } = allocateSeqs(currentClass.numbering, students, 1)
    const now = Date.now()
    await putStudents([
      {
        id: uid(),
        classId: currentClass.id,
        seq: seqs[0],
        code: formatCode(currentClass.numbering, seqs[0]),
        name: newName.trim(),
        note: newNote.trim(),
        createdAt: now,
        updatedAt: now,
      },
    ])
    await updateClass(currentClass.id, { numbering: { ...currentClass.numbering, nextSeq } })
    await reloadStudents()
    setNewName('')
    setNewNote('')
  }

  const openStudentForm = (student: Student) => {
    setEditingStudent(student)
    setStudentDraft({ name: student.name, note: student.note, seq: String(student.seq) })
    setStudentError('')
  }

  const saveStudent = async () => {
    if (!editingStudent || !currentClass) return
    const seq = Number(studentDraft.seq)
    if (!Number.isInteger(seq) || seq < 1) {
      setStudentError('序号必须是大于 0 的整数。')
      return
    }
    const taken = students.find((s) => s.id !== editingStudent.id && s.seq === seq)
    if (taken) {
      setStudentError(`序号 ${seq} 已被「${taken.code} ${taken.name}」占用，请换一个。`)
      return
    }
    await putStudents([
      {
        ...editingStudent,
        seq,
        code: formatCode(currentClass.numbering, seq),
        name: studentDraft.name.trim() || editingStudent.name,
        note: studentDraft.note.trim(),
        updatedAt: Date.now(),
      },
    ])
    if (seq >= currentClass.numbering.nextSeq) {
      await updateClass(currentClass.id, {
        numbering: { ...currentClass.numbering, nextSeq: seq + 1 },
      })
    }
    await reloadStudents()
    setEditingStudent(null)
  }

  const askDeleteClass = async (klass: ClassInfo) => {
    const counts = await countClassData(klass.id)
    setPending({
      kind: 'class',
      id: klass.id,
      name: klass.name,
      detail: [
        `学生 ${counts.students} 名`,
        `作业 ${counts.assignments} 次`,
        `作业记录 ${counts.records} 条`,
      ],
    })
  }

  const askDeleteStudent = (student: Student) => {
    setPending({
      kind: 'student',
      id: student.id,
      name: `${student.code} ${student.name}`,
      detail: ['该学生在所有作业中的完成状态、订正情况与评级记录'],
    })
  }

  const confirmDelete = async () => {
    if (!pending) return
    if (pending.kind === 'class') {
      await removeClass(pending.id)
    } else {
      await deleteStudentCascade(pending.id)
      await reloadStudents()
    }
    setPending(null)
  }

  const doRenumber = async () => {
    if (!currentClass) return
    const next = renumberAll(currentClass.numbering, students)
    await putStudents(next)
    await updateClass(currentClass.id, {
      numbering: { ...currentClass.numbering, nextSeq: next.length + 1 },
    })
    await reloadStudents()
  }

  return (
    <>
      <h1 className="page-title">班级与学生</h1>

      <div className="card">
        <div className="card-head">
          <h2>班级列表</h2>
          <div className="spacer" />
          <button type="button" className="btn primary" onClick={() => openClassForm(null)}>
            新建班级
          </button>
        </div>
        {classes.length === 0 ? (
          <div className="empty">还没有班级，点击「新建班级」开始。</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>班级</th>
                  <th>备注</th>
                  <th style={{ width: 200 }}>编号规则</th>
                  <th style={{ width: 160 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.name}
                      {currentClass?.id === c.id && (
                        <span className="tag done" style={{ marginLeft: 6 }}>
                          当前
                        </span>
                      )}
                    </td>
                    <td className="muted">{c.note || '—'}</td>
                    <td className="small muted">
                      {`${c.numbering.prefix || '无前缀'} · ${c.numbering.digits} 位 · ${
                        c.numbering.recycle ? '编号回收' : '编号不回收'
                      }`}
                    </td>
                    <td>
                      <button type="button" className="btn small" onClick={() => openClassForm(c)}>
                        编辑
                      </button>{' '}
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => void askDeleteClass(c)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {currentClass && (
        <div className="card">
          <div className="card-head">
            <h2>{currentClass.name} · 学生名单（{students.length} 人）</h2>
            <div className="spacer" />
            <input
              type="text"
              placeholder="搜索姓名或编号"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <button type="button" className="btn" onClick={() => void doRenumber()}>
              整理编号
            </button>
            <button type="button" className="btn primary" onClick={() => setWizardOpen(true)}>
              导入 Excel 名单
            </button>
          </div>

          <div className="row" style={{ marginBottom: 12 }}>
            <input
              type="text"
              placeholder="手动添加：姓名"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              type="text"
              placeholder="备注（可选）"
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={!newName.trim()}
              onClick={() => void addStudent()}
            >
              添加学生
            </button>
            <span className="small muted">
              下一个编号：{formatCode(currentClass.numbering, allocateSeqs(currentClass.numbering, students, 1).seqs[0])}
            </span>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 80 }}>序号</th>
                  <th style={{ width: 150 }}>编号</th>
                  <th>姓名</th>
                  <th>备注</th>
                  <th style={{ width: 150 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr key={s.id}>
                    <td className="muted">{s.seq}</td>
                    <td>{s.code}</td>
                    <td>{s.name}</td>
                    <td className="muted">{s.note || '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => openStudentForm(s)}
                      >
                        编辑
                      </button>{' '}
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => askDeleteStudent(s)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={5} className="empty">
                      {students.length === 0 ? '暂无学生，可导入名单或手动添加' : '没有匹配的学生'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {wizardOpen && currentClass && (
        <ImportWizard
          klass={currentClass}
          students={students}
          onClose={() => setWizardOpen(false)}
          onDone={(_count, nextSeq) => {
            void updateClass(currentClass.id, {
              numbering: { ...currentClass.numbering, nextSeq },
            })
            void reloadStudents()
          }}
        />
      )}

      {classFormOpen && (
        <div className="modal-mask">
          <div className="modal">
            <h3>{editingClass ? '编辑班级' : '新建班级'}</h3>
            <div className="row">
              <label className="field" style={{ flex: 1 }}>
                <span>班级名称</span>
                <input
                  type="text"
                  autoFocus
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span>备注</span>
                <input
                  type="text"
                  value={form.note}
                  onChange={(e) => setForm({ ...form, note: e.target.value })}
                />
              </label>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <label className="field">
                <span>编号前缀</span>
                <input
                  type="text"
                  value={form.prefix}
                  onChange={(e) => setForm({ ...form, prefix: e.target.value })}
                />
              </label>
              <label className="field">
                <span>数字位数</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={form.digits}
                  onChange={(e) =>
                    setForm({ ...form, digits: Math.min(6, Math.max(1, Number(e.target.value) || 1)) })
                  }
                />
              </label>
              <label className="field">
                <span>删除学生后编号</span>
                <select
                  value={form.recycle ? '1' : '0'}
                  onChange={(e) => setForm({ ...form, recycle: e.target.value === '1' })}
                >
                  <option value="0">不回收</option>
                  <option value="1">回收空缺号</option>
                </select>
              </label>
            </div>
            <div className="info-box small">
              修改前缀或位数后，本班现有学生编号会按新规则重新格式化（序号不变）。
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setClassFormOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={!form.name.trim()}
                onClick={() => void submitClassForm()}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {editingStudent && (
        <div className="modal-mask">
          <div className="modal">
            <h3>编辑学生 · {editingStudent.code}</h3>
            <div className="row">
              <label className="field" style={{ flex: 1 }}>
                <span>姓名</span>
                <input
                  type="text"
                  autoFocus
                  value={studentDraft.name}
                  onChange={(e) => setStudentDraft({ ...studentDraft, name: e.target.value })}
                />
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span>备注</span>
                <input
                  type="text"
                  value={studentDraft.note}
                  onChange={(e) => setStudentDraft({ ...studentDraft, note: e.target.value })}
                />
              </label>
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              <label className="field" style={{ minWidth: 120 }}>
                <span>序号</span>
                <input
                  type="number"
                  min={1}
                  value={studentDraft.seq}
                  onChange={(e) => {
                    setStudentDraft({ ...studentDraft, seq: e.target.value })
                    setStudentError('')
                  }}
                />
              </label>
              <span className="small muted">
                改序号后编号将变为{' '}
                {currentClass && Number(studentDraft.seq) >= 1
                  ? formatCode(currentClass.numbering, Number(studentDraft.seq))
                  : '—'}
                ，该学生的二维码需要重新打印。
              </span>
            </div>
            {studentError && <div className="warn-box small">{studentError}</div>}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setEditingStudent(null)}>
                取消
              </button>
              <button type="button" className="btn primary" onClick={() => void saveStudent()}>
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={pending?.kind === 'class' ? '删除班级' : '删除学生'}
        message={`即将删除「${pending?.name ?? ''}」。`}
        detail={pending?.detail ?? []}
        confirmWord={pending?.kind === 'class' ? '删除' : undefined}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  )
}
