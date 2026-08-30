import { useState } from 'react'
import { useStore } from './store'
import Onboarding from './pages/Onboarding'
import Classes from './pages/Classes'
import Assignments from './pages/Assignments'
import AssignmentEntry from './pages/AssignmentEntry'
import Reports from './pages/Reports'
import QRCodes from './pages/QRCodes'
import SettingsPage from './pages/Settings'

export type PageKey = 'classes' | 'assignments' | 'reports' | 'qrcodes' | 'settings'

const NAV: { key: PageKey; label: string; icon: string }[] = [
  { key: 'classes', label: '班级与学生', icon: '👥' },
  { key: 'assignments', label: '作业管理', icon: '📚' },
  { key: 'reports', label: '统计报表', icon: '📊' },
  { key: 'qrcodes', label: '二维码', icon: '🔗' },
  { key: 'settings', label: '设置', icon: '⚙️' },
]

export default function App() {
  const { ready, settings, classes, currentClass, students, selectClass } = useStore()
  const [page, setPage] = useState<PageKey>('classes')
  const [entryAssignmentId, setEntryAssignmentId] = useState<string | null>(null)

  if (!ready) {
    return <div className="empty">正在加载本地数据…</div>
  }

  if (!settings.onboarded) {
    return <Onboarding />
  }

  const openEntry = (assignmentId: string) => {
    setEntryAssignmentId(assignmentId)
    setPage('assignments')
  }

  let body = null
  if (page === 'classes') body = <Classes />
  else if (page === 'assignments')
    body = entryAssignmentId ? (
      <AssignmentEntry assignmentId={entryAssignmentId} onBack={() => setEntryAssignmentId(null)} />
    ) : (
      <Assignments onOpenEntry={openEntry} />
    )
  else if (page === 'reports') body = <Reports />
  else if (page === 'qrcodes') body = <QRCodes />
  else body = <SettingsPage />

  return (
    <div className="app">
      <aside className="sidebar no-print">
        <div className="brand">
          作业完成情况统计
          <small>本地离线 · 单机使用</small>
        </div>
        {NAV.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`nav-item${page === item.key ? ' active' : ''}`}
            onClick={() => {
              setPage(item.key)
              if (item.key !== 'assignments') setEntryAssignmentId(null)
            }}
          >
            <span aria-hidden="true">{item.icon}</span>
            {item.label}
          </button>
        ))}
        <div className="sidebar-footer">
          数据仅保存在本浏览器
          <br />
          建议定期到设置页备份
        </div>
      </aside>

      <div className="main">
        <header className="topbar no-print">
          <span className="label">当前班级</span>
          <select
            value={currentClass?.id ?? ''}
            onChange={(e) => {
              void selectClass(e.target.value || null)
              setEntryAssignmentId(null)
            }}
          >
            {classes.length === 0 && <option value="">暂无班级</option>}
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="topbar-right">
            {currentClass ? `共 ${students.length} 名学生` : '请先在「班级与学生」中创建班级'}
          </div>
        </header>
        <main className="content">{body}</main>
      </div>
    </div>
  )
}
