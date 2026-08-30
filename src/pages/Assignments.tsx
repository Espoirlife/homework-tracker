import { useCallback, useEffect, useMemo, useState } from 'react'
import { useStore } from '../store'
import ConfirmDialog from '../components/ConfirmDialog'
import {
  deleteAssignmentCascade,
  listAssignments,
  listRecordsByAssignment,
  putAssignment,
  uid,
} from '../db'
import { isCounted } from '../types'
import type { Assignment } from '../types'

interface Props {
  onOpenEntry: (assignmentId: string) => void
}

interface Stat {
  total: number
  counted: number
}

function today(): string {
  const d = new Date()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export default function Assignments({ onOpenEntry }: Props) {
  const { classes, currentClass, students } = useStore()
  const [scope, setScope] = useState<'current' | 'all'>('current')
  const [list, setList] = useState<Assignment[]>([])
  const [stats, setStats] = useState<Record<string, Stat>>({})
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Assignment | null>(null)
  const [draft, setDraft] = useState({ title: '', assignedDate: today(), note: '' })
  const [pending, setPending] = useState<{ item: Assignment; detail: string[] } | null>(null)

  const classNameOf = useMemo(() => {
    const map = new Map(classes.map((c) => [c.id, c.name]))
    return (id: string) => map.get(id) ?? '（班级已删除）'
  }, [classes])

  const reload = useCallback(async () => {
    const items = await listAssignments(scope === 'all' ? undefined : currentClass?.id)
    setList(scope === 'current' && !currentClass ? [] : items)
    const entries = await Promise.all(
      items.map(async (item) => {
        const records = await listRecordsByAssignment(item.id)
        const counted = records.filter((r) => isCounted(r.completion)).length
        return [item.id, { total: records.length, counted }] as const
      }),
    )
    setStats(Object.fromEntries(entries))
  }, [scope, currentClass])

  useEffect(() => {
    void reload()
  }, [reload])

  const openForm = (item: Assignment | null) => {
    setEditing(item)
    setDraft(
      item
        ? { title: item.title, assignedDate: item.assignedDate, note: item.note }
        : { title: '', assignedDate: today(), note: '' },
    )
    setFormOpen(true)
  }

  const submit = async () => {
    const title = draft.title.trim()
    if (!title) return
    const now = Date.now()
    if (editing) {
      await putAssignment({
        ...editing,
        title,
        assignedDate: draft.assignedDate || editing.assignedDate,
        note: draft.note.trim(),
        updatedAt: now,
      })
    } else {
      if (!currentClass) return
      await putAssignment({
        id: uid(),
        classId: currentClass.id,
        title,
        assignedDate: draft.assignedDate || today(),
        note: draft.note.trim(),
        createdAt: now,
        updatedAt: now,
      })
    }
    setFormOpen(false)
    await reload()
  }

  const askDelete = async (item: Assignment) => {
    const records = await listRecordsByAssignment(item.id)
    setPending({ item, detail: [`该次作业的录入记录 ${records.length} 条`] })
  }

  const confirmDelete = async () => {
    if (!pending) return
    await deleteAssignmentCascade(pending.item.id)
    setPending(null)
    await reload()
  }

  return (
    <div>
      <div className="page-title">作业管理</div>

      <div className="card">
        <div className="card-head">
          <h2>作业列表</h2>
          <span className="muted small">按布置日期倒序排列</span>
          <span className="spacer" />
          <label className="small muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            范围
            <select value={scope} onChange={(e) => setScope(e.target.value as 'current' | 'all')}>
              <option value="current">仅当前班级</option>
              <option value="all">全部班级</option>
            </select>
          </label>
          <button
            type="button"
            className="btn primary"
            disabled={!currentClass}
            onClick={() => openForm(null)}
          >
            新建作业
          </button>
        </div>

        {!currentClass && scope === 'current' ? (
          <div className="empty">请先在「班级与学生」中创建班级。</div>
        ) : list.length === 0 ? (
          <div className="empty">还没有作业，点击右上角「新建作业」开始。</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 110 }}>布置日期</th>
                  <th>作业名称</th>
                  {scope === 'all' && <th style={{ width: 140 }}>班级</th>}
                  <th style={{ width: 150 }}>录入进度</th>
                  <th style={{ width: 100 }}>完成率</th>
                  <th>备注</th>
                  <th style={{ width: 210 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {list.map((item) => {
                  const stat = stats[item.id] ?? { total: 0, counted: 0 }
                  const roster =
                    item.classId === currentClass?.id ? students.length : Math.max(stat.total, 0)
                  const rate = stat.total ? (stat.counted / stat.total) * 100 : 0
                  return (
                    <tr key={item.id}>
                      <td>{item.assignedDate}</td>
                      <td style={{ fontWeight: 600 }}>{item.title}</td>
                      {scope === 'all' && <td>{classNameOf(item.classId)}</td>}
                      <td>
                        {stat.total === 0 ? (
                          <span className="tag undone">未录入</span>
                        ) : (
                          <span className="small muted">
                            已录 {stat.total}
                            {roster ? ` / ${roster}` : ''} 人
                          </span>
                        )}
                      </td>
                      <td>{stat.total ? `${rate.toFixed(1)}%` : '—'}</td>
                      <td className="muted small">{item.note || '—'}</td>
                      <td>
                        <div className="row">
                          <button
                            type="button"
                            className="btn small primary"
                            onClick={() => onOpenEntry(item.id)}
                          >
                            录入
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => openForm(item)}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="btn small danger"
                            onClick={() => void askDelete(item)}
                          >
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {formOpen && (
        <div className="modal-mask" role="dialog" aria-modal="true">
          <div className="modal">
            <h3>{editing ? '编辑作业' : '新建作业'}</h3>
            <label className="field">
              <span>作业名称</span>
              <input
                type="text"
                value={draft.title}
                autoFocus
                placeholder="如：第三单元练习卷"
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label className="field">
              <span>布置日期</span>
              <input
                type="date"
                value={draft.assignedDate}
                onChange={(e) => setDraft({ ...draft, assignedDate: e.target.value })}
              />
            </label>
            <label className="field">
              <span>备注说明</span>
              <textarea
                rows={3}
                value={draft.note}
                placeholder="选填，如作业范围、要求"
                onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              />
            </label>
            <div className="info-box small">
              所属班级：{editing ? classNameOf(editing.classId) : currentClass?.name ?? '未选择'}
              {!editing && '（新建作业归属当前顶部所选班级）'}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setFormOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={!draft.title.trim()}
                onClick={() => void submit()}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!pending}
        title="删除作业"
        message={`确定删除作业「${pending?.item.title ?? ''}」吗？`}
        detail={pending?.detail ?? []}
        confirmWord="删除"
        onCancel={() => setPending(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}
